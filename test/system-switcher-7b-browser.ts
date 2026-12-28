/** Prova opcional: node test/system-switcher-7b-browser.ts (Chrome instalado, perfil temporário). */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { WebSocket, WebSocketServer } from "ws";
import { resolveRoute, applyVersion } from "../src/static.ts";

const profile = mkdtempSync(join(tmpdir(), "termpad-7b-chrome-"));
const artifacts = new URL("../artifacts/botoes-de-sistema/7b/", import.meta.url);
const input: string[] = [];
const heldUploads: import("node:http").ServerResponse[] = [];
const server = createServer((req, res) => {
  const route = new URL(req.url ?? "/", "http://localhost").pathname;
  res.setHeader("Cache-Control", "no-store");
  if (route === "/api/upload") { req.resume(); heldUploads.push(res); return; }
  if (route === "/api/files/read") {
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({path:"/fixture.txt",text:"original",version:"fixture",bytes:8,readOnly:false})); return;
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
  await send("Page.addScriptToEvaluateOnNewDocument", { source: `
    if (!location.search.includes('safari-test')) {
      window.webkit = { messageHandlers: { termpadSystemRequest: { postMessage(word) { window.requestedSystems.push(word); } } } };
    }
    window.requestedSystems = [];
    localStorage.setItem('termpad.token', 'fixture');
    localStorage.setItem('termpad.snippets.resume', '1');
    localStorage.setItem('termpad.welcome.install', '1');
  ` });
  await send("Page.navigate", { url: base });
  await until("!!window.termpadSystems && document.querySelectorAll('.tab').length >= 3");
  await evaluate(`window.termpadSystems.update({ mac: { saved: true, online: true, inUse: true }, linux: { saved: true, online: true, inUse: false }, windows: { saved: false, online: false, inUse: false } })`);
  mkdirSync(artifacts, { recursive: true });
  for (const [name, width, height] of [
    ['ipad-paisagem', 1180, 820], ['ipad-retrato', 820, 1180],
    ['ipad-teclado', 820, 550], ['ipad-dividido', 375, 820],
  ] as const) {
    await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: true });
    await pause(300);
    const geometry = await evaluate(`(() => {
      const rect = s => document.querySelector(s).getBoundingClientRect().toJSON();
      return { systems: rect('#systems'), keys: rect('#key-scroll'), nav: rect('#keys'),
        terminal: rect('#term'), dots: document.querySelectorAll('#systems [aria-pressed="true"]').length,
        colors: [...document.querySelectorAll('#systems button')].map(b => getComputedStyle(b).color),
        scroll: document.querySelector('#key-scroll').scrollWidth > document.querySelector('#key-scroll').clientWidth };
    })()`);
    assert.ok(geometry.systems.right <= width - 60, 'canto do teclado livre');
    assert.ok(geometry.keys.right <= geometry.systems.left, 'sem sobrepor teclas');
    assert.ok(geometry.terminal.bottom <= geometry.nav.top + 1, 'sem sobrepor terminal');
    assert.equal(geometry.dots, 1);
    assert.deepEqual(geometry.colors, ['rgb(255, 255, 255)', 'rgb(245, 207, 70)', 'rgb(102, 102, 102)']);
    assert.equal(geometry.scroll, false); // era true; decisão do usuário (2026-12-28): as teclas acompanham a janela
    const screenshot = await send("Page.captureScreenshot", { format: "png" });
    writeFileSync(new URL(name + '.png', artifacts), Buffer.from(screenshot.data, 'base64'));
    writeFileSync(new URL(name + '.json', artifacts), JSON.stringify(geometry, null, 2));
  }
  await evaluate(`window.resize7b = 0; window.addEventListener('resize', () => window.resize7b++);
    window.mutations7b = 0; window.observer7b = new MutationObserver(records => window.mutations7b += records.length);
    window.observer7b.observe(document.querySelector('#keys'), {attributes:true,subtree:true});
    const states = {mac:{saved:true,online:true,inUse:true},linux:{saved:true,online:true,inUse:false},windows:{saved:false,online:false,inUse:false}};
    window.termpadSystems.update(states); window.termpadSystems.update(states);`);
  await pause(100);
  assert.equal(await evaluate('window.resize7b'), 0, 'não repete resize após aparecer');
  assert.equal(await evaluate('window.mutations7b'), 0, 'estado igual não toca DOM');
  await evaluate("document.querySelector('[data-system=linux]').click()");
  assert.deepEqual(await evaluate('window.requestedSystems'), [], 'click sintético não troca');
  const click = async (system: string) => {
    const point = await evaluate(`(() => { const r = document.querySelector('[data-system=${system}]').getBoundingClientRect(); return { x: r.x+r.width/2, y:r.y+r.height/2 }; })()`);
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', ...point, button: 'left', clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...point, button: 'left', clickCount: 1 });
  };
  await click('mac'); await click('linux'); await click('windows');
  assert.deepEqual(await evaluate('window.requestedSystems'), [{system:'linux',hasUnsaved:false}, {system:'windows',hasUnsaved:false}]);
  assert.deepEqual(input, [], 'nenhum botão manda tecla ao terminal');
  assert.equal(await evaluate('window.termpadBridge.hasUnsavedPageState()'), false);
  await evaluate("document.querySelector('#git-message').value = 'mensagem local'");
  await click('linux');
  assert.deepEqual((await evaluate('window.requestedSystems')).at(-1), {system:'linux',hasUnsaved:true});
  await evaluate("document.querySelector('#git-message').value = ''; document.querySelector('#snippet-cmd').value = 'npm test'");
  assert.equal(await evaluate('window.termpadBridge.hasUnsavedPageState()'), true);
  await evaluate("document.querySelector('#snippet-cmd').value = ''; document.querySelector('.xterm-helper-textarea').dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true,data:'a'}))");
  assert.equal(await evaluate('window.termpadBridge.hasUnsavedPageState()'), true);
  await evaluate("document.querySelector('.xterm-helper-textarea').dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:''}))");
  assert.equal(await evaluate('window.termpadBridge.hasUnsavedPageState()'), false);
  await evaluate(`document.querySelector('#files').hidden = false;
    document.querySelector('#files-open-path').value = 'fixture.txt';
    document.querySelector('#files-open').dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));`);
  await until("document.querySelector('#files-text').value === 'original'");
  await evaluate("document.querySelector('#files-text').value = 'editado'");
  assert.equal(await evaluate('window.termpadBridge.hasUnsavedPageState()'), true);
  await evaluate("document.querySelector('#files-text').value = 'original'; document.querySelector('#files').hidden = true;");
  assert.equal(await evaluate('window.termpadBridge.hasUnsavedPageState()'), false);
  await evaluate(`const transfer = new DataTransfer(); transfer.items.add(new File(['fixture'], 'fixture.txt', {type:'text/plain'}));
    document.querySelector('#upload-input').files = transfer.files;
    document.querySelector('#upload-input').dispatchEvent(new Event('change',{bubbles:true}));`);
  for (let n=0;n<80 && heldUploads.length===0;n++) await pause(50);
  assert.equal(heldUploads.length,1);
  assert.equal(await evaluate('window.termpadBridge.hasUnsavedPageState()'), true, 'envio em andamento');
  heldUploads.pop()!.writeHead(500).end();
  await until('window.termpadBridge.hasUnsavedPageState() === false');
  assert.equal(await evaluate('window.termpadBridge.prepareSystemSwitch()'), false);
  await evaluate('window.termpadBridge.focus()');
  await send('Input.insertText', {text:'never-send'});
  assert.deepEqual(input, [], 'preparar a troca bloqueia envio para a origem');
  await evaluate('window.termpadBridge.cancelSystemSwitch()');
  await evaluate(`window.termpadSystems.update({ mac: {saved:true,online:false,inUse:false}, linux: {saved:true,online:true,inUse:true}, windows: {saved:false,online:false,inUse:false} })`);
  assert.equal(await evaluate("document.querySelectorAll('#systems [aria-pressed=true]').length"), 1);
  await evaluate(`window.termpadSystems.update({ mac: {saved:true,online:false,inUse:false}, linux: {saved:true,online:false,inUse:true}, windows: {saved:true,online:true,inUse:false} })`);
  assert.equal(await evaluate("getComputedStyle(document.querySelector('[data-system=windows]')).color"), 'rgb(57, 170, 255)');
  assert.equal(await evaluate("getComputedStyle(document.querySelector('[data-system=linux]')).color"), 'rgb(102, 102, 102)');
  await evaluate("document.querySelector('#key-scroll').scrollLeft = 99999");
  assert.equal(await evaluate("document.querySelector('#key-scroll').scrollLeft"), 0, 'nada escondido para o lado');
  await send('Page.navigate', { url: base + '/?safari-test=1' });
  await until("document.querySelectorAll('.tab').length >= 3");
  assert.equal(await evaluate("document.querySelector('#systems').hidden"), true);
  assert.equal(await evaluate("!!window.termpadSystems"), false);
  console.log('PASSOU 7B: pedido com booleano, rascunhos/composição, congelamento, DOM/resize estáveis; Chrome isolado, página real, retrato/paisagem/teclado/tela dividida, ícones/cores/bolinha, canto livre, cliques reais/sintéticos, sem teclas e sem ponte.');
} finally {
  if (cdp?.readyState === WebSocket.OPEN) { await call("Browser.close").catch(() => {}); cdp.close(); }
  chrome.kill();
  for (const res of heldUploads) res.end();
  for (const ws of wss.clients) ws.terminate();
  await new Promise<void>((resolve) => wss.close(() => server.close(() => resolve())));
  await pause(200);
  rmSync(profile, { recursive: true, force: true });
}
