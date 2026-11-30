/**
 * Guarda contra atalhos repetidos no menu do app iOS: dois itens com a mesma tecla geram
 * _UIMenuBuilderError ("Ensure all keyboard shortcuts are unique") e comportamento indefinido.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const appSwift = readFileSync(join(ROOT, "ios", "Termpad", "TermpadApp.swift"), "utf8");

function menuShortcuts(src: string): string[] {
  const re = /\.keyboardShortcut\("((?:\\\\|[^"])+)",\s*modifiers:\s*(\.[a-z]+|\[[^\]]*\])\)/g;
  return [...src.matchAll(re)].map((m) => `${m[2]!.replace(/\s/g, "")}+${m[1]}`);
}

test("menu do app iOS não repete atalhos de teclado", () => {
  const all = menuShortcuts(appSwift);
  assert.ok(all.length >= 10, "deveria encontrar os atalhos do menu");
  const dupes = all.filter((s, i) => all.indexOf(s) !== i);
  assert.deepEqual(dupes, []);
});

test("⌘, substitui o 'Ajustes do App' do sistema em vez de competir com ele", () => {
  const idx = appSwift.indexOf("CommandGroup(replacing: .appSettings)");
  assert.ok(idx >= 0, "precisa de CommandGroup(replacing: .appSettings)");
  const block = appSwift.slice(idx, appSwift.indexOf("}", appSwift.indexOf("keyboardShortcut", idx)));
  assert.match(block, /keyboardShortcut\(",", modifiers: \.command\)/);
  assert.equal(menuShortcuts(appSwift).filter((s) => s === ".command+,").length, 1);
});

test("menu Ajuda mostra a versão do app e do Mac", () => {
  const idx = appSwift.indexOf("CommandGroup(after: .help)");
  assert.ok(idx >= 0, "precisa de CommandGroup(after: .help)");
  const block = appSwift.slice(idx, idx + 600);
  assert.match(block, /ConnectionConfig\.versionLabel\(/);
  assert.match(block, /bridge\.serverVersion/);
  assert.match(block, /CFBundleShortVersionString/);
});
