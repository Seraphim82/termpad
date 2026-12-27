/** Ao voltar para uma aba, o histórico reenviado não pode gerar respostas do terminal na linha de comando. */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";
import WebSocket from "ws";
import { createServer } from "../src/server.ts";
import { FakePty } from "./helpers.ts";
// @ts-ignore: módulo JS do navegador, testado direto no Node.
import { isTerminalReply } from "../public/keys.js";

test("isTerminalReply: respostas do terminal sim, teclas e texto colado não", () => {
  for (const r of ["\x1b]11;rgb:0000/0000/0000\x1b\\", "\x1b]10;rgb:ffff/ffff/ffff\x07", "\x1b[?1;2c", "\x1b[>0;276;0c", "\x1b[12;5R", "\x1b[0n", "\x1b[?2026;2$y", "\x1b[?0u", "\x1bP>|xterm.js(6.0.0)\x1b\\"]) {
    assert.equal(isTerminalReply(r), true, JSON.stringify(r));
  }
  for (const k of ["", "a", "c", "\r", "\x03", "\x1b", "\x1b[A", "\x1bOB", "\x1b[3~", "\x1b[1;5C", "\x1b[200~11;rgb:0/0/0\x1b[201~", "11;rgb:0000/0000/0000", "\x1b[?1;2cls\r", "\x1b[I", "\x1b[<0;3;4M"]) {
    assert.equal(isTerminalReply(k), false, JSON.stringify(k));
  }
});

const TOKEN = "token-de-teste-historico-1234567890";
const ptys: FakePty[] = [];
const srv = createServer({
  token: TOKEN,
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

type Msg = { t: string; id?: string; n?: number };
async function open(query = "") {
  const ws = new WebSocket(`ws://${base}/ws?token=${TOKEN}${query}`);
  const msgs: Msg[] = [];
  ws.on("message", (d) => msgs.push(JSON.parse(d.toString())));
  for (let i = 0; i < 300 && !msgs.some((m) => m.t === "s"); i++) await sleep(10);
  await sleep(50);
  return { ws, msgs, kinds: () => msgs.map((m) => m.t).filter((t) => t === "h" || t === "o") };
}

test("servidor: `h` vem só antes do histórico; saída de agora nunca leva", async () => {
  const a = await open();
  ptys[0]!.emit("pergunta\x1b]11;?\x07");
  await sleep(50);
  assert.deepEqual(a.kinds(), ["o"], "aba nova: um programa que pergunta agora precisa da resposta");
  const { id } = a.msgs.find((m) => m.t === "s")!;
  const n = a.msgs.find((m) => m.t === "o")!.n!;
  a.ws.close();
  const b = await open(`&session=${id}`);
  ptys[0]!.emit("agora");
  await sleep(50);
  assert.deepEqual(b.kinds(), ["h", "o", "o"]);
  b.ws.close();
  const c = await open(`&session=${id}&from=${n + 5}`);
  ptys[0]!.emit("nada faltava");
  await sleep(50);
  assert.deepEqual(c.kinds(), ["o"], "retomou sem nada a reenviar");
  c.ws.close();
});
