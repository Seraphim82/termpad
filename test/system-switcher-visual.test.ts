/** Botões de sistema: pedidos do usuário depois de ver no iPad (2026-12-28): barriga branca e lugar dos botões. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const css = readFileSync(new URL("../public/style.css", import.meta.url), "utf8");
const html = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");

/** Largura que o botão de teclado do iPadOS cobre no canto inferior direito, medida na foto do iPad. */
const IPADOS_KEYBOARD_PX = 84;

test("barriga do pinguim fica atrás do contorno e só é branca com o Linux ligado", () => {
  const linux = html.slice(html.indexOf('data-system="linux"'), html.indexOf('data-system="windows"'));
  assert.match(linux, /<path class="linux-belly" fill="none" d="M[^"]+"\/>\s*<path fill="currentColor"/);
  assert.equal(html.split("linux-belly").length - 1, 1, "só o pinguim tem barriga");
  const rules = css.match(/[^\n{}]*\.linux-belly \{[^}]*\}/g) ?? [];
  assert.deepEqual(rules.map((r) => r.trim()), ['#keys #systems [data-system="linux"].online .linux-belly { fill: #fff; }']);
});

test("os botões nunca ficam embaixo do botão de teclado do iPadOS", () => {
  const reserves = [...css.matchAll(/#keys\.has-systems \{ padding-right: calc\((\d+)px \+ env\(safe-area-inset-right\)\); \}/g)].map((m) => Number(m[1]));
  assert.equal(reserves.length, 2, "uma reserva geral e uma para a tela deitada");
  for (const px of reserves) assert.ok(px > IPADOS_KEYBOARD_PX, `${px}px não livra o botão do iPadOS`);
  assert.ok(reserves[1]! > reserves[0]!, "deitado, mais longe do canto");
  assert.match(css, /@media \(min-width: 1200px\) \{ #keys\.has-systems/);
});

test("no iPad Pro de 11 polegadas em pé (970 px, Mais Espaço), as 18 teclas cabem inteiras ao lado dos sistemas", () => {
  const rule = css.match(/@media \(min-width: (\d+)px\) and \(max-width: (\d+)px\) \{\s*#keys\.has-systems #key-scroll \{ gap: (\d+)px; \}\s*#keys\.has-systems #key-scroll button \{ flex: 1 1 0; min-width: (\d+)px;/);
  assert.ok(rule, "regra da tela em pé");
  const [from, to, gap, min] = rule.slice(1).map(Number) as [number, number, number, number];
  assert.ok(from <= 970 && 1032 <= to, "vale na largura do iPad em pé");
  const bar = html.slice(html.indexOf('id="key-scroll"'), html.indexOf('id="systems"'));
  const keys = bar.split("<button ").length - 1;
  // margem esquerda + reserva do canto + três botões de sistema com dois vãos + vão entre os grupos
  const taken = 6 + 92 + (3 * 44 + 2 * 6) + 6;
  assert.ok(keys * min + (keys - 1) * gap <= from - taken, `${keys} teclas não cabem em ${from}px`);
});
