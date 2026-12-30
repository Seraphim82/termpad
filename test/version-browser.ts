/** Prova opcional: node test/version-browser.ts (Chrome instalado, perfil temporário). Servidor atualizado com a página aberta. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { WebSocket } from "ws";
import { createServer } from "../src/server.ts";
import { FakePty } from "./helpers.ts";

const TOKEN = "token-de-teste-versao-1234567890";
const dir = mkdtempSync(join(tmpdir(), "termpad-versao-chrome-"));
const artifacts = new URL("../artifacts/version/", import.meta.url);
mkdirSync(artifacts, { recursive: true });
const ptys: FakePty[] = [];
let version = "aaa1";
const srv = createServer({
  token: TOKEN, sessionTtlMs: 60_000, scrollbackChars: 1_000, filesDir: dir, processCwd: async () => dir, workspacesFile: join(dir, "w.json"), pageVersion: () => version,
  shellIdle: async () => true, startOptions: async () => [{ id: "claude" }], newProject: () => { throw new Error("não usado"); },
  spawn: (c, r) => { const p = Object.assign(new FakePty(c, r), { pid: 9000 + ptys.length, process: "zsh" }); ptys.push(p); return p; },
});
await new Promise<void>((r) => srv.http.listen(0, "127.0.0.1", r));
const sockets = new Set<import("node:net").Socket>();
srv.http.on("connection", (c) => { sockets.add(c); c.on("close", () => sockets.delete(c)); });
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
  const newTab = () => run("document.querySelector('#tab-add').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true }))");
  /** Só a primeira aba a tentar consegue voltar; as outras ficam fora do ar até `__hold` sair. */
  const hold = () => run(`(() => { const Real = WebSocket; let first; window.__hold = true;
    window.WebSocket = Object.assign(function (u) { const id = new URL(u).searchParams.get("session"); first ??= id; return new Real(window.__hold && id !== first ? "ws://127.0.0.1:9/" : u); }, { OPEN: 1, CONNECTING: 0, CLOSING: 2, CLOSED: 3 }); })()`);
  const step = (s: string) => console.log(`ok  ${s}`);

  await cdp("Runtime.enable");
  await cdp("Page.enable");
  await cdp("Page.addScriptToEvaluateOnNewDocument", { source: `localStorage.setItem("termpad.token", ${JSON.stringify(TOKEN)}); localStorage.setItem("termpad.snippets.resume", "1"); localStorage.setItem("termpad.welcome", "done");` });
  await cdp("Emulation.setDeviceMetricsOverride", { width: 1210, height: 834, deviceScaleFactor: 1, mobile: true });
  await cdp("Page.navigate", { url: base });
  await until("document.querySelectorAll('.tab').length > 0");
  await run("document.querySelectorAll('[id*=welcome] button').forEach((b) => { if (/depois|fechar|agora não|continuar/i.test(b.textContent)) b.click(); })");
  const bar = () => run("!document.querySelector('#update-bar').hidden") as Promise<boolean>;
  const text = () => run("document.querySelector('#update-text').textContent") as Promise<string>;
  const online = "document.querySelector('#conn').textContent.includes('online')";
  /** Derruba as conexões, como um servidor que reiniciou, e espera a página voltar. */
  const reconnect = async () => {
    for (const c of sockets) c.destroy();
    await pause(300); await until(online); await pause(300);
  };
  const height = () => run("document.querySelector('#term').clientHeight") as Promise<number>;

  await until(online); await pause(300);
  assert.equal(await bar(), false);
  await reconnect();
  assert.equal(await bar(), false);
  step("mesma versão: nenhum aviso, nem ao reconectar");

  const full = await height();
  version = "bbb2";
  await run("Object.assign(window, { __x: 1 })");
  await reconnect();
  await until("!document.querySelector('#update-bar').hidden"); await pause(300);
  assert.equal(await text(), "Há uma versão nova do TermPad.");
  assert.equal(await run("window.__x"), 1, "não recarrega sozinha");
  assert.ok((await height()) < full, "a linha tira espaço do terminal em vez de cobrir");
  for (const [name, width, h] of [["deitado", 1210, 834], ["estreito", 400, 834]] as const) {
    await cdp("Emulation.setDeviceMetricsOverride", { width, height: h, deviceScaleFactor: 1, mobile: true }); await pause(250);
    assert.equal(await run("(() => { const b = document.querySelector('#update-bar'); return b.scrollWidth <= b.clientWidth && [...b.querySelectorAll('button')].every((x) => x.getBoundingClientRect().right <= innerWidth); })()"), true, name);
    writeFileSync(new URL(`${name}.png`, artifacts), Buffer.from((await cdp("Page.captureScreenshot")).data, "base64"));
  }
  await cdp("Emulation.setDeviceMetricsOverride", { width: 1210, height: 834, deviceScaleFactor: 1, mobile: true });
  step("servidor atualizado: a linha aparece, cabe na tela e não recarrega sozinha");

  await tap("document.querySelector('#update-close')"); await pause(300);
  assert.equal(await bar(), false); assert.equal(await height(), full);
  await reconnect();
  assert.equal(await bar(), false);
  version = "ccc3";
  await reconnect(); await until("!document.querySelector('#update-bar').hidden");
  step("dispensou: não insiste na mesma versão, só na próxima");

  await run("document.querySelector('#git-message').value = 'rascunho'");
  await tap("document.querySelector('#update-reload')"); await pause(300);
  assert.equal(await run("window.__x"), 1); assert.match(await text(), /não salvo/);
  await tap("document.querySelector('#update-reload')");
  await until("window.__x === undefined && document.querySelectorAll('.tab').length === 1"); await until(online); await pause(300);
  assert.equal(await bar(), false); assert.equal(ptys.length, 1, "a mesma aba continua no servidor");
  step("rascunho aberto pede o segundo toque; recarregou, a aba continua e a linha some");
  // Nome de "Novo projeto" digitado e não confirmado também é rascunho.
  version = "ddd4";
  await reconnect(); await until("!document.querySelector('#update-bar').hidden");
  await newTab(); await until("document.querySelectorAll('.tab').length === 2 && document.querySelector('.pane.active .start-item')");
  await run("[...document.querySelectorAll('.pane.active .start-item')].find((b) => /Novo projeto/.test(b.textContent)).click()");
  await until("document.querySelector('.pane.active .start input')");
  await run("document.querySelector('.pane.active .start input').value = 'horta'; Object.assign(window, { __x: 1 })");
  await tap("document.querySelector('#update-reload')"); await pause(300);
  assert.equal(await run("window.__x"), 1, "o nome digitado não se perde no primeiro toque"); assert.match(await text(), /não salvo/);
  await run("document.querySelector('.pane.active .start input').value = ''");
  step("nome de projeto pela metade: pede o segundo toque");

  // Servidor reiniciado, a primeira aba volta antes da segunda: recarregar agora perderia a segunda.
  version = "eee5";
  await hold();
  for (const c of sockets) c.destroy(); // como num reinício: a conexão cai antes de os shells acabarem
  await pause(50); srv.sessions.disposeAll();
  await until("!document.querySelector('#update-bar').hidden && document.querySelector('#update-text').textContent.startsWith('Há uma versão')");
  await pause(500);
  await tap("document.querySelector('#update-reload')"); await pause(300);
  assert.equal(await run("window.__x"), 1, "não recarrega com aba fora do ar"); assert.match(await text(), /reconectando/);
  await run("window.__hold = false");
  await until("document.querySelector('#update-text').textContent.startsWith('Há uma versão')"); // a aba voltou
  await tap("document.querySelector('#update-reload')");
  await until("window.__x === undefined && document.querySelectorAll('.tab').length > 0"); await pause(500);
  assert.equal(await run("document.querySelectorAll('.tab').length"), 2, "as duas abas continuam");
  step("aba ainda reconectando: espera por ela e nenhuma se perde");

  // Aba fora do ar E rascunho: cada aviso aparece uma vez, e o terceiro toque recarrega (nunca em círculo).
  version = "fff6";
  await until(online);
  await run("Object.assign(window, { __x: 1 }); document.querySelector('#git-message').value = 'rascunho'");
  await hold();
  for (const c of sockets) c.destroy();
  await until("!document.querySelector('#update-bar').hidden"); await pause(300);
  const seen: string[] = [];
  for (let i = 0; i < 2; i++) { await tap("document.querySelector('#update-reload')"); await pause(200); seen.push(await text()); }
  assert.match(seen[0]!, /reconectando/); assert.match(seen[1]!, /não salvo/);
  assert.equal(await run("window.__x"), 1);
  await tap("document.querySelector('#update-reload')");
  await until("window.__x === undefined && document.querySelectorAll('.tab').length > 0");
  step("aba fora do ar e rascunho: dois avisos e recarrega");

  // Servidor no meio de um reinício: o botão espera apagado e só recarrega quando ele responde.
  version = "ggg7";
  await until(online); await pause(300);
  await reconnect(); await until("!document.querySelector('#update-bar').hidden");
  await run("(() => { const real = fetch; window.__x = 1; window.__down = true; window.fetch = (u, i) => (u === '/' && window.__down ? Promise.reject(new TypeError('fora do ar')) : real(u, i)); })()");
  await tap("document.querySelector('#update-reload')"); await pause(700);
  assert.deepEqual(await run("(() => { const b = document.querySelector('#update-reload'); return [window.__x, b.disabled, b.textContent]; })()"), [1, true, "Carregando…"]);
  writeFileSync(new URL("carregando.png", artifacts), Buffer.from((await cdp("Page.captureScreenshot")).data, "base64"));
  await run("window.__down = false");
  await until("window.__x === undefined && document.querySelectorAll('.tab').length > 0");
  step("servidor fora do ar: o botão fica apagado em Carregando… e recarrega quando ele volta");

  const down = () => run("(() => { const real = fetch; window.__x = 1; window.__down = true; window.fetch = (u, i) => (u === '/' && window.__down ? Promise.reject(new TypeError('fora do ar')) : real(u, i)); })()");
  const button = () => run("(() => { const b = document.querySelector('#update-reload'); return [b.disabled, b.textContent]; })()");
  // Texto digitado durante a espera: avisa antes de recarregar.
  version = "hhh8";
  await until(online); await pause(300);
  await reconnect(); await until("!document.querySelector('#update-bar').hidden");
  await down();
  await tap("document.querySelector('#update-reload')"); await pause(300);
  await run("(() => { const e = document.querySelector('#git-message'); e.value = 'escrito na espera'; e.dispatchEvent(new Event('input', { bubbles: true })); window.__down = false; })()");
  await until("/não salvo/.test(document.querySelector('#update-text').textContent)");
  assert.deepEqual([await run("window.__x"), await button()], [1, [false, "Recarregar"]]);
  await run("document.querySelector('#git-message').value = ''");
  step("texto escrito durante a espera não se perde: pede o segundo toque");

  // × durante a espera: cancela de verdade.
  await run("window.__down = true");
  await tap("document.querySelector('#update-reload')"); await pause(300);
  assert.deepEqual(await button(), [true, "Carregando…"]);
  await tap("document.querySelector('#update-close')");
  await run("window.__down = false"); await pause(1_500);
  assert.deepEqual([await run("window.__x"), await bar(), await button()], [1, false, [false, "Recarregar"]]);
  step("× durante a espera cancela a recarga");
  assert.deepEqual(errors, []);
  console.log("Tudo certo. Fotos em artifacts/version/");
} finally {
  ws?.close();
  chrome.kill();
  await srv.close();
  await pause(300);
  rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}
