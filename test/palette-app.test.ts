/** Item 8: ligação da paleta e dos workspaces na tela (app.js, index.html, lista fechada). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ROUTES } from "../src/static.ts";

const app = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
const html = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
const section = app.slice(app.indexOf("// === Paleta de comandos e workspaces (item 8) ==="), app.indexOf("// === fim da paleta ==="));

test("palette.js e workspaces.js estão na lista fechada de arquivos", () => {
  assert.match(ROUTES["/palette.js"]!.type, /javascript/);
  assert.match(ROUTES["/workspaces.js"]!.type, /javascript/);
  assert.match(app, /from "\.\/palette\.js\?v=__VERSION__"/);
  assert.match(app, /from "\.\/workspaces\.js\?v=__VERSION__"/);
});

test("botão ⌘ e painel da paleta no HTML", () => {
  assert.match(html, /id="palette-btn"[^>]*aria-label="Paleta de comandos"/);
  assert.match(html, /<section id="palette" hidden role="dialog"/);
  assert.match(html, /id="palette-list" role="listbox"/);
});

test("paleta só monta a lista com textContent (sem innerHTML) e não usa confirm/prompt", () => {
  assert.ok(section.length > 1000, "seção da paleta não encontrada");
  assert.ok(!section.includes("innerHTML"));
  assert.ok(!/\b(confirm|prompt|alert)\(/.test(section));
  assert.match(section, /label\.textContent = item\.label/);
});

test("nada roda sozinho: o único envio ao terminal é o snippet escolhido em runPaletteItem", () => {
  const sends = section.match(/send\(/g) ?? [];
  assert.equal(sends.length, 1, "um só send() na paleta");
  const run = section.slice(section.indexOf("async function runPaletteItem"), section.indexOf("async function saveWorkspace"));
  assert.match(run, /if \(s && activeTab\) send\(activeTab, \{ t: "i", d: s\.cmd \}\)/);
  const restore = section.slice(section.indexOf("async function restoreWorkspace"), section.indexOf("paletteInput.addEventListener"));
  assert.ok(!restore.includes("send("), "restaurar não digita nada");
  assert.ok(!restore.includes("closeTab"), "restaurar não fecha abas");
  assert.match(restore, /const keep = restoredTabName\(t\.name\);\s*opened\.set\(t\.index, createTab\(null, keep, false, \{ cwd: t\.dir, rename: keep \}\)\);/);
});

test("apagar workspace pede confirmação (modo delete) antes do DELETE", () => {
  assert.match(section, /id\.startsWith\("ws-delete:"\)[\s\S]{0,80}setPaletteMode\(\{ kind: "delete"/);
  assert.match(section, /paletteMode\?\.kind === "delete"\) void deleteWorkspace/);
});

test("Ctrl+Shift+P / ponte do app nativo abrem a paleta; atalhos globais ficam quietos com ela aberta", () => {
  assert.match(app, /shortcut\.action === "palette"\) \{\s*openPalette\(\);/);
  assert.match(app, /palette: \(\) => openPalette\(\),/);
  assert.match(app, /if \(!paletteEl\.hidden\) return; \/\/ a paleta cuida das próprias teclas/);
});

test("cwd só na aba nova e aviso quando o Mac recusa a pasta", () => {
  assert.match(app, /withStartCwd\(wsUrl\(location, \{ token, session: requestedId, cols, rows, from \}\), tab\.startCwd\)/);
  assert.match(app, /startCwd: sessionId \? null : extra\.cwd \?\? null/);
  assert.match(app, /const refused = refusedCwdNotice\(msg, tab\.startCwd\);[\s\S]{0,80}tab\.startCwd = null;/);
});

test("restaurar aplica os pares salvos; a ativa restaurada sem par ocupa a tela toda (item 8b)", () => {
  const restore = section.slice(section.indexOf("async function restoreWorkspace"), section.indexOf("paletteInput.addEventListener"));
  // A ativa restaurada é ativada antes de montar os pares: a tela mostra o par dela, ou só ela.
  assert.match(restore, /if \(first\) activateTab\(first\);[\s\S]*pairsFromIndices\([\s\S]*\(i\) => opened\.get\(i\)\)\) \{\s*pairs = addPair\(pairs, tabs, p\.left, p\.right\);\s*\}\s*syncSplitPanes\(\);/);
  assert.doesNotMatch(restore, /pairs = \[\]/, "restaurar não desfaz os pares das abas que já estavam abertas");
});

test("botão ⌘ abre no click (no iPad o teclado virtual só aparece com foco num toque completo) e o foco vem primeiro", () => {
  assert.match(section, /paletteBtn\.addEventListener\("pointerdown", \(ev\) => ev\.preventDefault\(\)\);/);
  assert.match(section, /paletteBtn\.addEventListener\("click", \(\) => \{\s*if \(paletteEl\.hidden\) openPalette\(\);/);
  const open = section.slice(section.indexOf("function openPalette()"), section.indexOf("function closePalette()"));
  assert.match(open, /paletteEl\.hidden = false;[\s\S]{0,120}paletteInput\.focus\(\);\s*setPaletteMode\(null\);/);
});

test("lista da paleta encolhe com o teclado (sem altura fixa em vh)", () => {
  const css = readFileSync(new URL("../public/style.css", import.meta.url), "utf8");
  const list = css.slice(css.indexOf("#palette-list {"), css.indexOf("}", css.indexOf("#palette-list {")));
  assert.doesNotMatch(list, /vh/);
  assert.match(list, /min-height: 0;/);
});

test("cada { t: \"s\" } (conexão nova ou volta) reinicia o aquecimento do palpite de tarefa concluída", () => {
  assert.match(app, /tab\.idleWarmUntil = Date\.now\(\) \+ IDLE_WARMUP_MS;\s*tab\.idleNotifier\.reset\(\);/);
  assert.match(app, /if \(feedsIdleGuess\(\{ now: Date\.now\(\), warmUntil: tab\.idleWarmUntil, isActive: tab === activeTab, hidden: document\.hidden \}\)\) \{\s*tab\.idleNotifier\.onOutput\(msg\.d\);/);
});
