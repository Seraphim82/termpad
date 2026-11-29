/**
 * Suíte exaustiva: auditoria estática de segurança, integridade do bundle iOS/web,
 * bordas HTTP/WebSocket e estresse concorrente de ponta a ponta.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { AddressInfo } from "node:net";
import { WebSocket } from "ws";
import { createServer } from "../src/server.ts";
import { saveUpload } from "../src/uploads.ts";
import { ROUTES } from "../src/static.ts";
import { FakePty } from "./helpers.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const TOKEN = "exhaustive-super-secret-token-987654321";

async function startServer(opts: { uploadDir?: string; maxSessions?: number; maxUploadBytes?: number } = {}) {
  const ptys: FakePty[] = [];
  const srv = createServer({
    token: TOKEN,
    spawn: (c, r) => {
      const p = new FakePty(c, r);
      ptys.push(p);
      return p;
    },
    sessionTtlMs: 60_000,
    scrollbackChars: 20_000,
    ...opts,
  });
  await new Promise<void>((r) => srv.http.listen(0, "127.0.0.1", r));
  const base = `127.0.0.1:${(srv.http.address() as AddressInfo).port}`;
  return { srv, ptys, base };
}

function openWs(base: string, query: string, path = "/ws") {
  const ws = new WebSocket(`ws://${base}${path}?${query}`);
  const msgs: Array<Record<string, unknown>> = [];
  ws.on("message", (d) => msgs.push(JSON.parse(d.toString())));
  const ready = new Promise<void>((res, rej) => {
    ws.on("open", () => res());
    ws.on("error", rej);
  });
  const waitFor = async (pred: (m: typeof msgs) => boolean) => {
    for (let i = 0; i < 150 && !pred(msgs); i++) await new Promise((r) => setTimeout(r, 10));
    assert.ok(pred(msgs), `timeout; msgs=${JSON.stringify(msgs.slice(-5))}`);
  };
  return { ws, msgs, ready, waitFor };
}

test("auditoria estática: zero innerHTML, eval ou new Function em public/", () => {
  const publicDir = join(ROOT, "public");
  for (const name of readdirSync(publicDir)) {
    if (!name.endsWith(".js") && !name.endsWith(".html")) continue;
    const content = readFileSync(join(publicDir, name), "utf8");
    assert.doesNotMatch(content, /\binnerHTML\b/, `innerHTML proibido em public/${name}`);
    assert.doesNotMatch(content, /\bouterHTML\b/, `outerHTML proibido em public/${name}`);
    assert.doesNotMatch(content, /\bdocument\.write\s*\(/, `document.write proibido em public/${name}`);
    assert.doesNotMatch(content, /\beval\s*\(/, `eval proibido em public/${name}`);
    assert.doesNotMatch(content, /\bnew\s+Function\s*\(/, `new Function proibido em public/${name}`);
  }
});

test("auditoria estática: todos os assets referenciados no index.html existem em ROUTES", () => {
  const html = readFileSync(join(ROOT, "public", "index.html"), "utf8");
  const refs = [...html.matchAll(/(?:src|href)="(\/[^"?]+)/g)].map((m) => m[1]!);
  assert.ok(refs.length >= 6);
  for (const ref of refs) {
    assert.ok(Object.hasOwn(ROUTES, ref), `Asset ${ref} no index.html não está em src/static.ts ROUTES`);
  }
});

test("auditoria iOS: Info.plist seguro para Tailscale e todos os .swift registrados no pbxproj", () => {
  const plist = readFileSync(join(ROOT, "ios", "Termpad", "Info.plist"), "utf8");
  assert.match(plist, /<key>NSAllowsArbitraryLoads<\/key>\s*<true\/>/);
  assert.doesNotMatch(
    plist,
    /<key>NSAllowsLocalNetworking<\/key>/,
    "NSAllowsLocalNetworking junto com NSAllowsArbitraryLoads faz o iPadOS bloquear Tailscale 100.x!",
  );
  assert.match(plist, /<key>NSCameraUsageDescription<\/key>/);
  assert.match(plist, /<key>NSLocalNetworkUsageDescription<\/key>/);

  const pbx = readFileSync(join(ROOT, "ios", "Termpad.xcodeproj", "project.pbxproj"), "utf8");
  const swiftFiles = readdirSync(join(ROOT, "ios", "Termpad")).filter((f) => f.endsWith(".swift"));
  assert.ok(swiftFiles.length >= 7);
  for (const file of swiftFiles) {
    assert.ok(pbx.includes(file), `Arquivo Swift órfão fora do Xcode project: ${file}`);
  }
});

test("bordas HTTP/WebSocket: métodos inválidos, corpo vazio, JSON malformado e upload desabilitado", async () => {
  const { srv, base } = await startServer(); // uploadDir omitido → 503
  const auth = { Authorization: `Bearer ${TOKEN}` };
  try {
    assert.equal((await fetch(`http://${base}/api/sessions`, { method: "POST", headers: auth })).status, 404);
    assert.equal((await fetch(`http://${base}/api/sessions/abc`, { method: "PUT", headers: auth })).status, 405);
    assert.equal((await fetch(`http://${base}/api/upload`, { method: "GET", headers: auth })).status, 404);
    assert.equal(
      (await fetch(`http://${base}/api/upload`, { method: "POST", headers: auth, body: "x" })).status,
      503,
    );

    // WebSocket em rota desconhecida → 404
    const badWs = openWs(base, `token=${TOKEN}`, "/ws-invalido");
    await assert.rejects(badWs.ready, /404/);

    // PATCH com JSON inválido ou tipos errados → 400
    const c = openWs(base, `token=${TOKEN}`);
    await c.ready;
    await c.waitFor((m) => m.some((x) => x.t === "s"));
    const id = c.msgs.find((x) => x.t === "s")!.id as string;

    for (const badBody of ["{quebrado", "null", JSON.stringify({ name: 123 }), JSON.stringify({ name: "\x1b[31m\x00" })]) {
      const r = await fetch(`http://${base}/api/sessions/${id}`, {
        method: "PATCH",
        headers: { ...auth, "Content-Type": "application/json" },
        body: badBody,
      });
      assert.equal(r.status, 400, `esperava 400 para ${badBody}`);
    }
    c.ws.close();
  } finally {
    await srv.close();
  }
});

test("saveUpload sob colisão no mesmo milissegundo nunca sobrescreve arquivos anteriores", () => {
  const dir = mkdtempSync(join(tmpdir(), "termpad-collide-"));
  try {
    const saved = [];
    for (let i = 0; i < 6; i++) {
      saved.push(saveUpload(dir, "screenshot.png", Buffer.from(`conteudo-${i}`)));
    }
    const paths = new Set(saved.map((s) => s.path));
    assert.equal(paths.size, 6, "Colisão de nome sobrescreveu um arquivo!");
    for (let i = 0; i < 6; i++) {
      assert.equal(readFileSync(saved[i]!.path, "utf8"), `conteudo-${i}`);
      assert.equal(statSync(saved[i]!.path).mode & 0o777, 0o600);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("fluxo E2E completo: 5 abas concorrentes, renomear, uploads simultâneos, reconexão e encerramento limpo", async () => {
  const uploadDir = mkdtempSync(join(tmpdir(), "termpad-e2e-"));
  const { srv, ptys, base } = await startServer({ uploadDir, maxSessions: 10 });
  const auth = { Authorization: `Bearer ${TOKEN}` };

  try {
    // 1. Abre 5 abas concorrentes
    const tabs = await Promise.all(
      Array.from({ length: 5 }, async () => {
        const c = openWs(base, `token=${TOKEN}&cols=100&rows=35`);
        await c.ready;
        await c.waitFor((m) => m.some((x) => x.t === "s"));
        const id = c.msgs.find((x) => x.t === "s")!.id as string;
        return { c, id };
      }),
    );
    assert.equal(srv.sessions.size, 5);

    // 2. Renomeia cada aba (inclusive tentando injetar ANSI)
    const names = ["claude", "dev-server", "git", "\x1b[31mtests\x1b[0m", "deploy"];
    await Promise.all(
      tabs.map(async (t, i) => {
        const res = await fetch(`http://${base}/api/sessions/${t.id}`, {
          method: "PATCH",
          headers: { ...auth, "Content-Type": "application/json" },
          body: JSON.stringify({ name: names[i] }),
        });
        assert.equal(res.status, 200);
      }),
    );

    const listRes = await fetch(`http://${base}/api/sessions`, { headers: auth });
    const { sessions } = (await listRes.json()) as { sessions: Array<{ id: string; name: string }> };
    assert.deepEqual(
      sessions.map((s) => s.name),
      ["claude", "dev-server", "git", "tests", "deploy"],
    );

    // 3. Uploads concorrentes + upload vazio (400)
    assert.equal(
      (await fetch(`http://${base}/api/upload`, { method: "POST", headers: auth, body: Buffer.alloc(0) })).status,
      400,
    );
    const uploads = await Promise.all(
      Array.from({ length: 5 }, async (_, i) => {
        const res = await fetch(`http://${base}/api/upload`, {
          method: "POST",
          headers: { ...auth, "X-Filename": "mesmo-nome.txt" },
          body: Buffer.from(`arquivo-${i}`),
        });
        assert.equal(res.status, 201);
        return (await res.json()) as { filename: string; path: string };
      }),
    );
    assert.equal(new Set(uploads.map((u) => u.path)).size, 5);

    // 4. Envia comandos em paralelo, desconecta e reconecta verificando scrollback
    for (let i = 0; i < tabs.length; i++) {
      tabs[i]!.c.ws.send(JSON.stringify({ t: "i", d: `echo tab-${i}\r` }));
      await tabs[i]!.c.waitFor((m) => m.some((x) => x.t === "o" && x.d === `echo:echo tab-${i}\r`));
      tabs[i]!.c.ws.close();
    }
    await new Promise((r) => setTimeout(r, 40));

    for (let i = 0; i < tabs.length; i++) {
      const recon = openWs(base, `token=${TOKEN}&session=${tabs[i]!.id}`);
      await recon.ready;
      await recon.waitFor((m) => m.some((x) => x.t === "o" && String(x.d).includes(`echo tab-${i}`)));
      recon.ws.close();
    }

    // 5. Encerra todas as 5 sessões e confirma 0 vazamentos de PTY
    for (const t of tabs) {
      assert.equal(
        (await fetch(`http://${base}/api/sessions/${t.id}`, { method: "DELETE", headers: auth })).status,
        204,
      );
    }
    assert.equal(srv.sessions.size, 0);
    assert.equal(ptys.length, 5);
    assert.ok(ptys.every((p) => p.killed));
  } finally {
    await srv.close();
    rmSync(uploadDir, { recursive: true, force: true });
  }
});
