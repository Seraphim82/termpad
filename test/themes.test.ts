import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
// @ts-ignore: módulo JS do navegador.
import { DEFAULT_FONT_SIZE, MAX_FONT_SIZE, MIN_FONT_SIZE, THEMES, clampFontSize, nextTheme, resolveTheme, themeSwatch } from "../public/themes.js";
// @ts-ignore: módulo JS do navegador.
import { buildPaletteItems, filterPalette } from "../public/palette.js";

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

const NEW = ["nord", "gruvbox", "onedark", "solarized", "rosepine", "monokai", "synthwave", "neon", "boate"];
const ANSI = ["black", "red", "green", "yellow", "blue", "magenta", "cyan", "white"];
const bright = (n: string) => `bright${n[0]!.toUpperCase()}${n.slice(1)}`;
const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
function luminance(hex: string): number {
  const [r, g, b] = rgb(hex).map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

test("os 9 temas novos existem, depois dos 4 antigos, com as 16 cores em hexadecimal", () => {
  assert.deepEqual(THEMES.map((t: any) => t.id), ["oled", "tokyo", "catppuccin", "dracula", ...NEW]);
  for (const id of NEW) {
    const t = resolveTheme(id);
    for (const c of [t.chromeBg, t.chromeBorder, t.xterm.background, t.xterm.foreground, t.xterm.cursor, ...ANSI.flatMap((n) => [t.xterm[n], t.xterm[bright(n)]])]) {
      assert.match(c, /^#[0-9a-f]{6}$/, id);
    }
    assert.match(t.xterm.selectionBackground, /^rgba\(\d+, \d+, \d+, 0\.\d+\)$/, id);
  }
});

test("temas novos legíveis: texto 4,5:1, cores 3:1 e cinza apagado 2,9:1 sobre o fundo", () => {
  for (const id of NEW) {
    const x = resolveTheme(id).xterm;
    assert.ok(contrast(x.foreground, x.background) >= 4.5, `${id} texto ${contrast(x.foreground, x.background).toFixed(2)}`);
    for (const n of ANSI.slice(1)) {
      for (const k of [n, bright(n)]) assert.ok(contrast(x[k], x.background) >= 3, `${id} ${k} ${contrast(x[k], x.background).toFixed(2)}`);
    }
    assert.ok(contrast(x.brightBlack, x.background) >= 2.9, `${id} brightBlack ${contrast(x.brightBlack, x.background).toFixed(2)}`);
  }
});

test("erro e sucesso não se confundem: vermelho e verde bem diferentes", () => {
  for (const id of NEW) {
    const x = resolveTheme(id).xterm;
    for (const [red, green] of [[x.red, x.green], [x.brightRed, x.brightGreen]]) {
      const [r, g] = [rgb(red), rgb(green)];
      assert.ok(r[0]! > r[1]! + 60, `${id} vermelho`);
      assert.ok(g[1]! > g[0]!, `${id} verde`);
      assert.ok(Math.hypot(...r.map((v, i) => v - g[i]!)) >= 120, id);
    }
  }
});

test("lista de temas: ◐ abre, toque aplica sem fechar, paleta tem um item por tema", () => {
  const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
  const app = read("public/app.js");
  const section = app.slice(app.indexOf("// === Lista de temas (item 19) ==="), app.indexOf("// === fim da lista de temas ==="));
  assert.ok(section.length > 500 && !section.includes("innerHTML") && !/\bsend\(/.test(section));
  assert.match(read("public/index.html"), /<section id="themes" hidden tabindex="-1" role="dialog"/);
  assert.match(app, /onPress\(themeBtn, \(\) => \(themesEl\.hidden \? openThemes\(\) : closeThemes\(\)\)\);/);
  assert.match(app, /id\.startsWith\("theme:"\)/);
  for (const t of THEMES) assert.equal(themeSwatch(t).length, 6);
  const items = buildPaletteItems({ tabs: [], snippets: [], workspaces: [], themes: THEMES.map((t: any) => ({ id: t.id, label: t.label, active: t.id === "neon" })) });
  const mine = items.filter((i: any) => i.id.startsWith("theme:"));
  assert.equal(mine.length, THEMES.length);
  assert.equal(mine.find((i: any) => i.id === "theme:neon").hint, "em uso");
  assert.equal(filterPalette(items, "synth")[0].id, "theme:synthwave");
});

test("brilho de letreiro só no Neon Boate, ligado e desligado pela troca de tema", () => {
  assert.deepEqual(THEMES.filter((t: any) => t.glow).map((t: any) => t.id), ["boate"]);
  const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
  assert.match(read("public/app.js"), /classList\.toggle\("neon-glow", theme\.glow === true\)/);
  const glowRules = read("public/style.css").split("}").filter((r) => r.includes("text-shadow") && r.includes(".xterm-rows"));
  assert.equal(glowRules.length, 1);
  assert.ok(!/(^|\n)\.xterm-rows/.test(glowRules[0]!), "brilho sem a classe do tema");
});

test("Neon Boate nítido: o halo é translúcido, nunca na cor cheia da letra (texto embaçado no iPad)", () => {
  const css = readFileSync(new URL("../public/style.css", import.meta.url), "utf8");
  const shadow = /\.theme-name\.glow \{ text-shadow: ([^;]+);/.exec(css)?.[1] ?? "";
  const layers = shadow.split(/,\s*(?=0 0 )/);
  assert.equal(layers.length, 2);
  for (const l of layers) {
    const m = /^0 0 (\d+)px color-mix\(in srgb, currentColor (\d+)%, transparent\)$/.exec(l);
    assert.ok(m, `halo na cor cheia: ${l}`);
    assert.ok(Number(m![2]) <= 40);
    if (Number(m![1]) < 10) assert.ok(Number(m![2]) <= 25, "perto da letra, quase transparente");
  }
});
