/** Prova opcional: node test/bar-fit-browser.ts (Chrome instalado, perfil temporário). A barra muda de altura sem a janela mudar. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { WebSocket } from "ws";
import { createServer } from "../src/server.ts";
import { FakePty } from "./helpers.ts";

const TOKEN = "token-de-teste-barra-1234567890";
const dir = mkdtempSync(join(tmpdir(), "termpad-barra-chrome-"));
const ptys: FakePty[] = [];
const srv = createServer({
  token: TOKEN, sessionTtlMs: 60_000, scrollbackChars: 1_000, filesDir: dir, processCwd: async () => dir, workspacesFile: join(dir, "w.json"),
  shellIdle: async () => true, startOptions: async () => [{ id: "claude" }], newProject: () => { throw new Error("não usado"); },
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

  await cdp("Runtime.enable");
  await cdp("Page.enable");
  await cdp("Page.addScriptToEvaluateOnNewDocument", { source: `localStorage.setItem("termpad.token", ${JSON.stringify(TOKEN)}); localStorage.setItem("termpad.welcome", "done");` });
  await cdp("Emulation.setDeviceMetricsOverride", { width: 1210, height: 834, deviceScaleFactor: 1, mobile: true });
  await cdp("Page.navigate", { url: base });
  await until("document.querySelector('.pane.active .xterm-screen')?.getBoundingClientRect().height > 100");
  await pause(600);
  /** Quanto o terminal passa por cima da barra (negativo = sobra espaço). */
  const over = () => run("document.querySelector('.pane.active .xterm-screen').getBoundingClientRect().bottom - document.querySelector('#keys').getBoundingClientRect().top") as Promise<number>;
  assert.ok((await over()) <= 0, "começa no lugar");
  for (const [name, padding] of [["cresce", "46px"], ["volta", ""], ["cresce de novo", "70px"]] as const) {
    await run(`document.querySelector('#keys').style.paddingBottom = ${JSON.stringify(padding)}`);
    await pause(500);
    const px = await over();
    assert.ok(px <= 0, `barra ${name}: o terminal cobre ${px}px dela`);
    assert.ok(px > -40, `barra ${name}: sobrou espaço vazio (${px}px)`);
    console.log(`ok  barra ${name}: terminal no lugar`);
  }
  assert.deepEqual(errors, []);
} finally {
  ws?.close();
  chrome.kill();
  await srv.close();
  await pause(300);
  rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}
