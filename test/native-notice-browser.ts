/** Prova opcional: node test/native-notice-browser.ts (Chrome instalado, perfil temporário). */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { WebSocket, WebSocketServer } from "ws";
import { resolveRoute, applyVersion } from "../src/static.ts";

const profile = mkdtempSync(join(tmpdir(), "termpad-notice-chrome-"));
const artifacts = new URL("../artifacts/avisos-primeira-conexao/", import.meta.url);
let configStatus = 200;
let ntfy = { enabled: false, topic: null as string | null, server: "https://ntfy.sh" };
let mutations = 0;
let redemptions = 0;
const input: string[] = [];
const server = createServer((req, res) => {
  const route = new URL(req.url ?? "/", "http://localhost").pathname;
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "GET") mutations++;
  if (route === "/api/pair") {
    res.setHeader("Content-Type", "application/json");
    redemptions++;
    res.end(JSON.stringify({ token: "fixture" })); return;
  }
  if (route === "/api/pair/new") {
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ code: "a".repeat(22), expiresInSec: 180 })); return;
  }
  if (route === "/api/push/config") {
    res.writeHead(configStatus, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ntfy, hooksInstalled: true })); return;
  }
  if (route === "/api/sessions") {
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ sessions: [1, 2, 3].map((n) => ({ id: `fixture-${n}`, name: `terminal ${n}` })), max: 8 })); return;
  }
  if (route.startsWith("/api/")) {
    res.setHeader("Content-Type", "application/json"); res.end("[]"); return;
  }
  const file = resolveRoute(req.url);
  if (!file) { res.writeHead(404).end(); return; }
  res.setHeader("Content-Type", file.type);
  const data = readFileSync(file.path);
  res.end(file.template ? applyVersion(data.toString(), "notice-test") : data);
});
const wss = new WebSocketServer({ server });
wss.on("connection", (ws, req) => {
  const id = new URL(req.url!, "http://localhost").searchParams.get("session") ?? "fixture-1";
  ws.send(JSON.stringify({ t: "s", id, name: "Terminal de teste", r: "resume" }));
  ws.send(JSON.stringify({ t: "o", d: "$ ", n: 2 }));
  ws.on("message", (data) => { const msg = JSON.parse(data.toString()); if (msg.t === "i") input.push(msg.d); });
});
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
const address = server.address();
assert.ok(address && typeof address !== "string");
const base = `http://127.0.0.1:${address.port}`;
const chrome = spawn("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", [
  "--headless=new", "--no-first-run", "--no-default-browser-check", "--disable-background-networking",
  "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank",
], { stdio: "ignore" });

