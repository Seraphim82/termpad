/** Prova opcional: node test/start-browser.ts (Chrome instalado, perfil temporário). Página e servidor reais, shell falso:
 *  o que chega a `written` é exatamente o que o cartão "Como você quer trabalhar?" mandou ao terminal. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { WebSocket } from "ws";
import { createServer } from "../src/server.ts";
import type { StartOption } from "../src/start-options.ts";
import { createProject } from "../src/new-project.ts";
import { FakePty } from "./helpers.ts";

const TOKEN = "token-de-teste-cartao-1234567890";
const dir = mkdtempSync(join(tmpdir(), "termpad-cartao-chrome-"));
const artifacts = new URL("../artifacts/start/", import.meta.url);
mkdirSync(artifacts, { recursive: true });
const ptys: FakePty[] = [];
let idle = true;
let options: StartOption[] = [{ id: "codex", model: "gpt-6.1-sol", effort: "medium" }, { id: "claude" }, { id: "agy", model: "Gemini Carbon", effort: "Medium" }, { id: "opencode" }];
let wait = 0;
const srv = createServer({
  token: TOKEN, sessionTtlMs: 60_000, scrollbackChars: 1_000, filesDir: dir, processCwd: async () => dir, workspacesFile: join(dir, "w.json"),
  spawn: (c, r) => { const p = Object.assign(new FakePty(c, r), { pid: 9000 + ptys.length, process: "zsh" }); ptys.push(p); return p; },
  shellIdle: async () => idle,
  newProject: (n) => createProject({ base: dir, kit: new URL("../projeto", import.meta.url).pathname }, n),
  startOptions: async () => { await pause(wait); return options; },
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
  const press = async (key: string, code: number, text?: string) => {
    await cdp("Input.dispatchKeyEvent", { type: text ? "keyDown" : "rawKeyDown", key, code: key, windowsVirtualKeyCode: code, ...(text ? { text } : {}) });
    await cdp("Input.dispatchKeyEvent", { type: "keyUp", key, code: key, windowsVirtualKeyCode: code });
    await pause(80);
  };
  const enter = () => press("Enter", 13, "\r"), esc = () => press("Escape", 27), down = () => press("ArrowDown", 40), up = () => press("ArrowUp", 38);
  const tap = async (sel: string) => {
    const [x, y] = await run(`(() => { const r = ${sel}.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
    for (const type of ["mousePressed", "mouseReleased"]) await cdp("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });
    await pause(80);
  };
  const VISIBLE = "[...document.querySelectorAll('.start')].filter((e) => e.offsetParent)";
  const cards = () => run(`${VISIBLE}.length`) as Promise<number>;
  const shown = () => until(`${VISIBLE}.length === 1`);
  const on = () => run("document.querySelector('.pane.active .start-item.on .start-name')?.textContent") as Promise<string>;
  /** Só o que é tecla (o xterm também responde sozinho a consultas). */
  const typed = (i = ptys.length - 1) => ptys[i]!.written.join("");
  const newTab = () => run("document.querySelector('#tab-add').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true }))");
  const step = (s: string) => console.log(`ok  ${s}`);

  await cdp("Runtime.enable");
  await cdp("Page.enable");
  await cdp("Page.addScriptToEvaluateOnNewDocument", { source: `localStorage.setItem("termpad.token", ${JSON.stringify(TOKEN)}); localStorage.setItem("termpad.snippets.resume", "1"); localStorage.setItem("termpad.welcome", "done");` });
  await cdp("Emulation.setDeviceMetricsOverride", { width: 1210, height: 834, deviceScaleFactor: 1, mobile: true });
  await cdp("Page.navigate", { url: base });
  await until("document.querySelectorAll('.tab').length > 0");
  // As boas-vindas do Safari cobrem a primeira abertura: fecha, se estiver na tela.
  await run("document.querySelectorAll('[id*=welcome] button').forEach((b) => { if (/depois|fechar|agora não|continuar/i.test(b.textContent)) b.click(); })");
  await shown();
  assert.deepEqual(await run("[...document.querySelectorAll('.start-item')].map((b) => [...b.children].map((s) => s.textContent).join('|'))"),
    [">|1.|Codex|· gpt-6.1-sol · medium", "|2.|Claude Code|· padrão", "|3.|Antigravity|· Gemini Carbon · Medium", "|4.|OpenCode|· padrão", "|5.|Novo projeto|· a IA pergunta, você responde", "|6.|Só terminal|"]);
  assert.equal(await run("document.querySelector('.start-title').textContent"), "Como você quer trabalhar?  ~");
  for (const [name, width, height] of [["deitado", 1210, 834], ["em-pe", 834, 1210], ["com-teclado", 1210, 420], ["estreito", 400, 834]] as const) {
    await cdp("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: true });
    await pause(200);
    assert.equal(await run("(() => { const c = document.querySelector('.start'); return c.scrollWidth <= c.clientWidth && [...c.querySelectorAll('button')].every((b) => b.scrollWidth <= b.clientWidth && b.clientHeight >= 24); })()"), true, `cabe: ${name}`);
    writeFileSync(new URL(`${name}.png`, artifacts), Buffer.from((await cdp("Page.captureScreenshot")).data, "base64"));
  }
  await cdp("Emulation.setDeviceMetricsOverride", { width: 1210, height: 834, deviceScaleFactor: 1, mobile: true });
  // Como texto do terminal: a mesma letra e o mesmo tamanho das linhas do xterm, sem caixa.
  assert.deepEqual(await run("(() => { const a = getComputedStyle(document.querySelector('.start-item')), b = getComputedStyle(document.querySelector('.pane.active .xterm-rows')); return [a.fontFamily === b.fontFamily, a.fontSize === b.fontSize, a.borderTopWidth]; })()"), [true, true, "0px"]);
  assert.equal(await run("new Set([...document.querySelectorAll('.start-item')].map((b) => getComputedStyle(b).color)).size"), 6, "uma cor para cada linha");
  step("primeira aba: cartão certo e cabendo em quatro tamanhos");

  await run("document.querySelector('.pane.active textarea').focus()");
  await down(); assert.equal(await on(), "Claude Code");
  await up(); await up(); assert.equal(await on(), "Só terminal");
  await down(); await down();
  assert.equal(typed(), "", "as setas não vazam para o shell");
  await enter();
  assert.equal(typed(), "claude\r"); assert.equal(await cards(), 0);
  await press("l", 76, "l"); assert.equal(typed(), "claude\rl", "depois do cartão o teclado é do terminal");
  step("setas e Enter");

  await newTab(); await shown();
  await press("9", 57, "9"); assert.equal(await cards(), 1); assert.equal(typed(), "");
  await press("1", 49, "1"); assert.equal(typed(), "codex\r");
  step("número");

  await newTab(); await shown(); await esc();
  assert.equal(await cards(), 0); assert.equal(typed(), "");
  await newTab(); await shown(); await tap("document.querySelector('.pane.active .start-item:last-of-type')");
  assert.equal(await cards(), 0); assert.equal(typed(), "");
  step("Esc e Só terminal não mandam nada");

  await newTab(); await shown(); await tap("document.querySelectorAll('.pane.active .start-item')[2]");
  assert.equal(typed(), "agy\r");
  assert.equal(await run("document.activeElement === document.querySelector('.pane.active textarea')"), true, "foco no terminal");
  step("toque");

  await newTab(); await shown(); await press("p", 80, "p"); await press("w", 87, "w");
  assert.equal(await cards(), 0); assert.equal(typed(), "pw");
  step("começar a digitar tira o cartão sem perder letra");

  wait = 600;
  await newTab(); await pause(250); await press("p", 80, "p"); await pause(900);
  assert.equal(await cards(), 0); assert.equal(typed(), "p");
  wait = 0;
  step("digitou antes de o cartão chegar: ele não aparece");

  // Dividir com uma aba só na tela cria a parceira: o cartão sai na metade dela, com o foco na outra.
  await run("(async () => { for (const s of (await (await fetch('/api/sessions', { headers: { Authorization: 'Bearer ' + localStorage.getItem('termpad.token') } })).json()).sessions.slice(1)) await fetch('/api/sessions/' + s.id, { method: 'DELETE', headers: { Authorization: 'Bearer ' + localStorage.getItem('termpad.token') } }); })()");
  await cdp("Page.reload"); await until("document.querySelectorAll('.tab').length === 1"); await pause(1_200);
  assert.equal(await cards(), 0, "há um 'l' escrito na linha desde o primeiro passo: a pergunta não entra por cima");
  await run("document.querySelector('#split-btn, [id*=split]').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0 }))");
  await shown();
  assert.equal(await run("document.querySelectorAll('.pane.active .start').length"), 0);
  writeFileSync(new URL("dividida.png", artifacts), Buffer.from((await cdp("Page.captureScreenshot")).data, "base64"));
  await tap("document.querySelectorAll('.start-item')[1]");
  assert.equal(typed(), "claude\r"); assert.equal(await cards(), 0);
  assert.equal(await run("document.activeElement === document.querySelector('.pane.active textarea')"), true);
  step("tela dividida: o cartão vale para a metade dele");

  // Novo projeto: nome com acento, pasta criada e comando no shell; repetido avisa e deixa corrigir.
  await newTab(); await shown(); await press("5", 53, "5");
  const NAME = "document.querySelector('.start-ask input')";
  assert.equal(await run(`document.activeElement === ${NAME}`), true);
  await cdp("Input.insertText", { text: "Loja da Avó" }); await pause(80);
  writeFileSync(new URL("novo-projeto.png", artifacts), Buffer.from((await cdp("Page.captureScreenshot")).data, "base64"));
  await enter(); await until("!document.querySelector('.start')");
  await pause(100);
  assert.equal(typed(), `cd ${dir}/Projetos/loja-da-avo && claude --model haiku "/novo-projeto" && test -f ${dir}/Projetos/loja-da-avo/PROJETO.md && claude "/montar-operacao"; test -d ${dir}/Projetos/loja-da-avo || cd\r`);
  assert.ok(existsSync(join(dir, "Projetos/loja-da-avo/.claude/skills/grilling/SKILL.md")));
  await newTab(); await shown(); await press("5", 53, "5");
  await cdp("Input.insertText", { text: "loja da avo" }); await enter();
  await until("document.querySelector('.start-note')?.textContent.includes('Já existe')");
  await esc(); assert.equal(await run("document.querySelectorAll('.start-item').length"), 6); await esc();
  assert.equal(typed(), "");
  step("novo projeto");

  // Sozinha: saiu da IA, com a tela cheia de texto. O terminal sobe e a pergunta fica abaixo do prompt.
  const pty = ptys.at(-1)! as FakePty & { process: string };
  pty.process = "claude"; pty.emit("texto da IA\r\n".repeat(80)); await pause(3_500);
  assert.equal(await cards(), 0);
  pty.process = "zsh"; pty.emit("tchau\r\nana@mac ~ % "); await shown(); await pause(700);
  assert.deepEqual(await run(`(() => {
    const p = document.querySelector('.pane.active'), s = p.querySelector('.start').getBoundingClientRect(), h = p.querySelector('.xterm-screen').getBoundingClientRect();
    const rows = [...p.querySelectorAll('.xterm-rows > div')], prompt = rows.find((r) => r.textContent.includes('ana@mac'));
    return [Math.abs(prompt.getBoundingClientRect().bottom - s.top) < 3, s.bottom <= h.bottom + 1, rows.some((r) => r.textContent.includes('tchau'))];
  })()`), [true, true, true], "logo abaixo do prompt, dentro da tela, sem esconder a despedida da IA");
  writeFileSync(new URL("saiu-da-ia.png", artifacts), Buffer.from((await cdp("Page.captureScreenshot")).data, "base64"));
  await press("1", 49, "1"); assert.equal(typed(), "codex\r");
  step("saiu da IA: pergunta sozinha, abaixo do prompt");

  // App aberto de novo: pergunta só na aba ativa e só com o shell parado.
  await run("Object.assign(window, { __x: 1 })");
  await cdp("Page.reload"); await until("window.__x === undefined && document.querySelectorAll('.tab').length === 4"); await shown();
  assert.equal(await run("document.querySelectorAll('.start').length"), 1);
  await esc();
  // As outras abas paradas perguntam na primeira vez em que são mostradas, e só nela.
  const go = async (i: number) => { await tap(`document.querySelectorAll('.tab')[${i}]`); await pause(1_000); };
  await go(1); assert.equal(await cards(), 1, "aba parada pergunta ao ser tocada"); await esc();
  await go(2); assert.equal(await cards(), 1); await esc();
  await go(1); assert.equal(await cards(), 0, "ir e voltar não repete");
  await go(0); assert.equal(await cards(), 0, "a aba com texto na linha não pergunta");
  // Passou depressa por uma aba: a pergunta não se perde nem aparece na errada.
  await run("Object.assign(window, { __x: 1 })");
  await cdp("Page.reload"); await until("window.__x === undefined && document.querySelectorAll('.tab').length === 4"); await pause(1_200);
  assert.equal(await cards(), 0, "aberto na aba com texto");
  await tap("document.querySelectorAll('.tab')[1]"); await tap("document.querySelectorAll('.tab')[2]"); await pause(1_000);
  assert.equal(await cards(), 1); await esc();
  await go(1); assert.equal(await cards(), 1); await esc();
  await go(3); await esc();
  step("app aberto: cada aba parada pergunta uma vez, ao ser mostrada");

  // ⌘R de um app já instalado: só troca a âncora, com o mesmo token. Fora do app, nada muda.
  const anchor = `Object.assign(window, { __x: 1 }); location.hash = "#t=${TOKEN}"`;
  await run(anchor); await pause(500);
  assert.equal(await run("window.__x"), 1);
  const native = await cdp("Page.addScriptToEvaluateOnNewDocument", { source: "window.webkit = { messageHandlers: { termpadNotify: { postMessage() {} } } };" });
  await cdp("Page.reload"); await until("window.__x === undefined && document.querySelectorAll('.tab').length === 4");
  await run(anchor); await until("window.__x === undefined && document.querySelectorAll('.tab').length === 4"); await shown();
  assert.equal(await run("location.hash"), "");
  await esc();
  await cdp("Page.removeScriptToEvaluateOnNewDocument", native);
  await run("Object.assign(window, { __x: 1 })");
  await cdp("Page.reload"); await until("window.__x === undefined && document.querySelectorAll('.tab').length === 4"); await shown(); await esc();
  step("⌘R do app: recarrega e pergunta");

  // Rede ruim ao abrir: a consulta falha duas vezes e a pergunta ainda aparece.
  const early = await cdp("Page.addScriptToEvaluateOnNewDocument", { source: `{ const real = window.fetch; let fails = 2; window.fetch = (u, i) => String(u).startsWith("/api/start") && fails-- > 0 ? Promise.reject(new TypeError("Load failed")) : real(u, i); }` });
  await run("Object.assign(window, { __x: 1 })");
  await cdp("Page.reload"); await until("window.__x === undefined && document.querySelectorAll('.tab').length === 4"); await shown();
  await esc();
  await cdp("Page.removeScriptToEvaluateOnNewDocument", early);
  step("rede falhou ao abrir: tenta de novo e pergunta");

  // O app carrega a página de outro computador escondida: a pergunta espera a tela aparecer.
  const veil = await cdp("Page.addScriptToEvaluateOnNewDocument", { source: `{ let h = true; window.__show = () => { h = false; document.dispatchEvent(new Event("visibilitychange")); }; Object.defineProperty(document, "hidden", { get: () => h }); Object.defineProperty(document, "visibilityState", { get: () => (h ? "hidden" : "visible") }); }` });
  await run("Object.assign(window, { __x: 1 })");
  await cdp("Page.reload"); await until("window.__x === undefined && document.querySelectorAll('.tab').length === 4"); await pause(1200);
  assert.equal(await run("document.querySelectorAll('.start').length"), 0);
  await run("window.__show()"); await shown();
  await esc();
  await cdp("Page.removeScriptToEvaluateOnNewDocument", veil);
  await run("Object.assign(window, { __x: 1 })");
  await cdp("Page.reload"); await until("window.__x === undefined && document.querySelectorAll('.tab').length === 4"); await shown(); await esc();
  step("carregou escondida: pergunta quando a tela aparece");
  idle = false;

  const before = ptys.length;
  await cdp("Page.reload"); await until("document.querySelectorAll('.tab').length === 4"); await pause(600);
  assert.equal(await run("document.querySelectorAll('.start').length"), 0); assert.equal(ptys.length, before);
  step("app aberto com programa rodando: não pergunta");

  // O servidor reiniciou: nenhuma sessão ficou viva e o shell novo ainda está abrindo (idle = false).
  for (const p of ptys) p.exit(0);
  await pause(200);
  await run("Object.assign(window, { __x: 1 })");
  await cdp("Page.reload"); await until("window.__x === undefined && document.querySelectorAll('.tab').length === 1"); await shown();
  assert.equal(ptys.length, before + 1); assert.equal(typed(), "");
  await esc();
  step("servidor reiniciou: a primeira aba também pergunta");

  options = [];
  await newTab(); await pause(500); assert.equal(await cards(), 0);
  step("sem IA: sem cartão");
  assert.deepEqual(errors, []);
  console.log("Tudo certo. Fotos em artifacts/start/");
} finally {
  ws?.close();
  chrome.kill();
  await srv.close();
  await pause(300);
  rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}
