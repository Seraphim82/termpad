/** Um pedido sem chave nunca pode encerrar o servidor: ele leva junto todas as abas (achado em 30/12/2026). */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { connect } from "node:net";
import { fileURLToPath } from "node:url";
import { WebSocket } from "ws";
import { requestUrl } from "../src/server.ts";

const from = (p: string) => JSON.stringify(new URL(p, import.meta.url).href);
let child: ChildProcess;
let port = 0;
let exit: number | null | undefined;

// Processo à parte: aqui dentro, o `node:test` seguraria a exceção que encerra o servidor de verdade.
before(async () => {
  child = spawn(process.execPath, ["--input-type=module", "-e", `
    const { createServer } = await import(${from("../src/server.ts")});
    const { FakePty } = await import(${from("./helpers.ts")});
    const s = createServer({ token: "t".repeat(32), sessionTtlMs: 60000, scrollbackChars: 20000, spawn: () => new FakePty() });
    s.http.listen(0, "127.0.0.1", () => console.log("porta " + s.http.address().port));`], { cwd: fileURLToPath(new URL("..", import.meta.url)), stdio: ["ignore", "pipe", "ignore"] });
  child.on("exit", (code) => (exit = code));
  port = await new Promise<number>((resolve) => child.stdout!.on("data", (d) => { const m = /porta (\d+)/.exec(String(d)); if (m) resolve(Number(m[1])); }));
});
after(() => { child.kill(); });

const send = (raw: string, cut = false) => new Promise<string>((resolve) => {
  let answer = "";
  const c = connect(port, "127.0.0.1", () => { c.write(raw); if (cut) c.resetAndDestroy(); });
  c.on("data", (d) => (answer += d));
  c.on("error", () => {});
  c.on("close", () => resolve(answer.split("\r\n")[0]!));
  c.setTimeout(3_000, () => c.destroy());
});
const up = "Connection: Upgrade\r\nUpgrade: websocket\r\n";
const alive = async (what: string) => {
  assert.match(await send("GET /favicon-que-nao-existe HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n"), /404/, what);
  assert.equal(exit, undefined, what);
};

test("endereço malformado recebe 400, com e sem conexão de terminal, e o servidor continua", async () => {
  for (const path of ["//", "//a:99999/ws", "//a:99999/api/pair", "http://[", "http://x/ws", "/\\", "*"]) {
    for (const extra of ["Connection: close\r\n", up]) {
      const method = path === "*" ? "OPTIONS" : "GET";
      assert.match(await send(`${method} ${path} HTTP/1.1\r\nHost: localhost\r\n${extra}\r\n`), /^HTTP\/1\.1 400/, `${path} ${extra}`);
      await alive(path);
    }
  }
});

test("quem corta a conexão no meio da recusa não derruba o servidor", async () => {
  for (const path of ["/ws", "/outra", "/ws?token=errado", "//"]) for (let i = 0; i < 5; i++) await send(`GET ${path} HTTP/1.1\r\nHost: localhost\r\n${up}\r\n`, true);
  await new Promise((r) => setTimeout(r, 200));
  await alive("conexão cortada");
});

test("mensagem de WebSocket acima do limite não derruba o servidor", async () => {
  // Conexão autenticada de verdade; depois uma mensagem maior que o maxPayload (~6 MB).
  // Sem o tratador de 'error', o `ws` encerraria o processo inteiro (achado 31/12/2026).
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?token=${"t".repeat(32)}`);
  await new Promise<void>((resolve, reject) => {
    ws.on("open", resolve);
    ws.on("error", reject);
  });
  ws.send(Buffer.alloc(8_000_000, 0x5a)); // 8 MB > maxPayload
  await new Promise((r) => setTimeout(r, 300));
  try { ws.terminate(); } catch {}
  await alive("mensagem gigante no WebSocket");
});

test("endereços comuns continuam valendo", () => {
  for (const p of ["/", "/?v=1", "/ws?token=a&session=b", "/api/files/list?path=%2Fa%2F%2Fb", "/a//b"]) assert.ok(requestUrl(p), p);
  for (const p of [undefined, "", "//", "/\\x", "http://x/", "*"]) assert.equal(requestUrl(p), null, String(p));
});
