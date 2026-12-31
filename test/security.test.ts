/**
 * Testes rigorosos de segurança, fuzzing e estresse de uso.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { WebSocket } from "ws";
import { createServer, isAllowedHost, isAllowedOrigin, isSecureTransport, resolveClientKey } from "../src/server.ts";
import { sanitizeSessionName } from "../src/sessions.ts";
import { FakePty } from "./helpers.ts";

const TOKEN = "seguranca-token-super-secreto-123456";

async function startTestServer(
  overrides: {
    maxSessions?: number;
    maxAuthFailuresPerMin?: number;
    allowedHosts?: string[];
    trustLoopbackProxy?: boolean;
  } = {},
) {
  const ptys: FakePty[] = [];
  const srv = createServer({
    token: TOKEN,
    spawn: (c, r) => {
      const p = new FakePty(c, r);
      ptys.push(p);
      return p;
    },
    sessionTtlMs: 60_000,
    scrollbackChars: 10_000,
    ...overrides,
  });
  await new Promise<void>((r) => srv.http.listen(0, "127.0.0.1", r));
  const base = `127.0.0.1:${(srv.http.address() as AddressInfo).port}`;
  return { srv, ptys, base };
}

function connectWs(base: string, query: string) {
  const ws = new WebSocket(`ws://${base}/ws?${query}`);
  const msgs: Array<Record<string, unknown>> = [];
  ws.on("message", (d) => msgs.push(JSON.parse(d.toString())));
  const ready = new Promise<void>((res, rej) => {
    ws.on("open", () => res());
    ws.on("error", rej);
  });
  const waitFor = async (pred: (m: typeof msgs) => boolean) => {
    for (let i = 0; i < 100 && !pred(msgs); i++) await new Promise((r) => setTimeout(r, 10));
    assert.ok(pred(msgs), `timeout esperando mensagem; recebido=${JSON.stringify(msgs)}`);
  };
  return { ws, msgs, ready, waitFor };
}

test("headers de segurança (CSP, X-Frame-Options, nosniff, no-store, no-referrer)", async () => {
  const { srv, base } = await startTestServer();
  try {
    const res = await fetch(`http://${base}/`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("cache-control"), "no-store");
    assert.equal(res.headers.get("referrer-policy"), "no-referrer");
    assert.equal(res.headers.get("x-content-type-options"), "nosniff");
    assert.equal(res.headers.get("x-frame-options"), "DENY");
    assert.match(res.headers.get("content-security-policy") ?? "", /default-src 'self'/);
  } finally {
    await srv.close();
  }
});

test("sanitizeSessionName remove ANSI, caracteres de controle e respeita limite de 40 chars", () => {
  assert.equal(sanitizeSessionName("\x1b[31mclaude\x1b[0m\r\n\0"), "claude");
  assert.equal(sanitizeSessionName("\x00\x07\x1b[2J   "), null);
  assert.equal(sanitizeSessionName("a".repeat(80))?.length, 40);
});

test("fuzzing de URLs malformadas e payload oversized em PATCH não derrubam o servidor", async () => {
  const { srv, base } = await startTestServer();
  const auth = { Authorization: `Bearer ${TOKEN}` };
  try {
    // Percent-encoding quebrado → 400 (nunca 500 ou crash)
    const malformed = await fetch(`http://${base}/api/sessions/%E0%A4%A`, {
      method: "DELETE",
      headers: auth,
    });
    assert.equal(malformed.status, 400);

    // Path traversal em /api/sessions/
    const traversal = await fetch(`http://${base}/api/sessions/a/b`, {
      method: "DELETE",
      headers: auth,
    });
    assert.equal(traversal.status, 404);

    // Abre uma sessão válida para testar PATCH abusivo
    const c = connectWs(base, `token=${TOKEN}`);
    await c.ready;
    await c.waitFor((m) => m.some((x) => x.t === "s"));
    const id = c.msgs.find((x) => x.t === "s")!.id as string;

    // Payload > 4KB → rejeitado com erro sem derrubar o servidor
    try {
      const big = await fetch(`http://${base}/api/sessions/${id}`, {
        method: "PATCH",
        headers: { ...auth, "Content-Type": "application/json" },
        body: JSON.stringify({ name: "x".repeat(10_000) }),
      });
      assert.ok(big.status >= 400);
    } catch {
      // Conexão derrubada pelo servidor ao exceder MAX_API_BODY_BYTES é esperado
    }

    // Servidor continua 100% saudável depois do abuso
    const health = await fetch(`http://${base}/api/sessions`, { headers: auth });
    assert.equal(health.status, 200);
    c.ws.close();
  } finally {
    await srv.close();
  }
});

test("rate limit bloqueia força bruta de token com 429 (HTTP e WebSocket)", async () => {
  const { srv, base } = await startTestServer({ maxAuthFailuresPerMin: 5 });
  try {
    for (let i = 0; i < 5; i++) {
      const res = await fetch(`http://${base}/auth`, {
        method: "POST",
        headers: { Authorization: "Bearer chute-errado" },
      });
      assert.equal(res.status, 401);
    }
    // 6ª tentativa bloqueada com 429 mesmo com token válido
    const blockedHttp = await fetch(`http://${base}/auth`, {
      method: "POST",
      headers: { Authorization: `Bearer ${TOKEN}` },
    });
    assert.equal(blockedHttp.status, 429);

    const { ready } = connectWs(base, `token=${TOKEN}`);
    await assert.rejects(ready, /429/);
  } finally {
    await srv.close();
  }
});

test("rate limit só confia em X-Forwarded-For/Tailscale-User-Login quando trustLoopbackProxy está ativo (modo tailscale serve)", async () => {
  // Sem trustLoopbackProxy (padrão sem TERMPAD_PUBLIC_URL): ignora headers mesmo vindo de loopback
  assert.equal(resolveClientKey("127.0.0.1", { "x-forwarded-for": "100.64.0.10" }, false), "127.0.0.1");
  assert.equal(resolveClientKey("::1", { "tailscale-user-login": "Alice@Example.com" }, false), "::1");

  // Com trustLoopbackProxy=true: confia em headers apenas para loopback e usa o ÚLTIMO IP
  assert.equal(resolveClientKey("127.0.0.1", { "x-forwarded-for": "10.0.0.1, 100.64.0.10" }, true), "xff:100.64.0.10");
  assert.equal(resolveClientKey("::1", { "tailscale-user-login": "Alice@Example.com" }, true), "ts:alice@example.com");
  assert.equal(resolveClientKey("192.168.1.50", { "x-forwarded-for": "100.64.0.10" }, true), "192.168.1.50");
  assert.equal(resolveClientKey("100.64.0.20", { "tailscale-user-login": "spoof@evil" }, true), "100.64.0.20");

  // 1) Sem trustLoopbackProxy: 21 tentativas de 127.0.0.1 variando X-Forwarded-For → 429!
  const direct = await startTestServer({ maxAuthFailuresPerMin: 20 });
  try {
    for (let i = 0; i < 20; i++) {
      const r = await fetch(`http://${direct.base}/auth`, {
        method: "POST",
        headers: { Authorization: "Bearer errado", "X-Forwarded-For": `100.64.0.${i + 1}` },
      });
      assert.equal(r.status, 401);
    }
    const blocked = await fetch(`http://${direct.base}/auth`, {
      method: "POST",
      headers: { Authorization: `Bearer ${TOKEN}`, "X-Forwarded-For": "100.64.0.99" },
    });
    assert.equal(blocked.status, 429);
  } finally {
    await direct.srv.close();
  }

  // 2) Com trustLoopbackProxy=true: variar primeiro IP com último fixo bloqueia (429), outro último IP passa (204)
  const proxied = await startTestServer({ maxAuthFailuresPerMin: 3, trustLoopbackProxy: true });
  try {
    for (let i = 0; i < 3; i++) {
      const r = await fetch(`http://${proxied.base}/auth`, {
        method: "POST",
        headers: { Authorization: "Bearer errado", "X-Forwarded-For": `10.0.${i}.1, 100.64.0.9` },
      });
      assert.equal(r.status, 401);
    }
    const blockedA = await fetch(`http://${proxied.base}/auth`, {
      method: "POST",
      headers: { Authorization: `Bearer ${TOKEN}`, "X-Forwarded-For": "10.0.99.1, 100.64.0.9" },
    });
    assert.equal(blockedA.status, 429);

    const allowedB = await fetch(`http://${proxied.base}/auth`, {
      method: "POST",
      headers: { Authorization: `Bearer ${TOKEN}`, "X-Forwarded-For": "10.0.99.1, 100.64.0.2" },
    });
    assert.equal(allowedB.status, 204);
  } finally {
    await proxied.srv.close();
  }
});

test("estresse de múltiplas sessões: respeita maxSessions, permite reconectar e zera PTYs ao fechar", async () => {
  const { srv, ptys, base } = await startTestServer({ maxSessions: 3 });
  const auth = { Authorization: `Bearer ${TOKEN}` };
  try {
    const clients = [];
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) {
      const c = connectWs(base, `token=${TOKEN}`);
      await c.ready;
      await c.waitFor((m) => m.some((x) => x.t === "s"));
      ids.push(c.msgs.find((x) => x.t === "s")!.id as string);
      clients.push(c);
    }
    assert.equal(srv.sessions.size, 3);

    // 4ª sessão nova deve ser recusada com 503
    const overflow = connectWs(base, `token=${TOKEN}`);
    await assert.rejects(overflow.ready, /503/);

    // Reconectar a uma sessão existente continua funcionando mesmo no limite!
    const reconnect = connectWs(base, `token=${TOKEN}&session=${ids[0]}`);
    await reconnect.ready;
    await reconnect.waitFor((m) => m.some((x) => x.t === "s" && x.id === ids[0]));
    reconnect.ws.close();

    // Rajada de 100 mensagens rápidas + frame binário + JSON quebrado na sessão 1
    for (let i = 0; i < 100; i++) {
      clients[0]!.ws.send(JSON.stringify({ t: "i", d: `cmd${i}\r` }));
    }
    clients[0]!.ws.send(Buffer.from([0, 1, 2, 3]));
    clients[0]!.ws.send("{json quebrado");
    await clients[0]!.waitFor((m) => m.some((x) => x.t === "o" && x.d === "echo:cmd99\r"));

    // Fecha todas via API e garante 0 vazamentos
    for (const id of ids) {
      const del = await fetch(`http://${base}/api/sessions/${id}`, { method: "DELETE", headers: auth });
      assert.equal(del.status, 204);
    }
    assert.equal(srv.sessions.size, 0);
    assert.ok(ptys.every((p) => p.killed));
  } finally {
    await srv.close();
  }
});

test("anti-CSWSH: WebSocket rejeita Origin de outro domínio com 403 e aceita mesma origem", async () => {
  assert.equal(isAllowedOrigin(undefined, "127.0.0.1:7681"), true);
  assert.equal(isAllowedOrigin("http://127.0.0.1:7681", "127.0.0.1:7681"), true);
  assert.equal(isAllowedOrigin("https://evil.example", "127.0.0.1:7681"), false);
  assert.equal(isAllowedOrigin("null", "127.0.0.1:7681"), false);

  const { srv, base } = await startTestServer();
  try {
    // Mesmo com o token certo, um site malicioso (Origin diferente) é bloqueado com 403!
    const evilWs = new WebSocket(`ws://${base}/ws?token=${TOKEN}`, {
      headers: { Origin: "https://evil.example" },
    });
    const evilReady = new Promise<void>((res, rej) => {
      evilWs.on("open", () => res());
      evilWs.on("error", rej);
    });
    await assert.rejects(evilReady, /403/);

    // Mesma origem funciona normalmente
    const legitWs = new WebSocket(`ws://${base}/ws?token=${TOKEN}`, {
      headers: { Origin: `http://${base}` },
    });
    await new Promise<void>((res, rej) => {
      legitWs.on("open", () => res());
      legitWs.on("error", rej);
    });
    legitWs.close();
  } finally {
    await srv.close();
  }
});

test("anti-DNS rebinding: rejeita Host desconhecido com 403 no HTTP e no WebSocket", async () => {
  assert.equal(isAllowedHost("127.0.0.1:7681"), true);
  assert.equal(isAllowedHost("localhost:7681"), true);
  assert.equal(isAllowedHost("[::1]:7681"), true);
  assert.equal(isAllowedHost("meu-mac.tail1234.ts.net:7681"), true);
  assert.equal(isAllowedHost("evil.com:7681"), false);
  assert.equal(isAllowedHost("custom.local:7681", ["custom.local"]), true);

  const { srv, base } = await startTestServer({ allowedHosts: ["meu-mac.local"] });
  const port = base.split(":")[1];
  try {
    // WebSocket com Host: evil.com e Origin igual (simulação de DNS rebinding) → 403!
    const rebindWs = new WebSocket(`ws://${base}/ws?token=${TOKEN}`, {
      headers: {
        Host: `evil.com:${port}`,
        Origin: `http://evil.com:${port}`,
      },
    });
    await assert.rejects(
      new Promise<void>((res, rej) => {
        rebindWs.on("open", () => res());
        rebindWs.on("error", rej);
      }),
      /403/,
    );

    // HTTP com Host: evil.com → 403!
    const httpRebind = await new Promise<number>((resolve, reject) => {
      import("node:http").then(({ request }) => {
        const req = request(
          { host: "127.0.0.1", port: Number(port), path: "/", headers: { Host: `evil.com:${port}` } },
          (res) => {
            res.resume();
            resolve(res.statusCode ?? 0);
          },
        );
        req.on("error", reject);
        req.end();
      });
    });
    assert.equal(httpRebind, 403);

    // Host na allowlist customizada (TERMPAD_ALLOWED_HOSTS) funciona normalmente
    const allowedWs = new WebSocket(`ws://${base}/ws?token=${TOKEN}`, {
      headers: {
        Host: `meu-mac.local:${port}`,
        Origin: `http://meu-mac.local:${port}`,
      },
    });
    await new Promise<void>((res, rej) => {
      allowedWs.on("open", () => res());
      allowedWs.on("error", rej);
    });
    allowedWs.close();
  } finally {
    await srv.close();
  }
});

test("anti-Slowloris: servidor HTTP configura headersTimeout, requestTimeout e maxHeadersCount", async () => {
  const { srv } = await startTestServer();
  try {
    assert.ok(srv.http.headersTimeout > 0 && srv.http.headersTimeout <= 15_000);
    assert.ok(srv.http.requestTimeout > 0 && srv.http.requestTimeout <= 60_000);
    assert.ok(srv.http.maxHeadersCount !== null && srv.http.maxHeadersCount > 0 && srv.http.maxHeadersCount <= 100);
  } finally {
    await srv.close();
  }
});

test("isSecureTransport: só confia em loopback, Tailscale ou *.ts.net atrás do proxy", () => {
  const req = (remoteAddress: string | undefined, host?: string) =>
    ({ socket: { remoteAddress }, headers: host ? { host } : {} }) as Parameters<typeof isSecureTransport>[0];
  // Seguros
  assert.equal(isSecureTransport(req("127.0.0.1")), true);
  assert.equal(isSecureTransport(req("::1")), true);
  assert.equal(isSecureTransport(req("::ffff:127.0.0.1")), true);
  assert.equal(isSecureTransport(req("100.64.0.9")), true, "Tailscale CGNAT");
  assert.equal(isSecureTransport(req("100.127.255.255")), true);
  assert.equal(isSecureTransport(req("::ffff:100.100.1.2")), true, "Tailscale mapeado em IPv6");
  assert.equal(isSecureTransport(req("fd7a:115c:a1e0::1")), true, "Tailscale IPv6");
  assert.equal(isSecureTransport(req("127.0.0.1", "mac.minha-tailnet.ts.net"), true), true);
  // Inseguros: rede local comum em HTTP puro
  assert.equal(isSecureTransport(req("192.168.0.50")), false, "LAN comum não é segura");
  assert.equal(isSecureTransport(req("10.0.0.5")), false);
  assert.equal(isSecureTransport(req("100.200.0.1")), false, "100.x fora da faixa CGNAT");
  assert.equal(isSecureTransport(req(undefined)), false);
  // *.ts.net só vale atrás do proxy confiável (senão o Host é forjável)
  assert.equal(isSecureTransport(req("192.168.0.50", "mac.ts.net"), false), false);
});

test("acerto limpa as falhas do IP: quem erra algumas vezes e acerta não fica preso (achado 31/12/2026)", async () => {
  const { srv, base } = await startTestServer({ maxAuthFailuresPerMin: 3 });
  try {
    const tryAuth = (tok: string) =>
      fetch(`http://${base}/auth`, { method: "POST", headers: { Authorization: `Bearer ${tok}` } }).then((r) => r.status);
    // Dois erros (abaixo do limite de 3), depois um acerto que zera a conta.
    assert.equal(await tryAuth("errado-1"), 401);
    assert.equal(await tryAuth("errado-2"), 401);
    assert.equal(await tryAuth(TOKEN), 204);
    // Como foi zerado, dá para errar de novo sem cair direto no 429 (sem o clear, o 3º erro travaria).
    assert.equal(await tryAuth("errado-3"), 401);
    assert.equal(await tryAuth("errado-4"), 401);
    assert.equal(await tryAuth(TOKEN), 204, "o aparelho certo continua entrando");
  } finally {
    await srv.close();
  }
});
