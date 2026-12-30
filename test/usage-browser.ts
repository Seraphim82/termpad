/** Prova opcional: node test/usage-browser.ts (Chrome instalado, perfil temporário). Página real, resposta falsa: a ilha do uso das IAs. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { WebSocket } from "ws";
import { createServer } from "../src/server.ts";
import { FakePty } from "./helpers.ts";

const TOKEN = "token-de-teste-uso-1234567890";
const dir = mkdtempSync(join(tmpdir(), "termpad-uso-chrome-"));
const artifacts = new URL("../artifacts/uso/", import.meta.url);
mkdirSync(artifacts, { recursive: true });
const ptys: FakePty[] = [];
const srv = createServer({
  token: TOKEN, sessionTtlMs: 60_000, scrollbackChars: 1_000, filesDir: dir, processCwd: async () => dir, workspacesFile: join(dir, "w.json"),
  spawn: (c, r) => { const p = Object.assign(new FakePty(c, r), { pid: 9000 + ptys.length, process: "zsh" }); ptys.push(p); return p; },
});
await new Promise<void>((r) => srv.http.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${(srv.http.address() as AddressInfo).port}`;
const chrome = spawn("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", ["--headless=new", "--disable-gpu", "--no-first-run", "--remote-debugging-port=0", `--user-data-dir=${join(dir, "chrome")}`, "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
let ws: WebSocket | undefined;
try {
  const port = await new Promise<string>((ok, no) => {
    let e = "";
    setTimeout(() => no(new Error("Chrome não abriu")), 15_000).unref();
    chrome.stderr.on("data", (d) => { const m = /ws:\/\/[^:]+:(\d+)\//.exec((e += d)); if (m) ok(m[1]!); });
  });
  const page = ((await (await fetch(`http://127.0.0.1:${port}/json`)).json()) as { type: string; webSocketDebuggerUrl: string }[]).find((t) => t.type === "page")!;
  const sock = (ws = new WebSocket(page.webSocketDebuggerUrl));
  await new Promise((r) => sock.once("open", r));
  let n = 0;
  const waiting = new Map<number, (v: any) => void>();
  const errors: string[] = [];
  sock.on("message", (m) => {
    const d = JSON.parse(String(m));
    if (d.id) waiting.get(d.id)?.(d.result);
    if (d.method === "Runtime.exceptionThrown") errors.push(d.params.exceptionDetails.exception?.description ?? "erro");
  });
  const cdp = (method: string, params: object = {}) => new Promise<any>((r) => { waiting.set(++n, r); sock.send(JSON.stringify({ id: n, method, params })); });
  const run = async (e: string) => (await cdp("Runtime.evaluate", { expression: e, awaitPromise: true, returnByValue: true }))?.result?.value; // sem resposta no meio de uma recarga
  const until = async (e: string) => { for (let i = 0; i < 120; i++) { if (await run(e)) return; await pause(50); } assert.fail(`${e}\n${errors}`); };
  const tap = async (sel: string) => {
    const [x, y] = await run(`(() => { const r = ${sel}.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
    for (const type of ["mousePressed", "mouseReleased"]) await cdp("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });
    await pause(80);
  };
  const step = (s: string) => console.log(`ok  ${s}`);

  await cdp("Runtime.enable");
  await cdp("Page.enable");
  await cdp("Page.addScriptToEvaluateOnNewDocument", { source: `localStorage.setItem("termpad.token", ${JSON.stringify(TOKEN)}); localStorage.setItem("termpad.welcome", "done");
    { const real = window.fetch, h = 3600000; window.__status = 200; window.fetch = (u, i) => String(u).startsWith("/api/usage") ? Promise.resolve(new Response(JSON.stringify({ agents: [
      { agent: "claude", state: "ok", readAt: Date.now(), windows: [{ label: "5 h", usedPercent: 52, resetsAt: Date.now() + h }, { label: "7 dias", usedPercent: 65, resetsAt: Date.now() + 40 * h }] },
      { agent: "codex", state: "ok", readAt: Date.now() - h, windows: [{ label: "5 h", usedPercent: 93, resetsAt: Date.now() + h }, { label: "7 dias", usedPercent: 2, resetsAt: Date.now() + 90 * h }] },
      window.__agy ?? { agent: "agy", state: "none", readAt: null, windows: [] }] }), { status: window.__status })) : real(u, i); }` });
  await cdp("Emulation.setDeviceMetricsOverride", { width: 1210, height: 834, deviceScaleFactor: 2, mobile: true });
  await cdp("Emulation.setTouchEmulationEnabled", { enabled: true });
  await cdp("Page.navigate", { url: base });
  const BTN = "document.querySelector('#usage-btn')", ISLE = "document.querySelector('#usage-island')";
  await until(`!${BTN}.hidden && ${BTN}.querySelectorAll('.usage-ring').length === 3`);
  await run("document.querySelectorAll('[id*=welcome] button').forEach((b) => { if (/depois|fechar|agora não|continuar/i.test(b.textContent)) b.click(); })");
  const open = () => run(`${ISLE}.classList.contains('open') && getComputedStyle(${ISLE}).visibility === 'visible'`);
  const shot = async (name: string) => writeFileSync(new URL(`${name}.png`, artifacts), Buffer.from((await cdp("Page.captureScreenshot")).data, "base64"));
  assert.equal(await run(`${BTN}.getAttribute('aria-label')`), "Uso das IAs: Claude 65%, Codex 93%, Antigravity sem informação");
  assert.equal(await open(), false);
  await shot("recolhida");
  step("pílula com os três anéis");

  await run("document.querySelector('.pane.active textarea').focus()");
  const touch = async (x: number, y: number) => { await cdp("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] }); await cdp("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }); await pause(600); };
  const mid = (el: string) => run(`(() => { const r = ${el}.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`) as Promise<[number, number]>;
  await touch(...(await mid(BTN)));
  assert.equal(await open(), true);
  assert.equal(await run("document.activeElement === document.querySelector('.pane.active textarea')"), true, "o teclado continua no terminal");
  const text = (await run(`${ISLE}.innerText`)) as string;
  assert.match(text, /52% usado · falta 48% · renova/); assert.match(text, /sem informação/);
  await shot("aberta");
  await touch(...(await mid(ISLE))); assert.equal(await open(), false, "tocar na ilha recolhe");
  await touch(...(await mid(BTN))); assert.equal(await open(), true);
  await touch(300, 600); assert.equal(await open(), false);
  step("toque abre, toque fora recolhe, teclado não fecha");

  const move = async (x: number, y: number) => { await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x, y }); await pause(700); };
  const b = await mid(BTN);
  await move(...b); assert.equal(await open(), true);
  await move(b[0], b[1] + 60); assert.equal(await open(), true, "descer para a ilha não a fecha");
  await move(300, 700); assert.equal(await open(), false);
  step("mouse em cima abre, sair recolhe");

  for (const [name, width, height] of [["em-pe", 834, 1210], ["estreita", 400, 834], ["com-teclado", 1210, 420]] as const) {
    await cdp("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: true }); await pause(300);
    await run(`${BTN}.scrollIntoView()`);
    await touch(...(await mid(BTN)));
    assert.deepEqual(await run(`(() => { const r = ${ISLE}.getBoundingClientRect(); return [r.left >= 0, r.right <= innerWidth, r.bottom <= innerHeight, ${ISLE}.scrollWidth <= ${ISLE}.clientWidth]; })()`), [true, true, true, true], name);
    await shot(name);
    await touch(10, height - 100);
  }
  step("cabe em pé, estreita e com o teclado");

  await cdp("Emulation.setDeviceMetricsOverride", { width: 1210, height: 834, deviceScaleFactor: 2, mobile: true });
  await cdp("Page.addScriptToEvaluateOnNewDocument", { source: `window.__agy = { agent: "agy", state: "ok", readAt: Date.now(), windows: [["Gemini · 5 h", 42, 1], ["Gemini · 7 dias", 13, 40], ["Claude e GPT · 5 h", 0, null], ["Claude e GPT · 7 dias", 50, 120]].map(([label, usedPercent, left]) => ({ label, usedPercent, resetsAt: left && Date.now() + left * 3600000 })) };` });
  await cdp("Page.reload"); await until(`!${BTN}.hidden && /Antigravity 50%/.test(${BTN}.getAttribute('aria-label'))`); await pause(600);
  await touch(...(await mid(BTN)));
  assert.deepEqual(await run(`[...${ISLE}.querySelectorAll('.usage-group')].map((e) => e.textContent)`), ["Usando modelos Gemini", "Usando modelos Claude e GPT"]);
  assert.ok(await run(`[...${ISLE}.querySelectorAll('.usage-window')].every((e) => e.getBoundingClientRect().height < 22)`), "cada janela numa linha só");
  await shot("antigravity");
  await run(`${ISLE}.querySelectorAll('.usage-window').forEach((e) => { e.lastChild.textContent = "99% usado · falta 100% · renova amanhã às 23:59"; })`);
  assert.ok(await run(`[...${ISLE}.querySelectorAll('.usage-window')].every((e) => { const r = document.createRange(); r.selectNodeContents(e); return e.getBoundingClientRect().height < 22 && r.getBoundingClientRect().width < e.closest('.usage-row').clientWidth - 90 - 40; })`), "o texto mais comprido cabe, com folga para a fonte do iPad");
  step("Antigravity: duas cotas com título, sem quebrar linha");

  await run("window.__status = 404"); await cdp("Page.addScriptToEvaluateOnNewDocument", { source: "window.__status = 404" });
  await cdp("Page.reload"); await until("document.querySelectorAll('.tab').length > 0"); await pause(800);
  assert.equal(await run(`${BTN}.hidden`), true);
  step("servidor antigo: sem pílula");
  assert.deepEqual(errors, []);
  console.log("Tudo certo. Fotos em artifacts/uso/");
} finally {
  ws?.close();
  chrome.kill();
  await srv.close();
  await pause(300);
  rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}
