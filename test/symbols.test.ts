/** Símbolos que o iPadOS desenha como emoji (item 17): entram na tela como texto e saem limpos na cópia. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
// @ts-ignore: módulo JS do navegador.
import { plainSymbols, symbolsAsText } from "../public/symbols.js";
// @ts-ignore: módulo JS do navegador.
import { textBetween } from "../public/blocks.js";
// @ts-ignore: módulo JS do navegador.
import { findFileRefs } from "../public/files.js";
// @ts-ignore: módulo JS do navegador.
import { createTerminalClipboard } from "../public/keys.js";

test("⏺ e ⏸ do Claude Code ganham o sinal de texto; o resto da linha não muda", () => {
  assert.equal(symbolsAsText("⏺ Update(nota.txt)"), "⏺\ufe0e Update(nota.txt)");
  assert.equal(symbolsAsText("\x1b[31m⏸\x1b[0m manual"), "\x1b[31m⏸\ufe0e\x1b[0m manual");
  for (const s of ["texto comum 123 #*", "ação ©®™", "│ ─ ● ✓ ❯", "日本語", ""]) assert.equal(symbolsAsText(s), s, s);
});

test("emoji de verdade e forma já escolhida por quem escreveu ficam como vieram", () => {
  for (const s of ["🚀 ✅ ⏳ ⭐", "❤\ufe0f", "✔\ufe0e"]) assert.equal(symbolsAsText(s), s);
});

test("ida e volta: o texto copiado é igual ao original", () => {
  for (const s of ["⏺ a ⏸ b ✔ c ▶", "☑ ✳ ⚠ ❤\ufe0f 🚀", "sem símbolo"]) assert.equal(plainSymbols(symbolsAsText(s)), s);
  const row = (t: string) => ({ isWrapped: false, translateToString: () => symbolsAsText(t) });
  assert.equal(textBetween({ getLine: (y: number) => [row("⏺ um"), row("dois")][y] }, 0, 2), "⏺ um\ndois");
});

test("copiar a seleção passa pela limpeza", async () => {
  const got: string[] = [];
  const el = {};
  const clip = createTerminalClipboard({
    getTerm: () => ({ hasSelection: () => true, getSelection: () => "⏺\ufe0e ok", paste() {}, element: { contains: (n: unknown) => n === el } }),
    writeText: async (t: string) => void got.push(t),
    clean: plainSymbols,
  });
  clip.pointerDown({ button: 0, target: el });
  await clip.mouseUp({ button: 0 });
  assert.deepEqual(got, ["⏺ ok"]);
});

test("app.js: só a saída desenhada passa por symbolsAsText, e toda leitura da tela é limpa", () => {
  const app = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
  assert.match(app, /tab\.term\.write\(symbolsAsText\(msg\.d\)\);/);
  assert.match(app, /clean: plainSymbols/);
  assert.match(app, /plainSymbols\(term\.buffer\.active\.getLine\(c\.row\)/, "palavra sob o dedo");
  assert.match(app, /function copyTouchSelection\((\w+)\) \{\s*\1 = plainSymbols\(\1\);/, "cópia com o dedo");
});

test("link arquivo:linha depois de um símbolo aponta para a coluna certa", () => {
  const plain = "⏺ erro em src/app.ts:12";
  assert.deepEqual(findFileRefs(symbolsAsText(plain)), findFileRefs(plain));
  assert.equal(findFileRefs(plain).length, 1);
});
