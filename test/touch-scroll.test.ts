/** Item 11: rolar o terminal arrastando o dedo (public/touch-scroll.js + ligação no app.js). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
// @ts-ignore: módulo JS do navegador, testado direto no Node.
import { MAX_LINES_PER_MOVE, moveTouchScroll, startTouchScroll, TOUCH_SCROLL_SLOP, touchScrollMode } from "../public/touch-scroll.js";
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
  const section = app.slice(start, app.indexOf('pane.addEventListener("touchcancel", endTouchScroll);', start));
  assert.ok(start > 0 && section.length > 500, "ligação do toque não encontrada");
  assert.ok(!section.includes("send("), "rolar nunca manda nada ao terminal do Mac");
  assert.ok(!/\.input\(|paste\(/.test(section), "nem digita no xterm");
  assert.match(section, /term\.scrollLines\(lines\)/);
  assert.match(section, /new WheelEvent\("wheel"/);
  assert.match(section, /"touchstart",[\s\S]*?\{ passive: true \}/);
  assert.match(section, /"touchmove",[\s\S]*?\{ passive: false \}/);
  assert.match(section, /if \(!state\.active\) return;\s*ev\.preventDefault\(\);/);
});
