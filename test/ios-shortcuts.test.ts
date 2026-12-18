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

test("pop-up de vencimento tem 'Reinstalar agora' e o menu Ajuda tem o mesmo atalho de reinstalação", () => {
  const content = readFileSync(join(ROOT, "ios", "Termpad", "ContentView.swift"), "utf8");
  assert.match(content, /"O app vence em breve"/);
  assert.match(content, /Button\("Reinstalar agora"\)[\s\S]{0,120}requestRedeploy\(\)/);
  assert.match(content, /ConnectionConfig\.redeployURL\(/);
  assert.match(content, /httpMethod = "POST"/);
  assert.match(content, /scheduleExpiryReminder\(/);
  const help = appSwift.slice(appSwift.indexOf("CommandGroup(after: .help)"));
  assert.match(help, /Reinstalar app agora[^"]*"\) \{ bridge\.onRedeploy\?\(\) \}/);
});

test("aviso de falha do redeploy é lembrado entre aberturas do app (@AppStorage, não @State)", () => {
  const content = readFileSync(join(ROOT, "ios", "Termpad", "ContentView.swift"), "utf8");
  assert.match(content, /@AppStorage\("termpad\.lastWarnedRedeployFailure"\) private var warnedRedeployFailureKey/);
  assert.doesNotMatch(content, /@State private var warnedRedeployFailureKey/);
  assert.match(content, /ConnectionConfig\.redeployFailureKey\(/);
});

test("troca só de token recarrega com URL nova (forcedReloadURL), sem a página em branco intermediária", () => {
  const web = readFileSync(join(ROOT, "ios", "Termpad", "TerminalWebView.swift"), "utf8");
  assert.match(web, /ConnectionConfig\.forcedReloadURL\(/);
  assert.doesNotMatch(web, /loadHTMLString\("", baseURL: nil\)/);
});

test("Cmd+Shift+P abre a paleta no app nativo (item 8): menu, UIKeyCommand e ponte JS", () => {
  assert.equal(menuShortcuts(appSwift).filter((s) => s === "[.command,.shift]+p").length, 1);
  assert.match(appSwift, /Button\("Paleta de comandos"\) \{ bridge\.palette\(\) \}/);
  const web = readFileSync(join(ROOT, "ios", "Termpad", "TerminalWebView.swift"), "utf8");
  assert.match(web, /func palette\(\) \{ eval\("window\.termpadBridge\?\.palette\(\)"\) \}/);
  assert.match(web, /makeCommand\("Paleta de comandos", input: "p", modifiers: \[\.command, \.shift\], action: #selector\(handlePalette\)\)/);
  assert.match(web, /#selector\(handlePalette\),/);
  const app = readFileSync(join(ROOT, "public", "app.js"), "utf8");
  assert.match(app, /palette: \(\) => openPalette\(\),/);
});

test("item 11: WebView com rolagem ligada (o trackpad chega à página), janela presa em zero e sem barra", () => {
  const web = readFileSync(join(ROOT, "ios", "Termpad", "TerminalWebView.swift"), "utf8");
  assert.match(web, /webView\.scrollView\.isScrollEnabled = true/);
  assert.doesNotMatch(web, /isScrollEnabled = false/);
  assert.match(web, /webView\.scrollView\.bounces = false/);
  assert.match(web, /showsVerticalScrollIndicator = false/);
  assert.match(web, /webView\.scrollView\.delegate = context\.coordinator/);
  assert.match(web, /UIScrollViewDelegate \{/);
  assert.match(web, /func scrollViewDidScroll\(_ scrollView: UIScrollView\) \{\s*if scrollView\.contentOffset != \.zero \{ scrollView\.contentOffset = \.zero \}/);
});
