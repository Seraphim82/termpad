import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
// @ts-ignore: módulo JS do navegador.
import { DEFAULT_SNIPPETS, MAX_SNIPPETS, RESUME_SNIPPETS, addSnippet, mergeMissingSnippets, parseSnippets, removeSnippet } from "../public/snippets.js";

test("parseSnippets retorna padrões quando nunca salvo/corrompido e respeita lista vazia salva", () => {
  assert.deepEqual(parseSnippets(null), [...DEFAULT_SNIPPETS]);
  assert.deepEqual(parseSnippets("{quebrado"), [...DEFAULT_SNIPPETS]);
  assert.deepEqual(parseSnippets("[]"), []);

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

test("⚡ de fábrica traz o 'continuar' de Claude, Antigravity e Codex com os comandos certos", () => {
  const cmds = DEFAULT_SNIPPETS.map((s: { cmd: string }) => s.cmd);
  for (const c of ["claude --continue\r", "agy --continue\r", "codex resume --last\r"]) {
    assert.ok(cmds.includes(c), `faltou ${JSON.stringify(c)}`);
  }
  assert.deepEqual(RESUME_SNIPPETS.map((s: { cmd: string }) => s.cmd), ["claude --continue\r", "agy --continue\r", "codex resume --last\r"]);
  assert.ok(DEFAULT_SNIPPETS.length <= MAX_SNIPPETS);
  assert.equal(new Set(cmds).size, cmds.length, "sem comandos repetidos");
  for (const s of DEFAULT_SNIPPETS) {
    assert.deepEqual(parseSnippets(JSON.stringify([s])), [s], "o padrão sobrevive à sanitização");
  }
  assert.ok(Object.isFrozen(RESUME_SNIPPETS));
});

test("mergeMissingSnippets: acrescenta só o que falta, no fim, sem duplicar nem passar do limite", () => {
  const mine = [{ label: "deploy", cmd: "npm run deploy\r" }, { label: "meu claude", cmd: "claude --continue\r" }];
  const merged = mergeMissingSnippets(mine, RESUME_SNIPPETS);
  assert.deepEqual(merged, [
    { label: "deploy", cmd: "npm run deploy\r" },
    { label: "meu claude", cmd: "claude --continue\r" }, // o do usuário fica com o nome dele
    { label: "agy continuar", cmd: "agy --continue\r" },
    { label: "codex continuar", cmd: "codex resume --last\r" },
  ]);
  assert.equal(mine.length, 2, "não altera a lista original");
  assert.deepEqual(mergeMissingSnippets(merged, RESUME_SNIPPETS), merged, "rodar de novo não duplica");
  assert.deepEqual(mergeMissingSnippets([], RESUME_SNIPPETS).length, 3);

  const full = Array.from({ length: MAX_SNIPPETS - 1 }, (_, i) => ({ label: `c${i}`, cmd: `echo ${i}\r` }));
  const capped = mergeMissingSnippets(full, RESUME_SNIPPETS);
  assert.equal(capped.length, MAX_SNIPPETS, "respeita MAX_SNIPPETS");
  assert.equal(capped.at(-1)!.cmd, "claude --continue\r");
});

test("app.js oferece os 'continuar' uma única vez a quem já tinha lista salva", () => {
  const app = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
  assert.match(app, /snippetsResume: "termpad\.snippets\.resume"/);
  assert.match(app, /if \(store\.get\(STORE\.snippetsResume\) !== "1"\) \{[\s\S]{0,300}mergeMissingSnippets\(snippets, RESUME_SNIPPETS\)[\s\S]{0,200}store\.set\(STORE\.snippetsResume, "1"\)/);
});
