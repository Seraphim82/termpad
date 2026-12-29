/** Prova opcional: node test/avisos-painel-browser.ts (Chrome instalado, perfil temporário, push simulado).
 *  Página e servidor reais; a ponte do app é falsa e só conta as notificações locais. */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createECDH, randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer as createTls } from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { WebSocket } from "ws";
import { createAvisos, HERE } from "../src/avisos.ts";
import { createPushChannels } from "../src/push-channels.ts";
import { createServer } from "../src/server.ts";
import { FakePty } from "./helpers.ts";

const TOKEN = "token-de-teste-painel-1234567890", KEY = "chave-de-aviso-painel-abcdef";
const dir = mkdtempSync(join(tmpdir(), "termpad-painel-chrome-"));
const artifacts = new URL("../artifacts/avisos-painel/", import.meta.url);
mkdirSync(artifacts, { recursive: true });
const sent: string[] = [];
const fetchImpl = (async (u: string | URL | Request) => (sent.push(String(u)), new Response(null, { status: 201 }))) as typeof fetch;
const channels = createPushChannels({ stateDir: dir, projectDir: "/p", settingsFile: join(dir, "s.json"), mark: "Linux", env: {}, fetchImpl });
channels.installHooks(); // só no arquivo de mentira desta prova
const avisos = createAvisos({ stateDir: dir, name: "Linux", channels });
const srv = createServer({ token: TOKEN, notifyKey: KEY, spawn: (c, r) => new FakePty(c, r), sessionTtlMs: 60_000, scrollbackChars: 1_000, channels, avisos, push: (k, a) => channels.push(k, a) });
await new Promise<void>((r) => srv.http.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${(srv.http.address() as AddressInfo).port}`;
// A mesma página por HTTPS, como no iPad (certificado só desta prova).
const cert = join(dir, "cert.pem"), certKey = join(dir, "key.pem");
execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=rede.ts.net", "-keyout", certKey, "-out", cert], { stdio: "ignore" });
const tls = createTls({ cert: readFileSync(cert), key: readFileSync(certKey) }, (req, res) => void srv.http.emit("request", req, res));
tls.on("upgrade", (...a) => void srv.http.emit("upgrade", ...a));
await new Promise<void>((r) => tls.listen(0, "127.0.0.1", r));
const secure = `https://linux.rede.ts.net:${(tls.address() as AddressInfo).port}`;
function newIcon(name: string) {
  const ua = createECDH("prime256v1");
  ua.generateKeys();
  const key = avisos.icon(avisos.redeem(avisos.newCode().code)!)!;
  const endpoint = `https://web.push.apple.com/${name}`;
  avisos.turnOn(key, HERE, { endpoint, keys: { p256dh: ua.getPublicKey().toString("base64url"), auth: randomBytes(16).toString("base64url") } });
  return { endpoint, key, id: avisos.icons()[0]!.id };
}
const chrome = spawn("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", ["--headless=new", "--disable-gpu", "--no-first-run", "--remote-debugging-port=0", "--ignore-certificate-errors", "--host-resolver-rules=MAP *.rede.ts.net 127.0.0.1", `--user-data-dir=${join(dir, "chrome")}`, "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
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
  const run = async (e: string) => (await cdp("Runtime.evaluate", { expression: e, awaitPromise: true, returnByValue: true })).result.value;
  const text = () => run("document.querySelector('#push-panel').hidden ? '' : document.querySelector('#push-panel-text').textContent") as Promise<string>;
  const until = async (e: string) => { for (let i = 0; i < 120; i++) { if (await run(e)) return; await pause(50); } assert.fail(`${e}\npainel: ${await text()}\n${errors}`); };
  const shows = (part: string) => until(`!document.querySelector('#push-panel').hidden && document.querySelector('#push-panel-text').textContent.includes(${JSON.stringify(part)})`);
  const labels = () => run("[...document.querySelectorAll('#push-panel-actions button')].map((b) => b.textContent)") as Promise<string[]>;
  const tap = async (label: string) => {
    assert.ok((await labels()).includes(label), `botão ${label}: ${await labels()}`);
    // onPress escuta o toque; as ações com gesto escutam o clique.
    await run(`(() => { const b = [...document.querySelectorAll('#push-panel-actions button')].find((x) => x.textContent === ${JSON.stringify(label)});
      const r = b.getBoundingClientRect(); window.__at = [r.x + r.width / 2, r.y + r.height / 2]; })()`);
    const [x, y] = await run("window.__at");
    for (const type of ["mousePressed", "mouseReleased"]) await cdp("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });
  };
  const bell = () => run("document.querySelector('#notify-btn').click()");
  const shot = async (name: string) => {
    for (const [kind, width, height] of [["deitado", 1210, 834], ["em-pe", 834, 1210]] as const) {
      await cdp("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: true });
      await pause(150);
      assert.equal(await run("(() => { const p = document.querySelector('#push-panel'); return p.scrollHeight <= innerHeight && p.scrollWidth <= innerWidth; })()"), true, `${name} cabe ${kind}`);
      assert.deepEqual(await run("[...document.querySelectorAll('#push-panel-actions button')].filter((b) => b.scrollHeight > b.clientHeight || b.scrollWidth > b.clientWidth).map((b) => b.textContent)"), [], `${name} ${kind}: texto dentro dos botões`);
      writeFileSync(new URL(`${name}-${kind}.png`, artifacts), Buffer.from((await cdp("Page.captureScreenshot")).data, "base64"));
    }
  };
  /** Aviso de verdade pelo servidor, com a página "fora da tela". Devolve quantas notificações locais o app mostrou. */
  const notice = async (agent: string) => {
    await run("window.__local = []; Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' }); document.dispatchEvent(new Event('visibilitychange'))");
    await pause(150);
    sent.length = 0;
    const session = srv.sessions.list()[0]!.id;
    const r = await fetch(`${base}/api/notify`, { method: "POST", headers: { Authorization: `Bearer ${KEY}` }, body: JSON.stringify({ session, kind: "stop", agent }) });
    assert.ok(r.ok, String(r.status));
    await pause(400);
    const local = (await run("window.__local.length")) as number;
    await run("delete document.hidden; delete document.visibilityState; document.dispatchEvent(new Event('visibilitychange'))");
    await pause(200);
    return { local, push: [...sent] };
  };
  await cdp("Runtime.enable");
  await cdp("Page.enable");
  await cdp("Page.addScriptToEvaluateOnNewDocument", { source: `
    window.__local = []; window.__settings = [];
    if (!location.search.includes("safari")) window.webkit = { messageHandlers: { termpadNotify: { postMessage(m) { window.__local.push(m); } }, termpadSettings: { postMessage(m) { window.__settings.push(m); } } } };
    localStorage.setItem("termpad.token", ${JSON.stringify(TOKEN)}); localStorage.setItem("termpad.native.notice", "1"); localStorage.setItem("termpad.snippets.resume", "1");` });
  await cdp("Emulation.setDeviceMetricsOverride", { width: 1210, height: 834, deviceScaleFactor: 1, mobile: true });
  await cdp("Page.navigate", { url: base });
  await until("document.querySelectorAll('.tab').length > 0 && document.querySelector('#notify-btn')?.title.includes('desligados')");

  // 1. Nada ligado: o 🔔 oferece o TP Avisos, nunca o ícone antigo.
  await bell(); await shows("TP Avisos: desligado");
  assert.ok(!(await labels()).some((l) => /Criar ícone|Preparar ícone/.test(l)));
  await shot("desligado");
  await tap("Configurar TP Avisos"); await shows("Configurar avisos no Safari");
  assert.match(await text(), /sem HTTPS/);
  await shot("configurar");
  await tap("Entendi");

  assert.deepEqual(await run("window.__settings"), [], "sem HTTPS, só explica");

  // Por HTTPS, o mesmo botão abre Configurar servidor no app, com um pedido só.
  await cdp("Page.navigate", { url: secure });
  await until("location.protocol === 'https:' && document.querySelectorAll('.tab').length > 0 && document.querySelector('#notify-btn')?.title.includes('desligados')");
  await bell(); await shows("Já tem o ícone TP Avisos?");
  await tap("Configurar TP Avisos");
  await until("window.__settings.length > 0 && document.querySelector('#push-panel').hidden");
  assert.deepEqual(await run("window.__settings"), [true]);
  await cdp("Page.navigate", { url: base });
  await until("location.protocol === 'http:' && document.querySelectorAll('.tab').length > 0 && document.querySelector('#notify-btn')?.title.includes('desligados')");

  // 2. Dois ícones ligados; sem confirmar, o app continua avisando.
  const ipad = newIcon("ipad"), iphone = newIcon("iphone");
  assert.equal((await notice("claude")).local, 1, "sem confirmar, avisa");
  await bell(); await shows("falta confirmar");
  sent.length = 0;
  await tap("Confirmar TP Avisos"); await shows("Chegou neste iPad?");
  assert.deepEqual(sent, [iphone.endpoint]);
  await shot("confirmar");
  await tap("Não chegou"); await until("true"); await pause(300);
  assert.deepEqual(sent, [iphone.endpoint, ipad.endpoint], "o não passa para o outro ícone");
  await shows("Chegou neste iPad?");
  await tap("Sim, chegou aqui"); await shows("TP Avisos: ligado neste iPad");
  assert.equal(await run("localStorage.getItem('termpad.avisos.here')"), ipad.id);
  assert.match(await run("document.querySelector('#notify-btn').textContent"), /🔔/);
  await shot("ligado");
  await tap("Fechar");

  // 3. Confirmado: só o TP Avisos avisa.
  const one = await notice("codex");
  assert.equal(one.local, 0, "o app não repete");
  assert.equal(one.push.length, 2);

  // 4. Os dois canais: explica a repetição e não desliga nada sozinho.
  channels.enableNtfy();
  await bell(); await shows("cada aviso chega duas vezes");
  await shot("dois-canais");
  await tap("Desligar ntfy"); await shows("ntfy: desligado");
  assert.equal(channels.config().ntfy.enabled, false);

  // Ícone antigo ainda inscrito: aparece com explicação e sai pelo próprio painel.
  const ua = createECDH("prime256v1");
  ua.generateKeys();
  channels.subscribe({ endpoint: "https://web.push.apple.com/antigo", keys: { p256dh: ua.getPublicKey().toString("base64url"), auth: randomBytes(16).toString("base64url") } });
  channels.enableNtfy();
  await tap("Fechar"); await bell(); await shows("Ícone antigo (termpad): ligado em 1 aparelho");
  await shot("tres-canais");
  await tap("Desligar ícone antigo"); await shows("Ícone antigo desligado");
  assert.equal(channels.endpoints().length, 2, "os dois do TP Avisos continuam");
  await tap("Desligar ntfy"); await shows("ntfy: desligado");

  // 5. Desligado pelo 🔔: o app volta a avisar.
  await tap("Desligar TP Avisos"); await shows("TP Avisos desligado neste computador");
  assert.equal(channels.isSubscribed(ipad.endpoint), false);
  assert.equal(channels.isSubscribed(iphone.endpoint), true, "o outro aparelho segue ligado");
  await tap("Fechar");
  const again = await notice("agy");
  assert.equal(again.local, 1, "volta a avisar");
  assert.deepEqual(again.push, [iphone.endpoint]);

  // Religado pelo próprio 🔔, mesmo com outro aparelho ligado: sem abrir o TP Avisos nem confirmar de novo.
  await bell(); await shows("TP Avisos: desligado neste iPad");
  assert.ok(!(await labels()).includes("Confirmar TP Avisos"));
  await shot("religar");
  sent.length = 0;
  await tap("Ligar TP Avisos"); await shows("TP Avisos: ligado neste iPad");
  assert.deepEqual(sent, [ipad.endpoint], "só o teste deste iPad");
  await tap("Fechar");
  assert.equal((await notice("gemini")).local, 0, "volta a chegar um só");

  // 6. No Safari, o 🔔 leva à tela do TP Avisos com o código próprio dela.
  await run("localStorage.setItem('termpad.welcome.install', '1')");
  await cdp("Page.navigate", { url: `${base}/?safari=1` });
  await until("document.querySelectorAll('.tab').length > 0 && !document.querySelector('#notify-btn').hidden");
  await bell(); await shows("Toque em Continuar");
  await tap("Continuar");
  await until("location.pathname === '/avisos/' && /^#p=[A-Za-z0-9_-]{22}$/.test(location.hash)");
  assert.deepEqual(errors, []);
  console.log("PASSOU: painel do 🔔 com a página e o servidor reais; um aviso só com o ícone confirmado, volta a avisar ao desligar, dois aparelhos, dois canais e Safari. Zero push real.");
} finally {
  ws?.close();
  chrome.kill();
  tls.closeAllConnections();
  tls.close();
  await srv.close();
  await pause(300);
  rmSync(dir, { recursive: true, force: true });
}
