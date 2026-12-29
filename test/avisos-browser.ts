/** Prova opcional: node test/avisos-browser.ts (Chrome instalado, perfil temporário, push simulado). */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { createServer as createTls } from "node:https";
import type { AddressInfo } from "node:net";
import { createECDH, createHash, randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { WebSocket } from "ws";
import { createAvisos } from "../src/avisos.ts";
import { createPushChannels } from "../src/push-channels.ts";
import { createServer } from "../src/server.ts";
import { FakePty } from "./helpers.ts";

const dir = mkdtempSync(join(tmpdir(), "termpad-avisos-chrome-"));
const artifacts = new URL("../artifacts/tp-avisos/", import.meta.url);
mkdirSync(artifacts, { recursive: true });
// Dois computadores de verdade, cada um com o próprio endereço HTTPS do Tailscale (certificado e nomes só desta prova).
const cert = join(dir, "cert.pem"), certKey = join(dir, "key.pem");
execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=rede.ts.net", "-keyout", certKey, "-out", cert], { stdio: "ignore" });
async function computer(name: string) {
  const stateDir = mkdtempSync(join(dir, `${name}-`));
  const sent: string[] = [];
  const asked: string[] = [];
  const fetchImpl = (async (u: string | URL | Request) => (sent.push(String(u)), new Response(null, { status: 201 }))) as typeof fetch;
  const channels = createPushChannels({ stateDir, projectDir: "/p", settingsFile: join(stateDir, "s.json"), mark: name, env: {}, fetchImpl });
  const avisos = createAvisos({ stateDir, name, channels });
  const srv = createServer({ token: "token-de-teste-1234567890", spawn: (c, r) => new FakePty(c, r), sessionTtlMs: 60_000, scrollbackChars: 1_000, channels, avisos });
  await new Promise<void>((r) => srv.http.listen(0, "127.0.0.1", r));
  const port = (srv.http.address() as AddressInfo).port;
  const tls = createTls({ cert: readFileSync(cert), key: readFileSync(certKey) }, (req, res) => {
    asked.push(req.url!);
    const up = request({ port, host: "127.0.0.1", path: req.url, method: req.method, headers: req.headers }, (r) => { res.writeHead(r.statusCode!, r.headers); r.pipe(res); });
    up.on("error", () => res.destroy());
    req.pipe(up);
  });
  await new Promise<void>((r) => tls.listen(0, "127.0.0.1", r));
  const origin = `https://${name.toLowerCase()}.rede.ts.net:${(tls.address() as AddressInfo).port}`;
  const close = async () => { tls.closeAllConnections(); tls.close(); await srv.close(); };
  return { avisos, channels, sent, asked, origin, close };
}
const mac = await computer("Mac"), linux = await computer("Linux"), windows = await computer("Windows");
const others = (...list: { origin: string; avisos: typeof mac.avisos }[]) => Buffer.from(JSON.stringify(list.map((c) => [c.origin, c.avisos.newCode().code]))).toString("base64url");
const ua = createECDH("prime256v1");
ua.generateKeys();
const keys = { p256dh: ua.getPublicKey().toString("base64url"), auth: randomBytes(16).toString("base64url") };
// O Chrome sem tela não fala com o serviço de push: só a inscrição é simulada (uma por pasta); o resto é real.
const fake = `(() => {
  Object.defineProperty(ServiceWorkerRegistration.prototype, "pushManager", { get() {
    const id = "push:" + new URL(this.scope).pathname;
    const make = (raw) => raw && { options: { applicationServerKey: new Uint8Array(JSON.parse(raw)).buffer }, unsubscribe: async () => (sessionStorage.removeItem(id), true),
      toJSON: () => ({ endpoint: "https://web.push.apple.com/prova" + new URL(this.scope).pathname, keys: ${JSON.stringify(keys)} }) };
    return { getSubscription: async () => make(sessionStorage.getItem(id)) || null,
      subscribe: async (o) => (sessionStorage.setItem(id, JSON.stringify([...o.applicationServerKey])), make(sessionStorage.getItem(id))) };
  } });
  Notification.requestPermission = async () => "granted"; Object.defineProperty(Notification, "permission", { get: () => "granted" });
  if (!sessionStorage.safari) Object.defineProperty(navigator, "standalone", { get: () => true }); })();`;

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
  const opened: string[] = []; // termpad://… que a tela tentou abrir
  sock.on("message", (m) => {
    const d = JSON.parse(String(m));
    if (d.id) waiting.get(d.id)?.(d.result);
    if (d.method === "Runtime.exceptionThrown") errors.push(d.params.exceptionDetails.exception?.description ?? "erro");
    if (d.method === "Page.frameRequestedNavigation" && d.params.url.startsWith("termpad:")) opened.push(d.params.url);
    if (d.method === "Log.entryAdded" && /Content Security/.test(d.params.entry.text)) errors.push(d.params.entry.text);
  });
  const cdp = (method: string, params: object = {}) => new Promise<any>((r) => { waiting.set(++n, r); sock.send(JSON.stringify({ id: n, method, params })); });
  const run = async (e: string) => (await cdp("Runtime.evaluate", { expression: e, awaitPromise: true, returnByValue: true })).result.value;
  const until = async (e: string) => { for (let i = 0; i < 100; i++) { if (await run(e)) return; await pause(50); } assert.fail(`${e}\n${await run("document.body.innerText")}\n${errors}`); };
  const tap = (label: string) => run(`[...document.querySelectorAll("button")].find((b) => b.textContent === ${JSON.stringify(label)} && b.offsetParent).click()`);
  const shot = async (name: string, width: number, height: number) => {
    await cdp("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: true });
    await pause(100);
    assert.equal(await run("document.documentElement.scrollWidth <= innerWidth"), true, `${name} cabe na largura`);
    writeFileSync(new URL(`${name}.png`, artifacts), Buffer.from((await cdp("Page.captureScreenshot")).data, "base64"));
  };
  for (const d of ["Page", "Runtime", "Log"]) await cdp(`${d}.enable`);
  await cdp("Page.addScriptToEvaluateOnNewDocument", { source: fake });

  const asks = (text: string) => until(`document.querySelector("#question").textContent.includes(${JSON.stringify(text)})`);
  const rows = `[...document.querySelectorAll("#systems li")].map((r) => r.querySelector(".name").firstChild.textContent + ":" + (r.querySelector("[role=switch]")?.getAttribute("aria-checked") ?? "")).join()`;
  const flip = (name: string) => run(`document.querySelector('[aria-label="Avisos do ${name}"]').click()`);

  // Primeira vez: um toque, dois computadores, um teste de cada vez.
  await cdp("Page.navigate", { url: `${mac.origin}/avisos/#p=${mac.avisos.newCode().code}&m=${others(linux)}` });
  await asks("Tudo pronto");
  await shot("guia-comeco", 1408, 970);
  await tap("Começar");
  await asks("Aviso do Mac enviado");
  assert.deepEqual([mac.sent.length, linux.sent.length], [1, 0], "um de cada vez");
  await tap("Não chegou");
  await asks("Central de Notificações");
  await tap("Pular");
  await asks("Aviso do Linux enviado");
  assert.deepEqual([mac.sent.length, linux.sent.length], [1, 1]);
  assert.notEqual(mac.sent[0], linux.sent[0], "cada computador tem a própria inscrição");
  await shot("guia-linux-ipad-11", 1408, 970);
  await tap("Sim");
  await asks("avisos configurados");
  await shot("guia-pronto", 1408, 970);
  await tap("Ver a lista");
  await until(`${rows} === "Mac:true,Linux:true"`);
  await shot("lista-ipad-11", 1408, 970);
  await shot("lista-estreita", 375, 700);

  // Liga e desliga um sem mexer no outro.
  await flip("Linux");
  await until(`${rows} === "Mac:true,Linux:false"`);
  assert.deepEqual([mac.channels.isSubscribed(mac.sent[0]!), linux.channels.isSubscribed(linux.sent[0]!)], [true, false]);
  await flip("Linux");
  await until(`${rows} === "Mac:true,Linux:true"`);

  // Reabrir o ícone (o link antigo continua no endereço) vai direto para a lista.
  mac.asked.length = 0;
  await cdp("Page.reload");
  await until(`${rows} === "Mac:true,Linux:true"`);
  for (let i = 0; i < 40 && !mac.asked.includes("/avisos-sw.js"); i++) await pause(50);
  assert.ok(mac.asked.includes("/avisos-sw.js"), "ao abrir, procura versão nova do recebedor de avisos");
  assert.equal(await run(`document.querySelector("#guide").hidden`), true);

  // Toque num aviso: a tela nasce com ?c= (ou recebe a mensagem, se já aberta), chama o app e deixa o botão à mão.
  const idOf = (origin: string) => createHash("sha256").update(origin).digest("hex").slice(0, 16);
  const box = `document.querySelector("#open").hidden ? "" : document.querySelector("#open-text").textContent + "|" + document.querySelector("#open-app").getAttribute("href")`;
  const fromNotice = async (name: string, origin: string) => {
    const link = `termpad://abrir?c=${idOf(origin)}`;
    await until(`(${box}) === ${JSON.stringify(`Aviso do ${name}|${link}`)}`);
    for (let i = 0; i < 40 && !opened.length; i++) await pause(50);
    assert.deepEqual(opened.splice(0), [link], "tenta abrir o app uma vez só");
  };
  await cdp("Page.navigate", { url: `${mac.origin}/avisos/?c=${idOf(linux.origin)}` });
  await fromNotice("Linux", linux.origin);
  assert.equal(await run("location.pathname + location.search"), "/avisos/", "reabrir o ícone depois não chama o app de novo");
  await until(`${rows} === "Mac:true,Linux:true"`); // sem o app instalado, a lista segue funcionando
  await shot("aviso-tocado", 1408, 970);
  await shot("aviso-tocado-estreito", 375, 700);
  await run(`navigator.serviceWorker.dispatchEvent(new MessageEvent("message", { data: { aviso: "${idOf(mac.origin)}" } }))`);
  await fromNotice("Mac", mac.origin);
  await cdp("Page.navigate", { url: `${mac.origin}/avisos/?c=${idOf("https://estranho.rede.ts.net")}` });
  await until(`${rows} === "Mac:true,Linux:true"`);
  assert.equal(await run(box), "", "computador que não está na lista não abre nada");
  assert.deepEqual(opened, []);

  // Computador novo entra pelo link colado; quem está fora do ar não trava os outros.
  await run(`document.querySelector("#code").value = "${windows.origin}/avisos/#p=${windows.avisos.newCode().code}"; document.querySelector("#access button").click()`);
  await asks("Tudo pronto");
  await tap("Começar");
  await asks("Aviso do Windows enviado");
  await tap("Sim");
  await asks("avisos configurados");
  await linux.close();
  await tap("Ver a lista");
  await until(`${rows} === "Mac:true,Linux:false,Windows:true" && document.body.innerText.includes("Fora do ar")`);
  await shot("um-fora-do-ar", 1408, 970);

  await run(`sessionStorage.safari = "1"`);
  await cdp("Page.reload");
  await until(`!document.querySelector("#steps").hidden && document.querySelectorAll("#steps li").length === 3`);
  await shot("safari-passos", 1408, 970);
  assert.deepEqual(errors, []);
  console.log("PASSOU: passo a passo com dois computadores, lista, liga/desliga, toque no aviso, computador novo, fora do ar e Safari");
} finally {
  ws?.close();
  chrome.kill();
  for (const c of [mac, linux, windows]) await c.close().catch(() => {});
  await pause(300);
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
