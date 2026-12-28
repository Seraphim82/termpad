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
