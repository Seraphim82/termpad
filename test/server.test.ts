/** Testes de ponta a ponta: HTTP + WebSocket de verdade, shell falso. */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { WebSocket } from "ws";
import { createServer } from "../src/server.ts";
import { FakePty } from "./helpers.ts";

const TOKEN = "token-de-teste-1234567890";
const ptys: FakePty[] = [];
const srv = createServer({
  token: TOKEN,
  spawn: (c, r) => { const p = new FakePty(c, r); ptys.push(p); return p; },
  sessionTtlMs: 60_000,
  scrollbackChars: 10_000,
});
await new Promise<void>((r) => srv.http.listen(0, "127.0.0.1", r));
const base = `127.0.0.1:${(srv.http.address() as AddressInfo).port}`;
after(() => srv.close());

type Msg = { t: string; [k: string]: unknown };

/** Abre um WebSocket e coleta as mensagens. */
function open(query: string) {
  const ws = new WebSocket(`ws://${base}/ws?${query}`);
  const msgs: Msg[] = [];
  ws.on("message", (d) => msgs.push(JSON.parse(d.toString())));
  const waitFor = async (pred: (m: Msg[]) => boolean) => {
    for (let i = 0; i < 100 && !pred(msgs); i++) await new Promise((r) => setTimeout(r, 10));
    assert.ok(pred(msgs), `timeout; recebido: ${JSON.stringify(msgs)}`);
  };
  return { ws, msgs, waitFor, ready: new Promise((res, rej) => { ws.on("open", res); ws.on("error", rej); }) };
}

test("serve a página e os arquivos do xterm", async () => {
  for (const path of ["/", "/app.js", "/keys.js", "/themes.js", "/style.css", "/vendor/xterm.js", "/vendor/xterm.css", "/vendor/addon-fit.js", "/vendor/addon-web-links.js", "/manifest.webmanifest"]) {
    const res = await fetch(`http://${base}${path}`);
    assert.equal(res.status, 200, path);
    assert.ok((await res.text()).length > 0, path);
  }
});

test("iPad nunca usa arquivo velho: sem cache e URLs com versão", async () => {
  const page = await fetch(`http://${base}/`);
  assert.equal(page.headers.get("cache-control"), "no-store");
  const html = await page.text();
  assert.ok(!html.includes("__VERSION__"), "marcador não substituído no HTML");
  const v = html.match(/\/app\.js\?v=([a-z0-9]+)/)?.[1];
  assert.ok(v, "app.js sem versão na URL");

  const app = await (await fetch(`http://${base}/app.js?v=${v}`)).text();
  assert.ok(!app.includes("__VERSION__"), "marcador não substituído no app.js");
  assert.ok(app.includes(`./keys.js?v=${v}`), "keys.js importado sem a mesma versão");

  const keys = await fetch(`http://${base}/keys.js?v=${v}`);
  assert.equal(keys.status, 200);
  assert.match(await keys.text(), /ctrlC/);
});

test("não serve nada fora da lista (sem path traversal)", async () => {
  for (const path of ["/../package.json", "/%2e%2e/package.json", "/vendor/../../src/auth.ts", "/etc/passwd", "/constructor"]) {
    const res = await fetch(`http://${base}${path}`);
    assert.equal(res.status, 404, path);
  }
});

test("POST /auth diz se o token vale", async () => {
  const check = (auth?: string) =>
    fetch(`http://${base}/auth`, { method: "POST", headers: auth ? { Authorization: auth } : {} })
      .then((r) => r.status);
  assert.equal(await check(`Bearer ${TOKEN}`), 204);
  assert.equal(await check("Bearer errado"), 401);
  assert.equal(await check(), 401);
});

test("WebSocket sem token ou com token errado é recusado", async () => {
  for (const q of ["", "token=errado"]) {
    const { ready } = open(q);
    await assert.rejects(ready, /401/);
  }
});

test("terminal: recebe id, envia tecla, recebe saída, redimensiona", async () => {
  const c = open(`token=${TOKEN}&cols=100&rows=30`);
  await c.ready;
  await c.waitFor((m) => m.some((x) => x.t === "s"));
  const pty = ptys.at(-1)!;
  assert.deepEqual(pty.size, [100, 30]);

  c.ws.send(JSON.stringify({ t: "i", d: "claude\r" }));
  await c.waitFor((m) => m.some((x) => x.t === "o" && x.d === "echo:claude\r"));

  c.ws.send(JSON.stringify({ t: "r", cols: 50, rows: 20 }));
  c.ws.send("lixo que deve ser ignorado");
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual(pty.size, [50, 20]);
  assert.equal(c.ws.readyState, WebSocket.OPEN);
  c.ws.close();
});

