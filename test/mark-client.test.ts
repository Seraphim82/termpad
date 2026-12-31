/** "Marcar na tela" (3.1), lado da página e do app: mensagens, imagem e as travas do site em teste. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
// @ts-expect-error módulo JS puro do navegador, sem tipos
import { createMarkSender, MARK_MAX_BYTES, markDone, markError, markImage } from "../public/mark.js";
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

test("desfazer tira só o último traço, e outro site não joga fora uma marcação não enviada", () => {
  assert.match(preview, /canvas\.drawing\.strokes\.removeLast\(\)/);
  assert.doesNotMatch(preview, /undoManager/);
  const change = preview.slice(preview.indexOf(".onChange(of: request)"), preview.indexOf(".onChange(of: bridge.previewShown)"));
  assert.match(change, /if hasWork \{ message = [^\n]+\}\s*else \{ reset\(\) \}/);
});

test("recusa guarda a marcação, e tentar de novo não sobe a mesma imagem outra vez", async () => {
  const calls: string[] = [];
  const answers = [[201, { filename: "marcacao.jpg" }], [409, { error: "no_agent" }], [200, { started: true }], [201, { filename: "marcacao-2.jpg" }], [404, { error: "no_image" }], [201, { filename: "marcacao-3.jpg" }], [200, { started: false }]] as const;
  const bodies: string[] = [];
  const send = createMarkSender(async (path: string, init: RequestInit) => {
    const [status, body] = answers[calls.push(path) - 1]!;
    if (path === "/api/mark") bodies.push(JSON.parse(String(init.body)).image);
    return new Response(JSON.stringify(body), { status });
  });
  const image = Buffer.from([0xff, 0xd8, 9]).toString("base64");
  const info = { session: "s", note: "n", mode: "fix" };
  assert.equal((await send(image, info)).ok, false);
  assert.deepEqual(await send(image, info), { ok: true, message: markDone(true, "fix") });
  assert.deepEqual(calls, ["/api/upload", "/api/mark", "/api/mark"]);
  assert.equal((await send(image, info)).ok, false);
  assert.deepEqual(await send(image, info), { ok: true, message: markDone(false, "fix") });
  assert.deepEqual(bodies, ["marcacao.jpg", "marcacao.jpg", "marcacao-2.jpg", "marcacao-3.jpg"]);
  const offline = createMarkSender(async () => { throw new Error("rede"); });
  assert.deepEqual(await offline(image, info), { ok: false, message: markError(0) });
});

test("marcação não enviada segura o fechamento da página por outro sistema", () => {
  const content = read("ios/Termpad/ContentView.swift");
  const switchPage = content.slice(content.indexOf("private func switchPage("), content.indexOf("private func openLinked()"));
  assert.match(switchPage, /if let victim, victim\.markPending, !confirmed \{\s*switchSource = source\s*ask\(\)\s*return/);
  assert.ok(switchPage.indexOf("victim.markPending") < switchPage.indexOf("!victim.needsRevival"), "vale mesmo com a página do terminal encerrada");
  assert.match(preview, /\.onChange\(of: hasWork\) \{ _, pending in bridge\.markPending = pending \}/);
  assert.match(preview, /"page": \(model\.frozenURL/);
});

test("abrir um site por outra aba não troca o destino de uma marcação já feita", () => {
  assert.match(preview, /let info = \["session": current\.session/);
  assert.match(preview, /private var current: PreviewRequest \{ opened \?\? request \}/);
});

test("dois toques em Marcar tiram uma foto só", () => {
  assert.match(preview, /guard !freezing, frozen == nil else \{ return \}\s*freezing = true/);
});

test("depois de enviar, voltar ao site pelo terminal mostra a página atualizada", () => {
  assert.match(preview, /if result\.ok \{ stale = true \}/);
  const shown = preview.slice(preview.indexOf(".onChange(of: bridge.previewShown)"), preview.indexOf(".confirmationDialog("));
  assert.match(shown, /else if stale, !hasWork \{\s*stale = false[^}]+if same \{ model\.reload\(\) \}/);
});

test("o rascunho fica no iPad até enviar ou descartar, e volta com o mesmo código", () => {
  assert.match(preview, /if !Task\.isCancelled \{ saveDraft\(\) \}/);
  assert.match(preview, /if now != \.active \{ saveDraft\(\) \}/);
  assert.match(preview, /"id": model\.markID/);
  const opening = preview.slice(preview.indexOf("private func openRequested()"), preview.indexOf("private func send("));
  assert.match(opening, /guard model\.frozen == nil, let saved = MarkDraft\.load\(/);
  assert.match(preview, /completeFileProtectionUntilFirstUserAuthentication/);
});

test("o mesmo desenho reenviado leva o mesmo código, com ou sem o do app", async () => {
  const ids: string[] = [];
  const send = createMarkSender(async (path: string, init: RequestInit) => {
    if (path === "/api/upload") return new Response(JSON.stringify({ filename: "m.jpg" }), { status: 201 });
    ids.push(JSON.parse(String(init.body)).id);
    return new Response(JSON.stringify({ error: "not_shown" }), { status: 409 });
  });
  const image = Buffer.from([0xff, 0xd8, 7]).toString("base64");
  await send(image, { mode: "fix" });
  await send(image, { mode: "fix" });
  await send(Buffer.from([0xff, 0xd8, 8]).toString("base64"), { mode: "fix", id: "ab12cd34" });
  assert.match(ids[0]!, /^[0-9a-f]{8}$/);
  assert.deepEqual([ids[1], ids[2]], [ids[0], "ab12cd34"]);
});

test("a mesma foto em outra marcação não reaproveita o envio recusado da anterior, e cada envio tem nome próprio", async () => {
  const names: string[] = [];
  const ids: string[] = [];
  const send = createMarkSender(async (path: string, init: RequestInit) => {
    if (path === "/api/upload") {
      names.push(new Headers(init.headers).get("X-Filename")!);
      return new Response(JSON.stringify({ filename: names.at(-1) }), { status: 201 });
    }
    ids.push(JSON.parse(String(init.body)).id);
    return new Response(JSON.stringify({ error: "not_shown" }), { status: 409 });
  });
  const image = Buffer.from([0xff, 0xd8, 7]).toString("base64");
  for (const id of ["aaaaaaaa", "aaaaaaaa", "bbbbbbbb"]) await send(image, { mode: "fix", id });
  assert.deepEqual(ids, ["aaaaaaaa", "aaaaaaaa", "bbbbbbbb"]);
  assert.equal(new Set(names).size, 2);
  for (const n of names) assert.match(n, /^marcacao-envio-[0-9a-f]{16}\.jpg$/);
});
