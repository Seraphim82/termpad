/** agy: aviso quando termina ou pergunta no meio da tarefa (estado lido do terminal, OSC 7501). */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";
import WebSocket from "ws";
import { createServer } from "../src/server.ts";
import { FakePty } from "./helpers.ts";

const TOKEN = "token-de-teste-agy-aviso-1234567890";
const ptys: FakePty[] = [];
const pushes: string[] = [];
const srv = createServer({
  token: TOKEN,
  push: async (kind, agent) => {
    pushes.push(`${agent}|${kind}`);
    return "sent";
  },
  spawn: (c, r) => {
    const p = new FakePty(c, r);
    ptys.push(p);
    return p;
  },
  sessionTtlMs: 60_000,
  scrollbackChars: 1_000,
});
await new Promise<void>((r) => srv.http.listen(0, "127.0.0.1", r));
const base = `127.0.0.1:${(srv.http.address() as AddressInfo).port}`;
after(() => srv.close());

type Msg = { t: string; [k: string]: unknown };
const osc = (body: string) => `\x1b]7501;${body}:app=antigravity\x07`;

/** Abre uma aba nova, manda os estados e devolve os avisos que saíram (na aba e por push). Padrão: iPad bloqueado. */
async function run(states: string[], visible = false) {
  pushes.length = 0;
  const ws = new WebSocket(`ws://${base}/ws?token=${TOKEN}`);
  const msgs: Msg[] = [];
  ws.on("message", (d) => msgs.push(JSON.parse(d.toString())));
  for (let i = 0; i < 300 && !msgs.some((m) => m.t === "s"); i++) await sleep(10);
  assert.ok(msgs.some((m) => m.t === "s"), "aba aberta");
  ws.send(JSON.stringify({ t: "v", visible }));
  await sleep(50);
  const pty = ptys[ptys.length - 1]!;
  for (const s of states) pty.emit(osc(s));
  await sleep(120);
  ws.close();
  return { push: [...pushes], tab: msgs.filter((m) => m.t === "n").map((m) => `${m.agent}|${m.kind}`) };
}

test("agy: terminou a tarefa = um aviso só, na aba e por push", async () => {
  const r = await run(["state=working", "state=done", "state=done", "state=idle"]);
  assert.deepEqual(r, { push: ["agy|stop"], tab: ["agy|stop"] });
});

test("agy: terminou com você olhando a aba = aviso só na aba, sem push (como o Claude e o Codex)", async () => {
  assert.deepEqual(await run(["state=working", "state=done"], true), { push: [], tab: ["agy|stop"] });
});

// Decisão do usuário (2026-12-27): erro não é mais avisado como "terminou uma tarefa".
test("agy: parou com erro avisa como erro, não como término", async () => {
  assert.deepEqual((await run(["state=working", "state=failed"])).push, ["agy|error"]);
});

test("agy: pergunta no meio da tarefa = 'está esperando você'", async () => {
  assert.deepEqual((await run(["state=working", "state=blocked:kind=question"])).push, ["agy|waiting"]);
});

test("agy: abrir, entrar na conta e ficar parado não avisam", async () => {
  assert.deepEqual(await run(["state=idle", "state=blocked:kind=auth", "state=idle", "state=done"]), { push: [], tab: [] });
});

/** Sequências gravadas do agy 1.6.4 de verdade (2026-12-27), só estado e tipo. Ao abrir ele passa por `auth` por uns 50 ms. */
const OPEN = ["state=blocked:kind=auth", "state=idle"];
const REAL: [string, string[], string[]][] = [
  ["tarefa simples", ["state=working", "state=done"], ["agy|stop"]],
  ["pergunta respondida", ["state=working", "state=blocked:kind=question", "state=working", "state=done"], ["agy|waiting", "agy|stop"]],
  ["permissão negada", ["state=working", "state=blocked:kind=permission", "state=idle"], ["agy|waiting"]],
  ["interrompido com Esc ou Ctrl+C", ["state=working", "state=idle"], []],
  ["só abriu, retomou a conversa ou saiu", ["state=idle"], []],
];
for (const [name, states, expected] of REAL) {
  test(`agy 1.6.4, iPad bloqueado: ${name}`, async () => {
    assert.deepEqual((await run([...OPEN, ...states])).push, expected);
  });
}

test("agy 1.6.4: o erro vem como `error` e avisa como o antigo `failed`", async () => {
  assert.deepEqual((await run(["state=working", "state=error"])).push, ["agy|error"]);
});

test("agy: terminou com você olhando, bloqueou e terminou outra em segundos = o segundo aviso sai", async () => {
  pushes.length = 0;
  const ws = new WebSocket(`ws://${base}/ws?token=${TOKEN}`);
  const msgs: Msg[] = [];
  ws.on("message", (d) => msgs.push(JSON.parse(d.toString())));
  for (let i = 0; i < 300 && !msgs.some((m) => m.t === "s"); i++) await sleep(10);
  const pty = ptys[ptys.length - 1]!;
  const task = async () => {
    for (const s of ["state=working", "state=done"]) pty.emit(osc(s));
    await sleep(50);
  };
  await task();
  assert.deepEqual(pushes, [], "na tela: só o aviso da aba");
  ws.send(JSON.stringify({ t: "v", visible: false }));
  await sleep(50);
  await task();
  assert.deepEqual(pushes, ["agy|stop"]);
  await task();
  assert.deepEqual(pushes, ["agy|stop"], "repetido em seguida continua segurado");
  ws.close();
});
