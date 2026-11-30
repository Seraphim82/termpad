import { test } from "node:test";
import assert from "node:assert/strict";
// @ts-ignore: módulo JS do navegador.
import { DEFAULT_SNIPPETS, MAX_SNIPPETS, addSnippet, parseSnippets, removeSnippet } from "../public/snippets.js";

test("parseSnippets retorna padrões quando vazio ou corrompido e valida itens", () => {
  assert.deepEqual(parseSnippets(null), [...DEFAULT_SNIPPETS]);
  assert.deepEqual(parseSnippets("{quebrado"), [...DEFAULT_SNIPPETS]);
  assert.deepEqual(parseSnippets("[]"), [...DEFAULT_SNIPPETS]);

  const parsed = parseSnippets(JSON.stringify([{ label: "deploy", cmd: "npm run ios:deploy" }, { bad: true }]));
  assert.deepEqual(parsed, [{ label: "deploy", cmd: "npm run ios:deploy\r" }]);
});

test("addSnippet e removeSnippet respeitam limites, sanitizam e garantem \\r", () => {
  let list = parseSnippets(null);
  const initialLen = list.length;

  list = addSnippet(list, "  logs  ", "tail -f ~/.termpad/server.log");
  assert.equal(list.length, initialLen + 1);
  assert.deepEqual(list.at(-1), { label: "logs", cmd: "tail -f ~/.termpad/server.log\r" });

  // Comando vazio é ignorado
  assert.equal(addSnippet(list, "vazio", "   ").length, list.length);

  // Teto MAX_SNIPPETS
  while (list.length < MAX_SNIPPETS) list = addSnippet(list, `cmd${list.length}`, `echo ${list.length}`);
  assert.equal(list.length, MAX_SNIPPETS);
  assert.equal(addSnippet(list, "extra", "echo extra").length, MAX_SNIPPETS);

  // Remoção por índice válido e inválido
  const removed = removeSnippet(list, 0);
  assert.equal(removed.length, MAX_SNIPPETS - 1);
  assert.equal(removeSnippet(removed, 999).length, MAX_SNIPPETS - 1);
});
