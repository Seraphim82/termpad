/** Prova opcional: node test/links-browser.ts [http|seguro] (Chrome instalado, perfil temporário, porta 0). Página, xterm e servidor reais,
 *  shell falso: o painel do link inteiro com mouse, dedo e teclado, em http (sem navigator.clipboard) e em endereço seguro. */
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

const TOKEN = "token-de-teste-links-1234567890";
const LOGIN = `https://claude.ai/oauth/authorize?code=true&client_id=9d1c250a-e61b-44d9-88ed-5944d1962f5e&response_type=code&redirect_uri=https%3A%2F%2Fplatform.claude.com%2Foauth%2Fcode%2Fcallback&scope=org%3Acreate_api_key+user%3Aprofile+user%3Ainference&code_challenge=${"aB3".repeat(20)}&state=Zk3_x-9aQ`;
const LOCAL = "https://a.exemplo/o?redirect_uri=http%3A%2F%2Flocalhost%3A1455%2Fcb";
const dir = mkdtempSync(join(tmpdir(), "termpad-links-chrome-"));
const artifacts = new URL("../artifacts/links/", import.meta.url);
mkdirSync(artifacts, { recursive: true });
const ptys: FakePty[] = [];
const srv = createServer({
  token: TOKEN, sessionTtlMs: 60_000, scrollbackChars: 100_000, filesDir: dir, processCwd: async () => dir, workspacesFile: join(dir, "w.json"),
  spawn: (c, r) => { const p = Object.assign(new FakePty(c, r), { pid: 9000 + ptys.length, process: "zsh" }); ptys.push(p); return p; },
  shellIdle: async () => false, startOptions: async () => [],
});
await new Promise<void>((r) => srv.http.listen(0, "127.0.0.1", r));
const httpPort = (srv.http.address() as AddressInfo).port;
const chrome = spawn("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", ["--headless=new", "--disable-gpu", "--no-first-run", "--remote-debugging-port=0", "--host-resolver-rules=MAP mac.rede.ts.net 127.0.0.1", `--user-data-dir=${join(dir, "chrome")}`, "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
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
  const errors: string[] = [], requests: string[] = [];
  sock.on("message", (m) => {
    const d = JSON.parse(String(m));
    if (d.id) waiting.get(d.id)?.(d.result);
    if (d.method === "Runtime.exceptionThrown") errors.push(d.params.exceptionDetails.exception?.description ?? "erro");
    if (d.method === "Network.requestWillBeSent") requests.push(d.params.request.url + (d.params.request.postData ?? ""));
    if (d.method === "Network.webSocketFrameSent") requests.push(d.params.response.payloadData);
  });
  const cdp = (method: string, params: object = {}) => new Promise<any>((r) => { waiting.set(++n, r); sock.send(JSON.stringify({ id: n, method, params })); });
  const run = async (e: string) => (await cdp("Runtime.evaluate", { expression: e, awaitPromise: true, returnByValue: true }))?.result?.value;
  const until = async (e: string) => { for (let i = 0; i < 120; i++) { if (await run(e)) return; await pause(50); } assert.fail(`${e}\n${errors}`); };
  const press = async (key: string, code: number, text?: string, modifiers = 0) => {
    await cdp("Input.dispatchKeyEvent", { type: text ? "keyDown" : "rawKeyDown", key, code: key, windowsVirtualKeyCode: code, modifiers, ...(text ? { text } : {}) });
    await cdp("Input.dispatchKeyEvent", { type: "keyUp", key, code: key, windowsVirtualKeyCode: code, modifiers });
    await pause(80);
  };
  const click = async ([x, y]: number[], button = "left") => {
    await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
    await pause(60);
    for (const type of ["mousePressed", "mouseReleased"]) await cdp("Input.dispatchMouseEvent", { type, x, y, button, clickCount: 1 });
    await pause(120);
  };
  const finger = async ([x, y]: number[]) => { await cdp("Input.synthesizeTapGesture", { x, y, gestureSourceType: "touch" }); await pause(200); };
  /** Meio da coluna `col` da linha da tela que contém `text`. */
  const cell = async (text: string, col?: number): Promise<number[]> => {
    await until(`[...document.querySelectorAll('.pane.active .xterm-rows > div')].some((r) => r.textContent.includes(${JSON.stringify(text)}))`);
    return run(`(() => {
      const p = document.querySelector('.pane.active'), rows = [...p.querySelectorAll('.xterm-rows > div')];
      const r = rows.findLast((e) => e.textContent.includes(${JSON.stringify(text)})), b = r.getBoundingClientRect();
      const w = p.querySelector('.xterm-screen').getBoundingClientRect().width / ${ptys.at(-1)!.size[0]};
      return [b.x + (${col ?? `r.textContent.indexOf(${JSON.stringify(text)})`} + 0.5) * w, b.y + b.height / 2];
    })()`);
  };
  const button = (name: string) => run(`(() => { const r = document.querySelector('[data-link="${name}"]').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`) as Promise<number[]>;
  const panel = () => run("(() => { const p = document.querySelector('.link-panel'); return p.hidden ? null : { url: p.querySelector('.link-url').textContent, note: p.querySelector('.link-note').textContent, status: p.querySelector('.link-status').textContent }; })()") as Promise<{ url: string; note: string; status: string } | null>;
  const opened = () => run("window.__opened.splice(0)") as Promise<string[]>;
  const copied = () => run("window.__copied.splice(0)") as Promise<string[]>;
  const inTerminal = () => run("document.activeElement === document.querySelector('.pane.active textarea')");
  const typed = () => ptys.at(-1)!.written.join("");
  const shot = async (name: string) => writeFileSync(new URL(`${name}.png`, artifacts), Buffer.from((await cdp("Page.captureScreenshot")).data, "base64"));
  const cols = () => ptys.at(-1)!.size[0];
  const show = async (lines: string[]) => { ptys.at(-1)!.emit(`\x1b[2J\x1b[H${lines.join("\r\n")}\r\n\r\nfim\r\n`); await cell("fim"); await pause(80); };
  const parts = (s: string, w: number) => s.match(new RegExp(`.{1,${w}}`, "g"))!;
  const step = (s: string) => console.log(`ok  ${s}`);
  const size = async (width: number, height: number) => { await cdp("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: true }); await pause(700); };

  await cdp("Runtime.enable");
  await cdp("Page.enable");
  await cdp("Network.enable");
  await cdp("Page.addScriptToEvaluateOnNewDocument", { source: `
    localStorage.setItem("termpad.token", ${JSON.stringify(TOKEN)}); localStorage.setItem("termpad.snippets.resume", "1"); localStorage.setItem("termpad.welcome", "done");
    window.__opened = []; window.__copied = [];
    window.open = (u) => { window.__opened.push(String(u)); return null; };
    document.addEventListener("copy", () => window.__copied.push(document.activeElement?.value ?? String(getSelection())), true);
    if (navigator.clipboard) navigator.clipboard.writeText = async (t) => { window.__copied.push(t); };` });

  const only = process.argv[2]; // "http" ou "seguro"; sem nada, os dois
  for (const [kind, host] of ([["http", "mac.rede.ts.net"], ["seguro", "127.0.0.1"]] as const).filter(([k]) => !only || k === only)) {
    await size(1210, 834);
    await cdp("Page.navigate", { url: `http://${host}:${httpPort}` });
    await until(`location.hostname === '${host}' && document.querySelectorAll('.tab').length > 0`);
    assert.deepEqual(await run("[isSecureContext, Boolean(navigator.clipboard)]"), kind === "http" ? [false, false] : [true, true]);
    await run("document.querySelectorAll('[id*=welcome] button').forEach((b) => { if (/depois|fechar|agora não|continuar/i.test(b.textContent)) b.click(); })");
    await pause(500);

    // Quebrado pelo terminal: última linha, trackpad.
    await show([`Abra ${LOGIN}`]);
    await click(await cell("state=Zk3"));
    assert.deepEqual(await panel(), { url: LOGIN, note: "", status: "" });
    assert.deepEqual([await opened(), await copied()], [[], []], "nada sem o botão");
    await click(await button("copy"));
    assert.deepEqual(await copied(), [LOGIN]);
    assert.equal((await panel())?.status, "Link copiado.");
    await press("Escape", 27);
    assert.equal(await panel(), null); assert.equal(await inTerminal(), true);
    step(`${kind}: quebrado pelo terminal, copiar e Esc`);

    // Quebrado pelo programa, em moldura, com o dedo; cabe em pé, deitado, dividido e com o teclado aberto.
    for (const [name, w, h] of [["deitado", 1210, 834], ["em-pe", 834, 1210], ["dividida", 400, 834], ["com-teclado", 1210, 420]] as const) {
      await size(w, h);
      const inner = cols() - 4, frame = (t: string) => `│ ${t.padEnd(inner)} │`, body = parts(LOGIN, inner);
      await show([`╭${"─".repeat(cols() - 2)}╮`, ...body.map(frame), `╰${"─".repeat(cols() - 2)}╯`]);
      const p = await cell(body.at(-1)!, 3);
      await finger(p);
      assert.equal((await panel())?.url, LOGIN, name);
      assert.match((await panel())!.note, /^Confira/);
      assert.equal(await run("(() => { const p = document.querySelector('.link-panel'), r = p.getBoundingClientRect(); return r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight && p.scrollWidth <= p.clientWidth && [...p.querySelectorAll('button')].every((b) => { const q = b.getBoundingClientRect(); return q.height >= 44 && q.top >= r.top && q.bottom <= r.bottom; }); })()"), true, `cabe: ${name}`);
      if (kind === "http") await shot(name);
      await finger([5, h - 5]); // fora do painel: nada passa para o terminal
      assert.ok(await panel());
      await finger(await button("copy"));
      assert.deepEqual(await copied(), [LOGIN]);
      await press("Escape", 27); // depois do toque no botão
      assert.equal(await panel(), null); assert.equal(await inTerminal(), true);
      await finger(p); await finger(await button("open"));
      assert.deepEqual(await opened(), [LOGIN]); assert.equal(await panel(), null);
      await finger(p); await finger(await button("close"));
      assert.equal(await panel(), null); assert.equal(await inTerminal(), true);
    }
    await size(1210, 834);
    step(`${kind}: moldura com o dedo em quatro tamanhos`);

    // Uma linha: abre direto. Login local: painel com o aviso.
    await show(["veja https://exemplo.com/x agora", LOCAL, "http://localhost:3000/"]);
    await click(await cell("exemplo.com/x"));
    assert.equal(await panel(), null); assert.deepEqual(await opened(), ["https://exemplo.com/x"]);
    await click(await cell("a.exemplo/o"));
    assert.deepEqual(await panel(), { url: LOCAL, note: "Termine este login no navegador do computador.", status: "" });
    assert.deepEqual(await opened(), []);
    if (kind === "http") await shot("login-local");
    // Só teclado: Tab percorre os três botões e volta; letras não chegam ao terminal.
    const before = typed();
    await press("x", 88, "x");
    await run("(() => { const d = new DataTransfer(); d.setData('text/plain', 'colado'); document.activeElement.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })); })()");
    const names: string[] = [];
    for (let i = 0; i < 4; i++) { await press("Tab", 9); names.push(await run("document.activeElement.dataset.link")); }
    assert.deepEqual(names, ["copy", "open", "close", "copy"]);
    await press("Tab", 9, undefined, 8);
    await press("Enter", 13, "\r");
    assert.equal(await panel(), null); assert.equal(await inTerminal(), true); assert.equal(typed(), before);
    await click(await cell("localhost:3000"));
    assert.equal((await panel())?.note, "Termine este login no navegador do computador.");
    await press("Escape", 27);
    step(`${kind}: uma linha abre direto, login local mostra o aviso, teclado`);

    // Link marcado pelo programa (OSC 8): texto diferente do endereço mostra o painel; igual, abre direto.
    await show(["\x1b]8;;https://exemplo.com/real\x07clique-aqui\x1b]8;;\x07", "\x1b]8;;https://exemplo.com/igual\x07https://exemplo.com/igual\x1b]8;;\x07", "\x1b]8;;javascript:alert(1)\x07ruim\x1b]8;;\x07"]);
    await click(await cell("clique-aqui"));
    assert.deepEqual([(await panel())?.url, await opened()], ["https://exemplo.com/real", []]);
    await press("Escape", 27);
    await click(await cell("exemplo.com/igual"));
    assert.deepEqual([await panel(), await opened()], [null, ["https://exemplo.com/igual"]]);
    await click(await cell("ruim"));
    assert.deepEqual([await panel(), await opened()], [null, []]);
    step(`${kind}: link marcado pelo programa`);

    // Botão direito e arrasto não acionam; `arquivo:linha` continua abrindo o editor.
    await show([`Abra ${LOGIN}`, "", "src/app.ts:12"]);
    const from = await cell("claude.ai/oauth");
    await click(from, "right"); assert.equal(await panel(), null);
    await cdp("Input.dispatchMouseEvent", { type: "mousePressed", x: from[0], y: from[1], button: "left", clickCount: 1 });
    await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x: from[0]! + 80, y: from[1], button: "left", buttons: 1 });
    await cdp("Input.dispatchMouseEvent", { type: "mouseReleased", x: from[0]! + 80, y: from[1], button: "left", clickCount: 1 });
    await pause(150); assert.equal(await panel(), null, "arrasto seleciona");
    await click(await cell("src/app.ts:12"));
    await until("!document.querySelector('#files').hidden");
    assert.equal(await panel(), null);
    await run("document.querySelector('#files-close').click()"); await pause(100);
    await copied();
    step(`${kind}: botão direito, arrasto e arquivo:linha`);
  }
  assert.equal(requests.some((r) => /claude\.ai|a\.exemplo|exemplo\.com/.test(r)), false, "o link não sai da página");
  assert.equal(await run("JSON.stringify({ ...localStorage, ...sessionStorage }).includes('claude.ai')"), false);
  assert.deepEqual(errors, []);
  console.log("Tudo certo. Fotos em artifacts/links/");
} finally {
  ws?.close();
  const gone = new Promise((r) => chrome.once("exit", r));
  chrome.kill();
  await Promise.race([gone, pause(5_000)]);
  const closed = srv.close();
  srv.http.closeAllConnections(); // conexão que o Chrome deixou aberta seguraria o fim da prova
  await closed;
  await pause(300);
  rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}
