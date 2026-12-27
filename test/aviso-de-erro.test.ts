/** "agy parou com um erro": texto fixo próprio, e só o servidor cria esse aviso (hook nenhum pode pedir). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { HOOK_KINDS, notifyText, parseNotifyRequest, shouldPush } from "../src/notify.ts";
import { classifyHookEvent } from "../src/claude-hook.ts";
// @ts-ignore: módulo JS do navegador, testado direto no Node.
import { claudeNotice } from "../public/keys.js";

test("texto do push e da faixa dizem que deu erro", () => {
  assert.equal(notifyText("error", "agy").message, "agy parou com um erro.");
  assert.equal(notifyText("stop", "agy").message, "agy terminou uma tarefa.", "o término não muda");
  assert.deepEqual(claudeNotice("error", "zsh 1", "agy"), { text: "agy parou com um erro · zsh 1", approval: false, autoHideMs: 0 });
});

test("push do erro segue a regra do término: só sem ninguém olhando a aba", () => {
  assert.equal(shouldPush("error", 0), true);
  assert.equal(shouldPush("error", 1), false);
});

test("hook não consegue pedir o aviso de erro", () => {
  assert.ok(!(HOOK_KINDS as readonly string[]).includes("error"));
  assert.equal(parseNotifyRequest({ kind: "error", agent: "agy" }), null);
  assert.equal(classifyHookEvent("error", {}), null);
});
