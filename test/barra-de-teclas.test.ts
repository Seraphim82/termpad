/** Barra de teclas com o dedo: arrastar rola sem apertar, e nenhuma tecla aparece cortada (visto no iPad, 2026-12-28). */
import { test } from "node:test";
import assert from "node:assert/strict";
// @ts-ignore: módulo JS do navegador, testado direto no Node.
import { barLayout, onBarPress } from "../public/keys.js";

function at(type: string, pointerType: string, x = 0, y = 0, pointerId = 1): Event {
  return Object.assign(new Event(type, { cancelable: true }), { pointerType, clientX: x, clientY: y, pointerId });
}
function bar(scrolls: boolean) {
  const el = new EventTarget();
  const seen = { calls: 0 };
  onBarPress(el, () => seen.calls++, () => scrolls);
  return { el, seen };
}

test("dedo numa barra que rola: só vale ao soltar, e o foco fica onde está", () => {
  const { el, seen } = bar(true);
  const down = at("pointerdown", "touch", 50, 10);
  el.dispatchEvent(down);
  assert.equal(seen.calls, 0);
  assert.equal(down.defaultPrevented, true);
  el.dispatchEvent(at("pointerup", "touch", 53, 12));
  assert.equal(seen.calls, 1);
});

test("arrastar nunca aperta: rolagem assumida, dedo longe ou dedo que foi e voltou", () => {
  const { el, seen } = bar(true);
  el.dispatchEvent(at("pointerdown", "touch", 50));
  el.dispatchEvent(at("pointercancel", "touch", 60));
  el.dispatchEvent(at("pointerup", "touch", 50));
  el.dispatchEvent(at("pointerdown", "touch", 50));
  el.dispatchEvent(at("pointerup", "touch", 90));
  el.dispatchEvent(at("pointerdown", "touch", 50));
  el.dispatchEvent(at("pointermove", "touch", 90));
  el.dispatchEvent(at("pointerup", "touch", 50));
  el.dispatchEvent(at("pointerdown", "touch", 50, 0, 1));
  el.dispatchEvent(at("pointerup", "touch", 50, 0, 2)); // outro dedo
  assert.equal(seen.calls, 0);
});

test("trackpad, ou barra em que tudo cabe: age na hora e uma vez só, como antes", () => {
  for (const [scrolls, kind] of [[true, "mouse"], [false, "touch"]] as const) {
    const { el, seen } = bar(scrolls);
    el.dispatchEvent(at("pointerdown", kind));
    assert.equal(seen.calls, 1);
    el.dispatchEvent(at("pointerup", kind));
    assert.equal(seen.calls, 1);
  }
});

/** Largura útil: 6 à esquerda e a reserva do botão de teclado à direita, como no style.css. */
const usable = (w: number) => w - 6 - (w >= 1200 ? 140 : 92);
const lay = (w: number, h: number, systems = 3) => barLayout({ width: systems ? usable(w) : w - 12, height: h, keys: 18, systems });

test("qualquer largura de janela: as 18 teclas cabem inteiras ao lado dos sistemas", () => {
  for (const systems of [3, 0]) for (let w = 320; w <= 1600; w++) {
    const b = lay(w, 1000, systems);
    const side = systems === 0 ? 0 : (b.stacked ? 44 : 144) + 6;
    const area = (systems ? usable(w) : w - 12) - side;
    assert.ok(b.columns * b.keyWidth + (b.columns - 1) * 4 <= area + 0.001, `${w}px passa da área`);
    assert.ok(b.columns * b.rows >= 18, `${w}px deixa tecla de fora`);
    assert.ok(b.keyWidth >= 36 && b.keyWidth <= 48, `${w}px: tecla de ${b.keyWidth}`);
    assert.equal(b.scrolls, false);
  }
});

test("mais largura nunca pede mais linhas", () => {
  let last = Infinity;
  for (let w = 320; w <= 1600; w++) {
    const { rows } = lay(w, 1000);
    assert.ok(rows <= last, `${w}px subiu para ${rows} linhas`);
    last = rows;
  }
  assert.equal(last, 1);
});

test("tamanhos reais: 11 e 13 polegadas em pé numa linha, meia tela em duas", () => {
  assert.equal(lay(970, 1408).rows, 1);
  assert.equal(lay(1032, 1376).rows, 1);
  assert.equal(lay(699, 938).rows, 2);
  assert.equal(lay(699, 938).stacked, false);
  assert.equal(lay(375, 820).stacked, true, "estreita: sistemas em pé poupam linhas");
});

test("janela baixa: a barra não toma o terminal, e o resto rola", () => {
  for (let h = 120; h <= 1400; h += 10) for (const w of [320, 375, 500, 699, 1032]) {
    const b = lay(w, h);
    assert.ok(b.rows === 1 || b.rows * 40 - 4 <= h * 0.4, `${w}x${h}: ${b.rows} linhas`);
    if (b.stacked) assert.ok(3 * 44 <= h * 0.5, `${w}x${h}: sistemas em pé não cabem`);
  }
  assert.equal(lay(375, 250).scrolls, true);
});
