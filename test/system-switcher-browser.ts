/** Prova opcional: node test/system-switcher-browser.ts (Chrome instalado, perfil temporário). */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { WebSocket, WebSocketServer } from "ws";
import { resolveRoute, applyVersion } from "../src/static.ts";

const profile = mkdtempSync(join(tmpdir(), "termpad-systems-chrome-"));
const artifacts = new URL("../artifacts/botoes-de-sistema/", import.meta.url);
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
  await send("Page.addScriptToEvaluateOnNewDocument", { source: `
    if (!location.search.includes('safari-test')) {
      window.webkit = { messageHandlers: { termpadSystem: { postMessage(word) { window.requestedSystems.push(word); } } } };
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
  const covered = `(() => { const at = (b, x, y) => b.contains(document.elementFromPoint(x, y));
    return [...document.querySelectorAll('#keys button')].filter(b => { const r = b.getBoundingClientRect();
      return !(at(b, r.x + 3, r.y + r.height / 2) && at(b, r.right - 3, r.y + r.height / 2) && at(b, r.x + r.width / 2, r.y + 3) && at(b, r.x + r.width / 2, r.bottom - 3)); }).map(b => b.dataset.key ?? b.dataset.system); })()`;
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
    // Era "a barra rola"; o usuário decidiu em 2026-12-28 que as teclas acompanham a janela: todas à vista.
    assert.equal(geometry.scroll, false);
    assert.deepEqual(await evaluate(covered), [], `${name}: todas clicáveis`);
    const screenshot = await send("Page.captureScreenshot", { format: "png" });
    writeFileSync(new URL(name + '.png', artifacts), Buffer.from(screenshot.data, 'base64'));
    writeFileSync(new URL(name + '.json', artifacts), JSON.stringify(geometry, null, 2));
  }
  // iPad Pro de 11" em pé, com "Mais Espaço" (970 x 1408): e o de 13": nenhuma tecla cortada (visto no iPad do usuário em 2026-12-28).
  for (const [name, width, height] of [['ipad-11-retrato', 970, 1408], ['ipad-13-retrato', 1032, 1376]] as const) {
    await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: true });
    await pause(300);
    const standing = await evaluate(`(() => {
      const area = document.querySelector('#key-scroll'), box = area.getBoundingClientRect();
      const keys = [...area.querySelectorAll('button')];
      return { overflow: area.scrollWidth - area.clientWidth, systemsRight: document.querySelector('#systems').getBoundingClientRect().right,
        outside: keys.filter(b => b.getBoundingClientRect().right > box.right + 0.5).length, count: keys.length,
        narrowest: Math.min(...keys.map(b => b.getBoundingClientRect().width)), clipped: keys.filter(b => b.scrollWidth > b.clientWidth).map(b => b.dataset.key) };
    })()`);
    writeFileSync(new URL(name + '.json', artifacts), JSON.stringify(standing, null, 2));
    writeFileSync(new URL(name + '.png', artifacts), Buffer.from((await send("Page.captureScreenshot", { format: "png" })).data, 'base64'));
    assert.equal(standing.count, 18);
    assert.ok(standing.overflow <= 0 && standing.outside === 0, 'todas as teclas inteiras');
    assert.ok(standing.narrowest >= 36, 'tecla ainda fácil de tocar');
    assert.deepEqual(standing.clipped, [], 'texto cabe na tecla');
    assert.ok(standing.systemsRight <= width - 84, 'canto do teclado livre');
  }
  await send("Emulation.setDeviceMetricsOverride", { width: 375, height: 820, deviceScaleFactor: 1, mobile: true }); // volta à última tela de cima
  await pause(300);
  await evaluate("document.querySelector('[data-system=linux]').click()");
  assert.deepEqual(await evaluate('window.requestedSystems'), [], 'click sintético não troca');
  const click = async (system: string) => {
    const point = await evaluate(`(() => { const r = document.querySelector('[data-system=${system}]').getBoundingClientRect(); return { x: r.x+r.width/2, y:r.y+r.height/2 }; })()`);
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', ...point, button: 'left', clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...point, button: 'left', clickCount: 1 });
  };
  await click('mac'); await click('linux'); await click('windows');
  assert.deepEqual(await evaluate('window.requestedSystems'), ['linux', 'windows']);
  assert.deepEqual(input, [], 'nenhum botão manda tecla ao terminal');
  await evaluate(`window.termpadSystems.update({ mac: {saved:true,online:false,inUse:false}, linux: {saved:true,online:true,inUse:true}, windows: {saved:false,online:false,inUse:false} })`);
  assert.equal(await evaluate("document.querySelectorAll('#systems [aria-pressed=true]').length"), 1);
  await evaluate(`window.termpadSystems.update({ mac: {saved:true,online:false,inUse:false}, linux: {saved:true,online:false,inUse:true}, windows: {saved:true,online:true,inUse:false} })`);
  assert.equal(await evaluate("getComputedStyle(document.querySelector('[data-system=windows]')).color"), 'rgb(57, 170, 255)');
  assert.equal(await evaluate("getComputedStyle(document.querySelector('[data-system=linux]')).color"), 'rgb(102, 102, 102)');
  await evaluate("document.querySelector('#key-scroll').scrollLeft = 99999");
  assert.equal(await evaluate("document.querySelector('#key-scroll').scrollLeft"), 0, 'nada escondido para o lado');
  // Janela solta do iPadOS: qualquer tamanho, sem recarregar. Tudo à vista, clicável, e o terminal cede o lugar.
  for (const [width, height] of [[1408, 970], [970, 1408], [900, 700], [801, 938], [699, 938], [640, 600], [560, 938], [500, 700], [430, 900], [375, 820], [330, 938], [1408, 970]] as const) {
    await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: true });
    await pause(400);
    const size = `${width}x${height}`;
    const free = await evaluate(`(() => { const box = s => document.querySelector(s).getBoundingClientRect();
      return { clipped: [...document.querySelectorAll('#key-scroll button')].filter(b => b.scrollWidth > b.clientWidth).map(b => b.dataset.key),
        systemsRight: box('#systems').right, keysRight: box('#key-scroll').right, systemsLeft: box('#systems').left, navTop: box('#keys').top, navBottom: box('#keys').bottom, terminal: box('#term').bottom }; })()`);
    assert.deepEqual(await evaluate(covered), [], `${size}: todas clicáveis`);
    assert.deepEqual(free.clipped, [], `${size}: texto cabe`);
    const lines: number[] = await evaluate("Object.values(Object.groupBy([...document.querySelectorAll('#key-scroll button')], b => Math.round(b.getBoundingClientRect().top))).map(l => l.length)");
    assert.ok(lines.slice(0, -1).every((n) => n === lines[0]) && lines.at(-1)! <= lines[0]!, `${size}: linhas iguais (${lines})`);
    if (width === 801 || width === 699) assert.deepEqual(lines, [9, 9], `${size}: metade em cada linha`);
    assert.ok(free.keysRight <= free.systemsLeft && free.systemsRight <= width - 84, `${size}: sistemas no lugar`);
    assert.ok(free.terminal <= free.navTop + 1 && Math.abs(free.navBottom - height) <= 1, `${size}: barra presa embaixo, sem cobrir o terminal`);
    if (width === 699 || width === 430) writeFileSync(new URL(`janela-${width}.png`, artifacts), Buffer.from((await send("Page.captureScreenshot", { format: "png" })).data, 'base64'));
  }
  // Janela baixa demais para todas as linhas: rola na vertical; o dedo arrasta sem apertar, e o toque continua valendo.
  await send("Emulation.setDeviceMetricsOverride", { width: 375, height: 250, deviceScaleFactor: 2, mobile: true });
  await send("Emulation.setTouchEmulationEnabled", { enabled: true });
  await evaluate("document.querySelector('#key-scroll').scrollTop = 0; window.barDowns = 0; document.querySelector('#key-scroll').addEventListener('pointerdown', () => window.barDowns++, true)");
  await pause(400);
  const center = (key: string) => evaluate(`(() => { const r = document.querySelector('[data-key=${key}]').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  const touch = (type: string, points: object[]) => send("Input.dispatchTouchEvent", { type, touchPoints: points });
  const hidden = () => evaluate("[...document.querySelectorAll('[hidden]')].map(e => e.id).join()");
  const from = await evaluate(`(() => { const r = document.querySelector('#key-scroll').getBoundingClientRect(); return { x: r.x + 20, y: r.bottom - 8 }; })()`);
  const before = await hidden(), sent = input.length;
  await touch('touchStart', [from]);
  for (let step = 1; step <= 10; step++) { await touch('touchMove', [{ x: from.x, y: from.y - step * 12 }]); await pause(16); }
  await touch('touchEnd', []);
  await pause(700);
  assert.equal(await evaluate('window.barDowns'), 1, 'o dedo encostou numa tecla');
  assert.ok(await evaluate("document.querySelector('#key-scroll').scrollTop >= 36"), 'o dedo rolou a barra');
  assert.equal(await hidden(), before, 'arrastar não abriu nada');
  assert.equal(input.length, sent, 'arrastar não mandou tecla');
  await evaluate("document.querySelector('[data-key=esc]').scrollIntoView({ block: 'nearest' })");
  await pause(400);
  const esc = await center('esc');
  await touch('touchStart', [esc]); await touch('touchEnd', []);
  await pause(300);
  assert.equal(input.length, sent + 1, 'o toque manda a tecla uma vez');
  await send('Page.navigate', { url: base + '/?safari-test=1' });
  await until("document.querySelectorAll('.tab').length >= 3");
  assert.equal(await evaluate("document.querySelector('#systems').hidden"), true);
  assert.equal(await evaluate("!!window.termpadSystems"), false);
  console.log('PASSOU: Chrome isolado, página real, retrato/paisagem/teclado/tela dividida, ícones/cores/bolinha, canto livre, cliques reais/sintéticos, sem teclas e sem ponte.');
} finally {
  if (cdp?.readyState === WebSocket.OPEN) { await call("Browser.close").catch(() => {}); cdp.close(); }
  chrome.kill();
  for (const ws of wss.clients) ws.terminate();
  await new Promise<void>((resolve) => wss.close(() => server.close(() => resolve())));
  await pause(200);
  rmSync(profile, { recursive: true, force: true });
}