test("reconexão volta para a mesma sessão com histórico", async () => {
  const a = open(`token=${TOKEN}`);
  await a.ready;
  await a.waitFor((m) => m.some((x) => x.t === "s"));
  const id = a.msgs.find((x) => x.t === "s")!.id as string;
  const count = ptys.length;
  ptys.at(-1)!.emit("saída antiga");
  a.ws.close();
  await new Promise((r) => setTimeout(r, 30));

  const b = open(`token=${TOKEN}&session=${id}`);
  await b.ready;
  await b.waitFor((m) => m.some((x) => x.t === "o" && String(x.d).includes("saída antiga")));
  assert.equal(b.msgs[0]!.id, id);
  assert.equal(ptys.length, count, "não deve abrir outro shell");
  b.ws.close();
});

test("quando o shell sai, o cliente recebe o código e a conexão fecha", async () => {
  const c = open(`token=${TOKEN}`);
  await c.ready;
  await c.waitFor((m) => m.some((x) => x.t === "s"));
  const closed = new Promise((r) => c.ws.on("close", r));
  ptys.at(-1)!.exit(0);
  await c.waitFor((m) => m.some((x) => x.t === "x" && x.code === 0));
  await closed;
});

test("API /api/sessions exige token e permite listar, renomear e encerrar", async () => {
  const auth = { Authorization: `Bearer ${TOKEN}` };

  // Sem token ou token errado → 401
  assert.equal((await fetch(`http://${base}/api/sessions`)).status, 401);
  assert.equal(
    (await fetch(`http://${base}/api/sessions`, { headers: { Authorization: "Bearer errado" } })).status,
    401,
  );

  // Abre duas sessões via WebSocket
  const a = open(`token=${TOKEN}`);
  const b = open(`token=${TOKEN}`);
  await Promise.all([a.ready, b.ready]);
  await Promise.all([
    a.waitFor((m) => m.some((x) => x.t === "s")),
    b.waitFor((m) => m.some((x) => x.t === "s")),
  ]);
  const idA = a.msgs.find((x) => x.t === "s")!.id as string;
  const nameA = a.msgs.find((x) => x.t === "s")!.name as string;
  const idB = b.msgs.find((x) => x.t === "s")!.id as string;
  assert.ok(nameA.startsWith("zsh "));

  // Lista contém ambas
  const listRes = await fetch(`http://${base}/api/sessions`, { headers: auth });
  assert.equal(listRes.status, 200);
  const { sessions } = (await listRes.json()) as { sessions: Array<{ id: string; name: string }> };
  assert.ok(sessions.some((s) => s.id === idA));
  assert.ok(sessions.some((s) => s.id === idB));

  // Renomear sessão A
  const patchRes = await fetch(`http://${base}/api/sessions/${idA}`, {
    method: "PATCH",
    headers: { ...auth, "Content-Type": "application/json" },
    body: JSON.stringify({ name: "claude" }),
  });
  assert.equal(patchRes.status, 200);
  const { session: updated } = (await patchRes.json()) as { session: { id: string; name: string } };
  assert.equal(updated.name, "claude");

  // Nome inválido → 400; sessão inexistente → 404
  assert.equal(
    (await fetch(`http://${base}/api/sessions/${idA}`, {
      method: "PATCH",
      headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({ name: "   " }),
    })).status,
    400,
  );
  assert.equal(
    (await fetch(`http://${base}/api/sessions/nao-existe`, {
      method: "PATCH",
      headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({ name: "git" }),
    })).status,
    404,
  );

  // DELETE encerra a sessão B e fecha o WebSocket dela
  const closedB = new Promise((r) => b.ws.on("close", r));
  const delRes = await fetch(`http://${base}/api/sessions/${idB}`, { method: "DELETE", headers: auth });
  assert.equal(delRes.status, 204);
  await closedB;
  assert.equal(
    (await fetch(`http://${base}/api/sessions/${idB}`, { method: "DELETE", headers: auth })).status,
    404,
  );

  a.ws.close();
});
