/** Barra de teclas com o dedo: arrastar rola sem apertar, e nenhuma tecla aparece cortada (visto no iPad, 2026-12-28). */
import { test } from "node:test";
import assert from "node:assert/strict";
// @ts-ignore: módulo JS do navegador, testado direto no Node.
import { barKeyWidth, onBarPress } from "../public/keys.js";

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

test("a área visível mostra um número inteiro de teclas, nunca menores que 44", () => {
  for (const area of [127, 300, 451, 572, 700]) {
    const w = barKeyWidth(area, 18);
    const shown = (area + 6) / (w + 6);
    assert.ok(Math.abs(shown - Math.round(shown)) < 0.02, `${area}px mostra ${shown} teclas`);
    assert.ok(w >= 44, `${w}px`);
  }
  assert.equal(barKeyWidth(0, 18), 48, "barra ainda sem medida");
});
