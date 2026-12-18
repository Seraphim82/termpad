/** Item 8b: ligação dos pares de abas na tela (app.js e style.css). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const app = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
const css = readFileSync(new URL("../public/style.css", import.meta.url), "utf8");
const fn = (name: string) => {
  const start = app.indexOf(`function ${name}(`);
  assert.ok(start !== -1, `função ${name} não encontrada`);
  return app.slice(start, app.indexOf("\n}\n", start));
};

test("a divisão única (splitTab) saiu: o app usa a lista de pares", () => {
  assert.doesNotMatch(app, /splitTab|split-secondary/);
  assert.match(app, /from "\.\/pairs\.js\?v=__VERSION__"/);
  assert.match(app, /let pairs = \[\];/);
});

test("cada aba do par fica sempre no seu lado (coluna fixa no CSS, não a ordem do DOM)", () => {
  assert.match(css, /#term\.split \.pane\.split-left \{ grid-column: 1; grid-row: 1; \}/);
  assert.match(css, /#term\.split \.pane\.split-right \{ grid-column: 2; grid-row: 1; \}/);
  assert.doesNotMatch(css, /split-secondary/);
  const sync = fn("syncSplitPanes");
  assert.match(sync, /pairs = prunePairs\(pairs, tabs\);/);
  assert.match(sync, /classList\.toggle\("split-left", layout\?\.left === t\)/);
  assert.match(sync, /classList\.toggle\("split-right", layout\?\.right === t\)/);
});

test("Cmd+\\ / botão: aba com par desfaz o par; solta faz par com a mais próxima ou abre uma nova", () => {
  const toggle = fn("toggleSplit");
  assert.match(toggle, /if \(pairOf\(pairs, current\)\) \{\s*pairs = removeTab\(pairs, current\);/);
  assert.match(toggle, /pickPartner\(tabs, pairs, current\) \?\? createTab\(null, null, false\)/);
  assert.match(toggle, /pairs\.length >= MAX_PAIRS[\s\S]{0,40}flashStatus\(/, "limite avisa antes de abrir aba nova");
  assert.ok(toggle.indexOf("MAX_PAIRS") < toggle.indexOf("createTab"), "não abre aba se não vai poder parear");
});

test("fechar aba do par: a outra fica sozinha e vira a ativa se a fechada era a ativa", () => {
  const close = app.slice(app.indexOf("async function closeTab("), app.indexOf("function openRename("));
  assert.match(close, /pairs = removeTab\(pairs, tab\);/);
  assert.match(close, /activateTab\(survivor \?\? tabs\[Math\.min\(idx, tabs\.length - 1\)\]\);/);
  assert.match(close, /activeTab = null;\s*pairs = \[\];/);
});

test("tocar na outra metade passa o foco sem trocar os lados; ajuste de tamanho cobre as duas", () => {
  assert.match(app, /if \(tab !== activeTab && visibleTabs\(\)\.includes\(tab\)\) activateTab\(tab\);/);
  assert.match(fn("fitActiveTab"), /const visible = visibleTabs\(\);/);
  assert.doesNotMatch(fn("activateTab"), /pairs/, "ativar uma aba não mexe nos pares");
});

test("na barra, as duas abas do par têm a mesma cor (texto forte, fundo transparente), sem innerHTML", () => {
  const render = fn("renderTabs");
  assert.match(render, /const pair = pairOf\(pairs, tab\);/);
  assert.match(render, /btn\.style\.setProperty\("--pair-rgb", PAIR_COLORS\[pair\.color\]\.join\(", "\)\);/);
  assert.doesNotMatch(render, /innerHTML/);
  assert.match(css, /\.tab\.paired \{\s*color: rgb\(var\(--pair-rgb\)\);\s*background: rgba\(var\(--pair-rgb\), 0\.\d+\);/);
});

test("trocar ou desfazer par redesenha a barra (as cores acompanham)", () => {
  assert.match(fn("toggleSplit"), /syncSplitPanes\(\);\s*renderTabs\(\);/);
});