let cdp: WebSocket | undefined;
let sequence = 0;
const pending = new Map<number, { resolve: (value: any) => void; reject: (err: Error) => void }>();
function call(method: string, params: object = {}, sessionId?: string): Promise<any> {
  const id = ++sequence;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    cdp!.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
  });
}
try {
  let portInfo = "";
  for (let attempt = 0; attempt < 100; attempt++) {
    try { portInfo = readFileSync(join(profile, "DevToolsActivePort"), "utf8"); break; } catch { await pause(100); }
  }
  assert.ok(portInfo, "Chrome iniciou com perfil isolado");
  const [port, path] = portInfo.trim().split("\n");
  cdp = new WebSocket(`ws://127.0.0.1:${port}${path}`);
  await new Promise<void>((resolve) => cdp!.once("open", resolve));
  cdp.on("message", (data) => {
    const message = JSON.parse(data.toString());
    if (!message.id) return;
    const task = pending.get(message.id); pending.delete(message.id);
    if (message.error) task?.reject(new Error(message.error.message)); else task?.resolve(message.result);
  });
  const { targetId } = await call("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await call("Target.attachToTarget", { targetId, flatten: true });
  const send = (method: string, params: object = {}) => call(method, params, sessionId);
  const evaluate = async (expression: string) => {
    const result = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    assert.equal(result.exceptionDetails, undefined, JSON.stringify(result.exceptionDetails));
    return result.result.value;
  };
  const until = async (expression: string) => {
    for (let attempt = 0; attempt < 80; attempt++) { if (await evaluate(expression)) return; await pause(100); }
    assert.fail(`Não ocorreu: ${expression}`);
  };
  await send("Page.enable");
  await send("Page.addScriptToEvaluateOnNewDocument", { source: `
    if (!location.search.includes('safari-test')) {
      window.webkit = { messageHandlers: { termpadNotify: { postMessage() {} } } };
    }
    localStorage.setItem('termpad.token', 'fixture');
    localStorage.setItem('termpad.snippets.resume', '1');
  ` });
  await send("Emulation.setDeviceMetricsOverride", { width: 1180, height: 820, deviceScaleFactor: 1, mobile: true });
  await send("Page.navigate", { url: base });
  await until("document.querySelector('#push-panel')?.hidden === false");
  assert.match(await evaluate("document.querySelector('#push-panel-text').textContent"), /Como receber avisos/);
  assert.equal(await evaluate("document.querySelectorAll('.tab').length >= 3"), true);
  assert.equal(await evaluate("document.querySelector('#push-panel').scrollHeight <= innerHeight"), true, "painel cabe deitado");
  mkdirSync(artifacts, { recursive: true });
  const landscape = await send("Page.captureScreenshot", { format: "png" });
  writeFileSync(new URL("ipad-paisagem.png", artifacts), Buffer.from(landscape.data, "base64"));
  await send("Emulation.setDeviceMetricsOverride", { width: 820, height: 1180, deviceScaleFactor: 1, mobile: true });
  await pause(200);
  assert.equal(await evaluate("document.querySelector('#push-panel').scrollHeight <= innerHeight"), true, "painel cabe em pé");
  const portrait = await send("Page.captureScreenshot", { format: "png" });
  writeFileSync(new URL("ipad-retrato.png", artifacts), Buffer.from(portrait.data, "base64"));
  await evaluate("document.querySelectorAll('#push-panel-actions button')[2].click()");
  await send("Page.reload"); await pause(1200);
  assert.equal(await evaluate("document.querySelector('#push-panel').hidden"), true, "reabrir não repete");
  // Canal de outro aparelho: oferece. Confirmado aqui: não oferece.
  ntfy = { enabled: true, topic: "canal-ficticio", server: "https://ntfy.sh" };
  await evaluate("localStorage.removeItem('termpad.native.notice')");
  await send("Page.reload"); await until("document.querySelector('#push-panel')?.hidden === false");
  await evaluate("localStorage.removeItem('termpad.native.notice'); localStorage.setItem('termpad.ntfy.here', 'canal-ficticio')");
  await send("Page.reload"); await pause(1200);
  assert.equal(await evaluate("document.querySelector('#push-panel').hidden"), true, "canal confirmado não recebe escolha");
  configStatus = 503;
  await evaluate("localStorage.removeItem('termpad.ntfy.here')");
  await send("Page.reload"); await pause(1200);
  assert.equal(await evaluate("document.querySelector('#push-panel').hidden"), true);
  assert.equal(await evaluate("localStorage.getItem('termpad.native.notice')"), null);
  configStatus = 200;
  // Mostra um editor antes da resposta da conexão; escolha espera e preserva rascunho/foco.
  await send("Page.addScriptToEvaluateOnNewDocument", { source: `
    document.addEventListener('DOMContentLoaded', () => {
      if (location.search.includes('safari-test')) return;
      document.querySelector('#rename').hidden = false;
      document.querySelector('#rename-input').value = 'rascunho preservado';
      document.querySelector('#rename-input').focus();
    });
  ` });
  await send("Page.reload"); await pause(1200);
  assert.equal(await evaluate("document.querySelector('#push-panel').hidden"), true);
  await evaluate("document.querySelector('#rename').hidden = true");
  await until("document.querySelector('#push-panel').hidden === false");
  assert.equal(await evaluate("document.querySelector('#rename-input').value"), "rascunho preservado");
  // Aprovação que chega depois interrompe a escolha; nunca fica coberta.
  await evaluate("document.querySelector('#approval').hidden = false");
  await until("document.querySelector('#push-panel').hidden === true");
  await evaluate("document.querySelector('#approval').hidden = true");
  await until("document.querySelector('#push-panel').hidden === false");
  assert.equal(mutations, 0, "não liga/desliga avisos nem manda push durante a prova");
  assert.deepEqual(input, [], "painel não envia texto nem perde rascunho no terminal");
  // Sem ponte nativa: primeira visita pelo Safari do iPad, com o código do QR no endereço.
  await send("Emulation.setUserAgentOverride", { userAgent: "Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1" });
  await send("Page.navigate", { url: base + "/?safari-test=1#p=" + "b".repeat(22) });
  await until("document.querySelector('#push-panel')?.hidden === false");
  assert.match(await evaluate("document.querySelector('#push-panel-text').textContent"), /Preparar ícone/);
  assert.equal(redemptions, 1, "link recebido troca código pelo acesso antes de oferecer instalar");
  assert.equal(await evaluate("location.hash"), "", "código recebido removido do endereço");
  await evaluate("document.querySelectorAll('#push-panel-actions button')[1].click()");
  await until("document.querySelector('#push-panel-text').textContent.includes('Ícone preparado')");
  assert.equal(await evaluate("location.hash"), "#p=" + "a".repeat(22), "outro código fica separado para o ícone");
  assert.equal(redemptions, 1, "não gasta o código separado para o ícone no próprio Safari");
  console.log("PASSOU: página real, três abas, dois tamanhos de iPad, persistência, canal de outro aparelho/confirmado, 503, edição, aprovação e handoff sem ponte nativa. Zero push real.");
} finally {
  if (cdp?.readyState === WebSocket.OPEN) { await call("Browser.close").catch(() => {}); cdp.close(); }
  chrome.kill();
  for (const ws of wss.clients) ws.terminate();
  await new Promise<void>((resolve) => wss.close(() => server.close(() => resolve())));
  await pause(200);
  rmSync(profile, { recursive: true, force: true });
}
