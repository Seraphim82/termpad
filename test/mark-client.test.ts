/** "Marcar na tela" (3.1), lado da página e do app: mensagens, imagem e as travas do site em teste. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
// @ts-expect-error módulo JS puro do navegador, sem tipos
import { MARK_MAX_BYTES, markDone, markError, markImage } from "../public/mark.js";
import { ROUTES } from "../src/static.ts";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const app = read("public/app.js");
const preview = read("ios/Termpad/PreviewView.swift");
const webView = read("ios/Termpad/TerminalWebView.swift");

test("cada recusa do servidor tem uma frase que diz o que fazer; código estranho não quebra", () => {
  for (const code of ["no_session", "no_agent", "question_open", "busy", "no_image"]) assert.ok(markError(409, code).length > 20, code);
  assert.match(markError(409, "no_agent"), /nada foi enviado/);
  assert.match(markError(0), /A marcação continua aqui/);
  assert.match(markError(404), /versão antiga/);
  assert.match(markError(500, "toString"), /erro 500/);
  assert.match(markDone(false, "fix"), /não apertei Enter/);
  assert.match(markDone(true, "review"), /opinião/);
});

test("só aceita JPEG, até o limite", () => {
  assert.deepEqual([...markImage(Buffer.from([0xff, 0xd8, 1]).toString("base64"))!], [0xff, 0xd8, 1]);
  for (const bad of [null, "", "%%%", Buffer.from("texto").toString("base64"), "A".repeat(MARK_MAX_BYTES * 2)]) assert.equal(markImage(bad), null);
});

test("mark.js está na lista fechada; sem o canal do app, Abrir continua sendo um link", () => {
  assert.match(ROUTES["/mark.js"]!.type, /javascript/);
  const open = app.slice(app.indexOf("function openPreview("), app.indexOf("async function sendMark("));
  assert.match(open, /if \(!channel \|\| !activeTab\?\.sessionId\) return false;/);
  assert.match(app, /if \(openPreview\(url\)\) ev\.preventDefault\(\);/);
});

test("o site em teste não recebe ponte nem dados do TermPad, e o canal é removido com a página", () => {
  assert.doesNotMatch(preview, /userContentController|addUserScript|token/i);
  assert.match(preview, /WKWebsiteDataStore\(forIdentifier:/);
  assert.match(webView, /removeScriptMessageHandler\(forName: "termpadPreview"\)/);
  const handler = webView.slice(webView.indexOf('if message.name == "termpadPreview"'), webView.indexOf('if message.name == "termpadCopy"'));
  assert.match(handler, /isMainFrame: message\.frameInfo\.isMainFrame/);
  assert.match(handler, /baseURL: loaded\.baseURL/);
});
