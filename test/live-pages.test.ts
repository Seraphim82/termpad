/** Páginas vivas (2.6): Mac e Linux abertos ao mesmo tempo no app; o toque só mostra a outra página. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const path = (p: string) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const read = (p: string) => readFileSync(path(p), "utf8");
const web = read("ios/Termpad/TerminalWebView.swift");
const view = read("ios/Termpad/ContentView.swift");

test("Swift: quem fica vivo, quem sai, abertura por trás e página encerrada", { skip: process.platform !== "darwin" }, () => {
  const dir = mkdtempSync(join(tmpdir(), "termpad-paginas-"));
  try {
    const main = join(dir, "main.swift");
    const bin = join(dir, "t");
    writeFileSync(main, String.raw`import Foundation
func expect(_ ok: Bool, _ what: String) { if !ok { fatalError(what) } }
let mac = UUID(), linux = UUID(), win = UUID(), mac2 = UUID()
var p = LivePageSet()
expect(!p.preload(linux), "sem página na tela, nada abre por trás")
expect(p.show(mac) == nil && p.shown == mac, "primeira")
expect(p.preload(linux) && p.ids == [mac, linux] && p.shown == mac, "abre por trás sem trocar")
expect(!p.preload(win), "no máximo duas")
expect(p.show(linux) == nil && p.ids == [linux, mac], "troca não desmonta ninguém")
expect(p.show(mac) == nil && p.ids == [mac, linux], "volta também não")
expect(p.victim(showing: linux) == nil, "página viva não tira ninguém")
expect(p.victim(showing: win) == linux, "sai a escondida")
expect(p.show(win) == linux && p.ids == [win, mac], "terceira entra")
expect(p.show(mac2, sameSystem: { $0 == mac }) == mac && p.ids == [mac2, win], "uma por sistema")
expect(!p.preload(mac, sameSystem: { $0 == mac2 }), "mesmo sistema não abre por trás")
expect(p.keep([win]) == [mac2] && p.shown == nil && p.ids == [win], "servidor apagado fecha")

expect(PageRevival.after(isFront: false, sinceLast: nil) == .whenShown, "escondida espera")
expect(PageRevival.after(isFront: true, sinceLast: nil) == .now, "da tela volta")
expect(PageRevival.after(isFront: true, sinceLast: 3) == .giveUp, "sem laço")
expect(PageRevival.after(isFront: true, sinceLast: 60) == .now, "queda antiga não conta")

var v = ServerVault()
func add(_ name: String, _ platform: String?) -> UUID {
  var s = ServerProfile.parse(name: name, rawLink: "https://" + name + ".example/#t=fixture")!
  s.platform = platform; v.upsert(s); return s.id
}
let a = add("a", "darwin"), b = add("b", "linux"), c = add("c", "darwin"), d = add("d", nil)
expect(v.sameSystem(as: a)(c) && !v.sameSystem(as: a)(b) && !v.sameSystem(as: a)(a), "mesmo sistema")
expect(!v.sameSystem(as: d)(a), "sem sistema conhecido não casa com ninguém")
expect(v.preloadCandidate(online: [a, b, c], shown: a)?.id == b, "o outro sistema")
expect(v.preloadCandidate(online: [a, c], shown: a) == nil, "fora do ar não abre")
expect(v.preloadCandidate(online: [a, b], shown: d) == nil, "sem saber o sistema da tela, não abre")
print("OK")
`);
    execFileSync("/usr/bin/swiftc", [path("ios/Termpad/ConnectionConfig.swift"), main, "-o", bin], { stdio: "pipe" });
    assert.match(execFileSync(bin, { encoding: "utf8" }), /OK/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("página escondida sai da janela (fica 'não visível' para os avisos) e o WebKit não a suspende", () => {
  assert.match(web, /inactiveSchedulingPolicy = \.none/);
  const host = web.slice(web.indexOf("final class PageHostView"), web.indexOf("/// WKWebView em tela cheia real"));
  assert.match(host, /removeFromSuperview\(\)/);
  assert.match(host, /addSubview\(webView\)/);
});

test("só a página da tela troca de sistema, copia, entrega token ou segura a tela ligada", () => {
  for (const [from, to] of [["termpadSystemRequest", "termpadSystem"], ["termpadSystem", "termpadAwake"], ["termpadCopy", "termpadToken"]] as const) {
    const part = web.slice(web.indexOf(`if message.name == "${from}"`), web.indexOf(`if message.name == "${to}"`));
    assert.match(part, /bridge\.isFront/, from);
  }
  const token = web.slice(web.indexOf('if message.name == "termpadToken"'), web.indexOf('guard message.name == "termpadNotify"'));
  assert.match(token, /bridge\.isFront/);
  const awake = web.slice(web.indexOf("func setAwake("), web.indexOf("didStartProvisionalNavigation"));
  assert.match(awake, /awakeOwner === self/, "uma página não desliga o pedido da outra");
});

test("aviso da página escondida continua saindo: o canal de aviso não exige estar na tela", () => {
  const notify = web.slice(web.indexOf('guard message.name == "termpadNotify"'), web.indexOf("decidePolicyFor navigationAction"));
  assert.doesNotMatch(notify, /isFront/);
});

test("página encerrada pelo iPadOS é tratada, e abrir a segunda não apaga download em andamento", () => {
  assert.match(web, /webViewWebContentProcessDidTerminate/);
  assert.match(web, /PageRevival\.after\(/);
  assert.match(web, /private static let cleanupOnce: Void/);
});

test("o toque numa página viva não pergunta nem recarrega; só pergunta quando uma página vai ser fechada", () => {
  const finish = view.slice(view.indexOf("private func finishSystemSwitch("), view.indexOf("private func applySystemReply("));
  const victim = finish.indexOf("pages.victim(");
  assert.ok(victim > 0 && victim < finish.indexOf("prepareSystemSwitch("), "a pergunta depende de alguém sair");
  assert.match(view, /vault\.preloadCandidate\(/);
});
