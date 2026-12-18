/** Item 11: rolar o terminal arrastando o dedo (public/touch-scroll.js + ligação no app.js). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
// @ts-ignore: módulo JS do navegador, testado direto no Node.
import { cellAt, LONG_PRESS_MS, MAX_LINES_PER_MOVE, moveTouchScroll, selectionRange, startTouchScroll, TOUCH_SCROLL_SLOP, touchScrollMode, wordBounds } from "../public/touch-scroll.js";
import { ROUTES } from "../src/static.ts";

const CELL = 20;
type S = NonNullable<ReturnType<typeof startTouchScroll>>;

/** Move o dedo por uma lista de posições e soma as linhas. */
function drag(ys: number[], cell = CELL) {
  let s = startTouchScroll(ys[0]!) as S;
  const steps: number[] = [];
  for (const y of ys.slice(1)) {
    const r = moveTouchScroll(s, y, cell);
    s = r.state;
    steps.push(r.lines);
  }
  return { s, steps, total: steps.reduce((a, b) => a + b, 0) };
}

test("toque parado ou que anda menos que a folga não rola (tocar para focar continua igual)", () => {
  const { s, total } = drag([300, 302, 297, 300 + TOUCH_SCROLL_SLOP - 1]);
  assert.equal(total, 0);
  assert.equal(s.active, false);
});

test("dedo descendo puxa o histórico (linhas negativas); subindo, volta (positivas)", () => {
  // Passa a folga em 310, depois desce 100 px = 5 linhas para cima.
  assert.equal(drag([300, 310, 410]).total, -5);
  assert.equal(drag([300, 290, 190]).total, 5);
});

test("a folga não vira salto: conta a partir de onde o toque virou rolagem", () => {
  const { steps } = drag([300, 400]);
  assert.deepEqual(steps, [0], "o primeiro movimento só ativa");
});

test("arrasto lento soma as sobras: 1 px por vez ainda rola", () => {
  const ys = [300, 310];
  for (let i = 1; i <= 60; i++) ys.push(310 + i);
  assert.equal(drag(ys).total, -3);
});

test("ida e volta sem soltar o dedo se cancela", () => {
  assert.equal(drag([300, 310, 370, 310]).total, 0);
});

