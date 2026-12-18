/** Item 9: estado do agy pelo OSC 7501, com as sequências gravadas do agy 1.6.0 de verdade (2026-12-18). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createOscStatusReader, MAX_OSC_STATUS_LEN, parseOscStatusBody } from "../src/osc-status.ts";

// Gravadas de sessões reais do agy 1.6.0 num PTY (AGY_CLI_OSC7501=on).
const REAL = {
  auth: "\x1b]7501;state=blocked:kind=auth:app=antigravity:msg=U2lnbiBpbiByZXF1aXJlZA==\x07",
  trust: "\x1b]7501;state=blocked:kind=permission:app=antigravity:msg=VHJ1c3QgdGhpcyBmb2xkZXI/\x07",
  idle: "\x1b]7501;state=idle:app=antigravity\x07",
  working: "\x1b]7501;state=working:app=antigravity\x07",
  workingTitle: "\x1b]7501;state=working:app=antigravity:msg=Q291bnQgVFhUIEZpbGVzIEFuZCBBc2s=\x07",
  question:
    "\x1b]7501;state=blocked:kind=question:app=antigravity:msg=RW5jb250cmVpIDIgYXJxdWl2b3MgLnR4dCBuZXN0YSBwYXN0YS4gVm9jw6ogcXVlciBjcmlhciBtYWlzIHVtIGFycXVpdm8gLnR4dD8=\x07",
  done: "\x1b]7501;state=done:app=antigravity:msg=b2s=\x07",
};

const feedAll = (chunks: string[]) => {
  const r = createOscStatusReader();
  return chunks.flatMap((c) => r.feed(c));
};

test("sequências reais viram os estados do painel", () => {
  assert.deepEqual(feedAll([REAL.auth]), ["waiting"], "login = esperando você");
  assert.deepEqual(feedAll([REAL.trust]), ["permission"], "confiar na pasta = aprovação");
  assert.deepEqual(feedAll([REAL.idle]), ["idle"]);
  assert.deepEqual(feedAll([REAL.working, REAL.workingTitle]), ["working", "working"]);
  assert.deepEqual(feedAll([REAL.question]), ["waiting"], "pergunta = esperando você");
  assert.deepEqual(feedAll([REAL.done]), ["done"]);
});

test("sessão inteira gravada, no meio da tela do agy, na ordem", () => {
  const screen = `\x1b[2J\x1b[H${REAL.auth}${REAL.idle}texto da tela\r\n\x1b[32m> \x1b[0m${REAL.working}...${REAL.workingTitle}${REAL.question}`;
  assert.deepEqual(feedAll([screen]), ["waiting", "idle", "working", "working", "waiting"]);
});

test("sequência cortada em qualquer ponto entre dois pedaços é lida uma vez só", () => {
  const all = `antes ${REAL.working} meio ${REAL.done} depois`;
  for (let cut = 0; cut <= all.length; cut++) {
    assert.deepEqual(feedAll([all.slice(0, cut), all.slice(cut)]), ["working", "done"], `corte em ${cut}`);
  }
  // Um caractere por vez.
  assert.deepEqual(feedAll([...all]), ["working", "done"]);
});

test("terminador ST (ESC \\) também vale; cortado entre o ESC e a barra", () => {
  const st = "\x1b]7501;state=done:app=antigravity\x1b\\";
  assert.deepEqual(feedAll([st]), ["done"]);
  assert.deepEqual(feedAll([st.slice(0, -1), st.slice(-1)]), ["done"]);
});

test("o que não é estado do agy é ignorado", () => {
  for (const body of [
    "?", // pergunta de suporte
    "inherit",
    "state=working", // sem app
    "state=working:app=outro",
    "state=dormindo:app=antigravity",
    "state=blocked:app=antigravity", // blocked sem kind
    "state=blocked:kind=Permission!:app=antigravity",
    "state=working:state=done:app=antigravity", // chave repetida
    "app=antigravity",
    "",
  ]) {
    assert.equal(parseOscStatusBody(body), null, JSON.stringify(body));
  }
  assert.equal(parseOscStatusBody("state=failed:app=antigravity"), "failed");
  assert.equal(parseOscStatusBody("state=blocked:kind=algo_novo:app=antigravity"), "waiting", "tipo novo de espera = esperando você");
  // Outros OSC (título, blocos do item 7, 9;4) não contam.
  assert.deepEqual(feedAll(["\x1b]0;título\x07\x1b]133;A;k=abc\x07\x1b]9;4;3\x07\x1b]75010;state=done:app=antigravity\x07"]), []);
});

test("ESC no meio (sequência quebrada) não esconde a próxima", () => {
  assert.deepEqual(feedAll([`\x1b]7501;state=work\x1b[0m lixo ${REAL.done}`]), ["done"]);
});

test("msg gigante sem terminador é descartada com limite e o leitor segue funcionando", () => {
  const r = createOscStatusReader();
  assert.deepEqual(r.feed("\x1b]7501;state=working:app=antigravity:msg=" + "A".repeat(MAX_OSC_STATUS_LEN + 10)), []);
  assert.deepEqual(r.feed("B".repeat(1000)), []);
  assert.deepEqual(r.feed(REAL.done), ["done"]);
  assert.equal(parseOscStatusBody("state=done:app=antigravity:msg=" + "A".repeat(MAX_OSC_STATUS_LEN)), null);
});

test("saída comum (sem ESC) passa direto, sem guardar nada", () => {
  const r = createOscStatusReader();
  assert.deepEqual(r.feed("ls -la\r\ntotal 0\r\n"), []);
  assert.deepEqual(r.feed(REAL.working), ["working"]);
});
