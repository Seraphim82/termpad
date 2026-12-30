/** Prova opcional: node test/marks-browser.ts [foto.png] (Chrome instalado, perfil temporário). Lista de telas marcadas no painel 🔌. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { WebSocket } from "ws";
import { MarkStore } from "../src/marks.ts";
import { createServer } from "../src/server.ts";
import { FakePty } from "./helpers.ts";

const TOKEN = "token-de-teste-barra-1234567890";
const dir = mkdtempSync(join(tmpdir(), "termpad-telas-chrome-"));
const ptys: FakePty[] = [];
const uploads = join(dir, "envios");
const store = new MarkStore(uploads);
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==", "base64");
for (const [id, mode, note] of [["aaaaaaaa", "fix", "deixe o preço maior <b>e mais escuro</b>"], ["bbbbbbbb", "review", "dá para ler bem?"]] as const) {
  writeFileSync(join(dir, "foto.png"), PNG);
  store.save({ session: "s", id, image: "foto.png", note, page: "http://mac.exemplo:8091/", screen: "10x10", mode }, join(dir, "foto.png"), "/projetos/loja");
}
/** Uma IA que mostra o que foi colado. */
class Agent extends FakePty {
  process = "claude";
  pid = 9000;
  override write(d: string) { this.written.push(d); if (d.startsWith("\x1b[200~")) this.emit(d.slice(6, -6)); }
}
const srv = createServer({
  uploadDir: uploads,
  token: TOKEN, sessionTtlMs: 60_000, scrollbackChars: 1_000, filesDir: dir, processCwd: async () => dir, workspacesFile: join(dir, "w.json"),
  shellIdle: async () => true, startOptions: async () => [{ id: "claude" }], newProject: () => { throw new Error("não usado"); },
  spawn: (c, r) => { const p = new Agent(c, r); ptys.push(p); return p; },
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
  const press = (label: string) => run(`[...document.querySelectorAll("#marks-list button")].find((b) => b.textContent === ${JSON.stringify(label)}).click()`);
  const note = () => run("document.querySelector('#ports-note').textContent") as Promise<string>;
  await run("(document.querySelector('#ports-btn') ?? [...document.querySelectorAll('#keys button')].find((b) => b.textContent.includes('🔌'))).dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))");
  await run("(document.querySelector('#ports-btn') ?? [...document.querySelectorAll('#keys button')].find((b) => b.textContent.includes('🔌'))).click()");
  await until("document.querySelectorAll('#marks-list li').length === 2");
  await until("[...document.querySelectorAll('#marks-list img')].every((i) => i.naturalWidth > 0)");
  assert.equal(await run("document.querySelectorAll('#marks-list b').length"), 0, "texto da pessoa não vira HTML");
  assert.match(await run("document.querySelector('#marks-list h3').textContent"), /loja \(2\)/);
  if (process.argv[2]) writeFileSync(process.argv[2], Buffer.from((await cdp("Page.captureScreenshot", { format: "png" })).data, "base64"));
  console.log("ok  as duas telas aparecem com miniatura");
  await press("Mandar de novo");
  await until("/A IA já começou/.test(document.querySelector('#ports-note').textContent)");
  assert.equal(ptys[0]!.written.at(-1), "\r");
  console.log("ok  mandar de novo chegou à IA da aba");
  await press("Descartar");
  await pause(200);
  assert.equal(store.list()[0]!.marks.length, 2, "um toque só não descarta");
  await press("Descartar mesmo");
  await until("document.querySelectorAll('#marks-list li').length === 1");
  console.log("ok  descartar pede dois toques");
  const file = store.imagePath("bbbbbbbb")!;
  await press("Concluir");
  await pause(200);
  assert.ok(existsSync(file), "um toque só não limpa");
  await press("Concluir e limpar");
  await until("document.querySelector('#marks-list').hidden");
  assert.equal(await note(), "Concluída.");
  assert.equal(existsSync(file), false);
  console.log("ok  a última conclusão limpa tudo e a lista some");
  assert.deepEqual(errors, []);
} finally {
  ws?.close();
  chrome.kill();
  await srv.close();
  await pause(300);
  rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}
