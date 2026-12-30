/** Controles de janela do iPadOS (•••): o app informa o espaço e a barra de abas começa depois dele. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

test("a barra de abas usa o espaço informado e, sem o app, continua na borda", () => {
  const tabs = /^#tabs \{([\s\S]*?)^\}/m.exec(read("public/style.css"))![1]!;
  assert.match(tabs, /padding-left: var\(--window-controls, 0px\);/);
});

test("o app mede pelo iPadOS, só na versão que tem a medida, e manda apenas um número", () => {
  const swift = read("ios/Termpad/TerminalWebView.swift");
  assert.match(swift, /guard #available\(iOS 26\.0, \*\)[\s\S]{0,120}edgeInsets\(for: \.safeArea\(cornerAdaptation: \.horizontal\)\)/);
  assert.match(swift, /'--window-controls', '\\\(Int\(windowControls\.rounded\(\.up\)\)\)px'/);
  // Página recarregada perde o valor: ele vai de novo junto com o estado dos sistemas.
  assert.match(swift, /termpadSystems\?\.update\(\\\(json\)\)", completionHandler: nil\)\s*publishWindowControls\(\)/);
});
