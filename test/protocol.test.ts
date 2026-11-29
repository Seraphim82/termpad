import { test } from "node:test";
import assert from "node:assert/strict";
import { clampDim, encode, parseClientMessage, MAX_INPUT_CHARS } from "../src/protocol.ts";

test("aceita entrada e resize válidos", () => {
  assert.deepEqual(parseClientMessage('{"t":"i","d":"ls\\r"}'), { t: "i", d: "ls\r" });
  assert.deepEqual(parseClientMessage('{"t":"r","cols":120,"rows":40,"x":1}'),
    { t: "r", cols: 120, rows: 40 });
});

test("ignora mensagens inválidas sem lançar erro", () => {
  for (const raw of [
    "", "não é json", "null", "42", "[]", '{"t":"?"}', '{"t":"i"}', '{"t":"i","d":5}',
    '{"t":"r","cols":0,"rows":10}', '{"t":"r","cols":10.5,"rows":10}',
    '{"t":"r","cols":"80","rows":24}', '{"t":"r","cols":5000,"rows":24}',
  ]) {
    assert.equal(parseClientMessage(raw), null, raw);
  }
});

test("rejeita colagem acima do limite", () => {
  const big = JSON.stringify({ t: "i", d: "a".repeat(MAX_INPUT_CHARS + 1) });
  assert.equal(parseClientMessage(big), null);
});

test("clampDim", () => {
  assert.equal(clampDim("100", 80), 100);
  assert.equal(clampDim(null, 80), 80);
  assert.equal(clampDim("abc", 80), 80);
  assert.equal(clampDim("99999", 80), 80);
});

test("encode gera JSON", () => {
  assert.deepEqual(JSON.parse(encode({ t: "o", d: "\x1b[31mx" })), { t: "o", d: "\x1b[31mx" });
});
