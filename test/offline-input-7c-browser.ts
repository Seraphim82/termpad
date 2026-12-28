/** Prova opcional: node test/offline-input-7c-browser.ts (Chrome instalado, perfil temporário). */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { WebSocket, WebSocketServer } from "ws";
import { resolveRoute, applyVersion } from "../src/static.ts";

const profile = mkdtempSync(join(tmpdir(), "termpad-offline-7c-chrome-"));
const artifacts = new URL("../artifacts/botoes-de-sistema/7c/", import.meta.url);
const input: string[] = [];
const server = createServer((req, res) => {
  const route = new URL(req.url ?? "/", "http://localhost").pathname;
  res.setHeader("Cache-Control", "no-store");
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
  res.end(file.template ? applyVersion(data.toString(), "systems-test") : data);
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
  await send("Network.enable");
  await send("Page.addScriptToEvaluateOnNewDocument", { source: `
    localStorage.setItem('termpad.token','fixture');
    localStorage.setItem('termpad.snippets.resume','1');
    localStorage.setItem('termpad.welcome.install','1');
    window.fixtureTerms = [];
    let RealTerminal;
    Object.defineProperty(window,'Terminal',{configurable:true,get(){return RealTerminal;},set(Ctor){
      RealTerminal = class extends Ctor { constructor(...args){super(...args); window.fixtureTerms.push(this);} };
    }});
  ` });
  await send("Emulation.setDeviceMetricsOverride", {width:1180,height:820,deviceScaleFactor:1,mobile:true});
  await send("Page.navigate", { url: base });
  await until("window.fixtureTerms?.length >= 3 && document.querySelector('#conn').classList.contains('online')");
  const emit = (data:string, index=0) => evaluate(`window.fixtureTerms[${index}]._core.coreService.triggerDataEvent(${JSON.stringify(data)}, true)`);
  const controls = ['\x1b[I','\x1b[O','\x1b[M !!','\x1b[<0;12;4M','\x1b[12;3R','\x1b[?1;2c','\x1b[A','\r','\n','\x1b','\x03'];
  const rejected = controls;
  // Com conexão, estes mesmos dados chegam sem alteração ao servidor.
  const connectedStart = input.length;
  for (const data of rejected) await emit(data);
  for (let attempt=0;attempt<80 && input.length < connectedStart+rejected.length;attempt++) await pause(50);
  assert.deepEqual(input.slice(connectedStart), rejected);
  assert.equal(await evaluate("document.querySelector('#composer').hidden"),true);
  // Corta as conexões reais e impede as tentativas de reconexão durante a prova.
  await send('Network.emulateNetworkConditions',{offline:true,latency:0,downloadThroughput:0,uploadThroughput:0});
  for (const socket of wss.clients) socket.terminate();
  await until("!document.querySelector('#conn').classList.contains('online')");
  await evaluate("document.querySelector('[data-key=ctrl]').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,cancelable:true}))");
  const offlineStart = input.length;
  for (const data of rejected) await emit(data);
  await pause(200);
  assert.equal(await evaluate("document.querySelector('#composer').hidden"),true,'retorno de foco/controles não abre colagem');
  assert.equal(await evaluate("document.querySelector('[data-key=ctrl]').classList.contains('on')"),true);
  await evaluate('window.fixtureTerms[0].focus()');
  await send('Input.insertText',{text:'a'});
  await until("document.querySelector('#composer').hidden === false");
  assert.equal(await evaluate("document.querySelector('#composer-text').value"),'a');
  await emit('\x1b[200~um\ndois\x1b[201~');
  assert.equal(await evaluate("document.querySelector('#composer-text').value"),'aum\ndois');
  for (const data of rejected) await emit(data);
  assert.equal(await evaluate("document.querySelector('#composer-text').value"),'aum\ndois');
  await emit('texto de outra aba',1);
  assert.equal(await evaluate("document.querySelector('#composer-text').value"),'aum\ndois','rascunho anterior preservado');
  assert.match(await evaluate("document.querySelector('#status').textContent"),/Sem conexão.*outra aba/);
  assert.match(await evaluate("document.querySelector('#composer-note').textContent"),/Sem conexão.*outra aba/);
  assert.equal(await evaluate("document.querySelector('[data-key=ctrl]').classList.contains('on')"),true,'Ctrl não foi consumido');
  assert.equal(input.length,offlineStart,'nenhum dado offline saiu para o servidor');
  mkdirSync(artifacts,{recursive:true});
  const screenshot=await send('Page.captureScreenshot',{format:'png'});
  writeFileSync(new URL('sem-conexao.png',artifacts),Buffer.from(screenshot.data,'base64'));
  await send('Network.emulateNetworkConditions',{offline:false,latency:0,downloadThroughput:-1,uploadThroughput:-1});
  await until("document.querySelector('#conn').classList.contains('online')");
  await pause(300);
  assert.equal(input.length,offlineStart,'reconectar não envia rascunho automaticamente');
  console.log('PASSOU 7C: WebSockets reais interrompidos, códigos descartados, letra e colagem sem marcadores, rascunho de outra aba/Ctrl preservados, conexão normal e zero reenvio automático.');
} finally {
  if (cdp?.readyState === WebSocket.OPEN) { await call("Browser.close").catch(() => {}); cdp.close(); }
  chrome.kill();
  for (const ws of wss.clients) ws.terminate();
  await new Promise<void>((resolve) => wss.close(() => server.close(() => resolve())));
  await pause(200);
  rmSync(profile, { recursive: true, force: true });
}
