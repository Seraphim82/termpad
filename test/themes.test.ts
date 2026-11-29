import { test } from "node:test";
import assert from "node:assert/strict";
// @ts-ignore: módulo JS do navegador.
import { DEFAULT_FONT_SIZE, MAX_FONT_SIZE, MIN_FONT_SIZE, THEMES, clampFontSize, nextTheme, resolveTheme } from "../public/themes.js";

test("THEMES tem IDs únicos, cores válidas e fallback para OLED", () => {
  const ids = THEMES.map((t: { id: string }) => t.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(resolveTheme("nao-existe").id, "oled");
  assert.equal(resolveTheme(null).id, "oled");
  assert.equal(resolveTheme("tokyo").id, "tokyo");
});

test("nextTheme percorre todos os temas em ciclo fechado", () => {
  let cur = THEMES[0].id;
  const visited = [cur];
  for (let i = 0; i < THEMES.length; i++) {
    cur = nextTheme(cur).id;
    visited.push(cur);
  }
  assert.equal(visited.at(-1), THEMES[0].id);
  assert.equal(new Set(visited).size, THEMES.length);
});

test("clampFontSize respeita limites e trata lixo/NaN com padrão seguro", () => {
  assert.equal(clampFontSize(16), 16);
  assert.equal(clampFontSize("18"), 18);
  assert.equal(clampFontSize(2), MIN_FONT_SIZE);
  assert.equal(clampFontSize(999), MAX_FONT_SIZE);
  assert.equal(clampFontSize(15.6), 16);
  assert.equal(clampFontSize("abc"), DEFAULT_FONT_SIZE);
  assert.equal(clampFontSize(null), DEFAULT_FONT_SIZE);
  assert.equal(clampFontSize(undefined), DEFAULT_FONT_SIZE);
});