test("valores estranhos não rolam nem quebram", () => {
  assert.equal(startTouchScroll(Number.NaN), null);
  const s = startTouchScroll(300) as S;
  for (const cell of [0, -5, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.deepEqual(moveTouchScroll(s, 500, cell), { state: s, lines: 0 });
  }
  assert.deepEqual(moveTouchScroll(s, Number.NaN, CELL), { state: s, lines: 0 });
  // Salto enorme num evento só é cortado.
  const active = moveTouchScroll(s, 320, CELL).state;
  assert.equal(moveTouchScroll(active, 320 + 1_000_000, CELL).lines, -MAX_LINES_PER_MOVE);
});

test("modo: histórico no terminal normal; roda do trackpad quando o programa pega o mouse ou usa a tela alternativa", () => {
  assert.equal(touchScrollMode("normal", "none"), "lines");
  assert.equal(touchScrollMode("normal", "vt200"), "wheel");
  assert.equal(touchScrollMode("normal", "any"), "wheel");
  assert.equal(touchScrollMode("alternate", "none"), "wheel");
});

test("touch-scroll.js é módulo puro e está na lista fechada de arquivos", () => {
  const src = readFileSync(new URL("../public/touch-scroll.js", import.meta.url), "utf8");
  assert.doesNotMatch(src, /document\.|window\.|innerHTML|fetch\(|eval\(|new Function/);
  assert.match(ROUTES["/touch-scroll.js"]!.type, /javascript/);
});

test("app.js: arrastar só rola (scrollLines ou roda), nunca digita; toque passivo no início", () => {
  const app = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
  assert.match(app, /from "\.\/touch-scroll\.js\?v=__VERSION__"/);
  const start = app.indexOf("// Item 11: arrastar um dedo rola o terminal");
  const section = app.slice(start, app.indexOf('pane.addEventListener("touchcancel"', start));
  assert.ok(start > 0 && section.length > 500, "ligação do toque não encontrada");
  assert.ok(!section.includes("send("), "rolar nunca manda nada ao terminal do Mac");
  assert.ok(!/\.input\(|paste\(/.test(section), "nem digita no xterm");
  assert.match(section, /term\.scrollLines\(lines\)/);
  assert.match(section, /new WheelEvent\("wheel"/);
  assert.match(section, /"touchstart",[\s\S]*?\{ passive: true \}/);
  assert.match(section, /"touchmove",[\s\S]*?\{ passive: false \}/);
  assert.match(section, /if \(!state\.active\) return;\s*cancelLongPress\(\);[^\n]*\n\s*ev\.preventDefault\(\);/);
});

test("app.js: segurar seleciona (palavra), arrastar estende, soltar copia; rolar cancela a seleção", () => {
  const app = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
  const start = app.indexOf("// Item 11: arrastar um dedo rola o terminal");
  const section = app.slice(start, app.indexOf('pane.addEventListener("touchcancel"', start));
  assert.match(section, /window\.setTimeout\(\(\) => \{[\s\S]*?if \(!touchScroll \|\| touchScroll\.active\) return;[\s\S]*?\}, LONG_PRESS_MS\)/);
  assert.match(section, /wordBounds\(text, c\.col\)/);
  assert.match(section, /selectionRange\(touchAnchor, c, term\.cols\)/);
  assert.match(section, /if \(selecting && term\.hasSelection\(\)\) void copyTouchSelection\(term\.getSelection\(\)\)/);
  assert.match(section, /hideTouchCopy\(\); \/\/ nova seleção/);
  const copy = app.slice(app.indexOf("const touchCopyBtn"), app.indexOf('touchCopyBtn.addEventListener("click"') + 600);
  assert.match(copy, /await navigator\.clipboard\.writeText\(text\);\s*hideTouchCopy\(\);\s*flashStatus\("copiado", 1500\)/);
  // iOS recusou: o botão aparece com o texto guardado e some sozinho.
  assert.match(copy, /catch \{\s*touchCopyText = text;\s*touchCopyBtn\.hidden = false;/);
  assert.match(copy, /setTimeout\(hideTouchCopy, 10_000\)/);
  // Copiar só no click (o toque que o iOS aceita); pointerdown só segura o foco.
  assert.match(copy, /touchCopyBtn\.addEventListener\("pointerdown", \(ev\) => ev\.preventDefault\(\)\)/);
  assert.match(copy, /addEventListener\("click", \(\) => \{[\s\S]*navigator\.clipboard\.writeText\(text\)/);
  assert.ok(!copy.includes("send(") && !copy.includes("innerHTML"), "copiar não manda nada ao Mac nem monta HTML");
  const html = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
  assert.match(html, /<button id="touch-copy" type="button" hidden>Copiar<\/button>/);
});

test("cellAt: célula sob o dedo, presa à tela, com a linha no buffer inteiro", () => {
  const rect = { left: 10, top: 100, width: 800, height: 400 }; // 80 x 20 → 10 px x 20 px
  assert.deepEqual(cellAt(10, 100, rect, 80, 20, 0), { col: 0, row: 0 });
  assert.deepEqual(cellAt(10 + 25, 100 + 45, rect, 80, 20, 300), { col: 2, row: 302 });
  assert.deepEqual(cellAt(-50, 2_000, rect, 80, 20, 5), { col: 0, row: 5 + 19 }, "fora da tela: na borda");
  assert.equal(cellAt(Number.NaN, 0, rect, 80, 20, 0), null);
  assert.equal(cellAt(0, 0, { ...rect, width: 0 }, 80, 20, 0), null);
  assert.equal(cellAt(0, 0, rect, 0, 20, 0), null);
});

test("wordBounds: palavra sem espaço em volta; em cima de espaço, só a célula", () => {
  const line = "git commit -m teste  fim";
  assert.deepEqual(wordBounds(line, 5), { start: 4, end: 9 });
  assert.deepEqual(wordBounds(line, 0), { start: 0, end: 2 });
  assert.deepEqual(wordBounds(line, 23), { start: 21, end: 23 });
  assert.deepEqual(wordBounds(line, 3), { start: 3, end: 3 });
  assert.deepEqual(wordBounds(line, 99), { start: 99, end: 99 }, "depois do fim da linha");
});

test("selectionRange: da palavra inicial até o dedo, nas duas direções e entre linhas", () => {
  const anchor = { start: { col: 4, row: 10 }, end: { col: 9, row: 10 } };
  assert.deepEqual(selectionRange(anchor, { col: 6, row: 10 }, 80), { col: 4, row: 10, length: 6 }, "dentro da palavra: ela inteira");
  assert.deepEqual(selectionRange(anchor, { col: 20, row: 10 }, 80), { col: 4, row: 10, length: 17 });
  assert.deepEqual(selectionRange(anchor, { col: 1, row: 10 }, 80), { col: 1, row: 10, length: 9 }, "para trás guarda o fim da palavra");
  assert.deepEqual(selectionRange(anchor, { col: 2, row: 12 }, 80), { col: 4, row: 10, length: 2 * 80 - 4 + 2 + 1 });
  assert.deepEqual(selectionRange(anchor, { col: 70, row: 9 }, 80), { col: 70, row: 9, length: 10 + 10 });
});

test("segurar o dedo: tempo de iOS (perto de meio segundo)", () => {
  assert.ok(LONG_PRESS_MS >= 350 && LONG_PRESS_MS <= 700);
});

test("app nativo: seleção com o dedo vai pelo canal termpadCopy (frame principal, mesma origem, com limite)", () => {
  const app = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
  const web = readFileSync(new URL("../ios/Termpad/TerminalWebView.swift", import.meta.url), "utf8");
  const cfg = readFileSync(new URL("../ios/Termpad/ConnectionConfig.swift", import.meta.url), "utf8");
  const copy = app.slice(app.indexOf("async function copyTouchSelection"), app.indexOf('touchCopyBtn.addEventListener("pointerdown"'));
  assert.match(copy, /const appCopy = g\.webkit\?\.messageHandlers\?\.termpadCopy;\s*if \(appCopy && text\.length <= MAX_APP_COPY_CHARS\)/);
  assert.match(copy, /appCopy\.postMessage\(\{ text \}\)/);
  const jsMax = Number(/const MAX_APP_COPY_CHARS = ([\d_]+);/.exec(app)![1]!.replace(/_/g, ""));
  const swMax = Number(/static let maxPageCopyChars = ([\d_]+)/.exec(cfg)![1]!.replace(/_/g, ""));
  assert.equal(jsMax, swMax, "mesmo limite nos dois lados");
  assert.match(web, /userContentController\.add\(context\.coordinator, name: "termpadCopy"\)/);
  assert.match(web, /removeScriptMessageHandler\(forName: "termpadCopy"\)/);
  const handler = web.slice(web.indexOf('if message.name == "termpadCopy"'), web.indexOf('if message.name == "termpadToken"'));
  assert.match(handler, /isMainFrame: message\.frameInfo\.isMainFrame/);
  assert.match(handler, /ConnectionConfig\.copyTextFromPageMessage\(/);
  assert.match(handler, /UIPasteboard\.general\.string = text/);
  assert.ok(!/print\(|NSLog|os_log/.test(handler), "o texto copiado nunca vai para log");
});
