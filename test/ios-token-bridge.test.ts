/** Item 8b: token aceito pela página vai para o Keychain do app (com origem conferida e checagem no Mac). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const app = read("public/app.js");
const webView = read("ios/Termpad/TerminalWebView.swift");
const content = read("ios/Termpad/ContentView.swift");

test("a página avisa o app em todo caminho que aceita token novo (tela de acesso, código #p=, token de 22)", () => {
  assert.match(app, /function tellAppToken\(t\) \{\s*try \{ g\.webkit\?\.messageHandlers\?\.termpadToken\?\.postMessage\(\{ token: t \}\); \} catch \{\}\s*\}/);
  assert.equal(app.match(/tellAppToken\(token\);/g)?.length, 3);
  const redeem = app.slice(app.indexOf("async function redeemPairCode("), app.indexOf("const PAIR_EXPIRED_MSG"));
  assert.match(redeem, /store\.set\(STORE\.token, token\);\s*tellAppToken\(token\);\s*return "ok";/);
  assert.doesNotMatch(app, /console\.\w+\([^)]*token/i, "token nunca vai para o console");
});

test("o app registra e remove o canal termpadToken e só aceita frame principal da mesma origem", () => {
  assert.match(webView, /userContentController\.add\(context\.coordinator, name: "termpadToken"\)/);
  assert.match(webView, /removeScriptMessageHandler\(forName: "termpadToken"\)/);
  const handler = webView.slice(webView.indexOf('if message.name == "termpadToken"'), webView.indexOf('guard message.name == "termpadNotify"'));
  assert.match(handler, /isMainFrame: message\.frameInfo\.isMainFrame/);
  assert.match(handler, /originHost: origin\.host/);
  assert.match(handler, /baseURL: loaded\.baseURL/);
  assert.doesNotMatch(handler, /print\(|NSLog|os_log|Logger/, "token nunca em log");
});

test("o app confere o token no Mac antes de gravar, e a troca não recarrega a página", () => {
  const adopt = content.slice(content.indexOf("private func adoptPageToken("), content.indexOf("/// Verifica se a última reinstalação"));
  const check = adopt.indexOf("ConnectionConfig.tokenStatus(httpStatus: http.statusCode) == .valid");
  assert.ok(check !== -1 && check < adopt.indexOf("vault.upsert(updated, activate: true)"), "confere antes de gravar");
  assert.match(adopt, /request\.setValue\("Bearer \\\(token\)", forHTTPHeaderField: "Authorization"\)/);
  assert.match(adopt, /vault\.activeProfile\?\.id == profile\.id/, "servidor trocado no meio: não grava");
  assert.match(adopt, /bridge\.adoptedURL = updated\.launchURL[\s\S]*persistVault\(\)/);
  assert.doesNotMatch(adopt, /print\(/);
  assert.match(content, /bridge\.onPageToken = \{ token in Task \{ await adoptPageToken\(token\) \} \}/);
  assert.match(webView, /if let adopted = bridge\.adoptedURL, adopted == url \{[\s\S]{0,200}context\.coordinator\.lastLoadedURL = url[\s\S]{0,80}return/);
});

test("⌘R recarrega de verdade: endereço novo, nunca só a troca de âncora", () => {
  const reload = webView.slice(webView.indexOf("    func reload() {"), webView.indexOf("    private func eval("));
  assert.match(reload, /URLRequest\(url: ConnectionConfig\.forcedReloadURL\(url, nonce: UUID\(\)\.uuidString\)/);
});
