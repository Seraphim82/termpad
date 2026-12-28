/** Prova opcional: node test/avisos-browser.ts (Chrome instalado, perfil temporário, push simulado). */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { createECDH, randomBytes } from "node:crypto";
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
const sent: string[] = [];
const fetchImpl = (async (u: string | URL | Request) => (sent.push(String(u)), new Response(null, { status: 201 }))) as typeof fetch;
const channels = createPushChannels({ stateDir: dir, projectDir: "/p", settingsFile: join(dir, "s.json"), mark: "Mac", env: {}, fetchImpl });
const avisos = createAvisos({ stateDir: dir, name: "Mac", channels });
const srv = createServer({ token: "token-de-teste-1234567890", spawn: (c, r) => new FakePty(c, r), sessionTtlMs: 60_000, scrollbackChars: 1_000, channels, avisos });
await new Promise<void>((r) => srv.http.listen(0, "127.0.0.1", r));
const base = `http://localhost:${(srv.http.address() as AddressInfo).port}`;
const ua = createECDH("prime256v1");
ua.generateKeys();
const sub = { endpoint: "https://web.push.apple.com/prova", keys: { p256dh: ua.getPublicKey().toString("base64url"), auth: randomBytes(16).toString("base64url") } };
// O Chrome sem tela não fala com o serviço de push: só a inscrição é simulada; service worker e rotas são reais.
const fake = `(() => { let s = null; const sub = ${JSON.stringify(sub)};
  PushManager.prototype.getSubscription = async () => s;
  PushManager.prototype.subscribe = async (o) => (s = { options: o, endpoint: sub.endpoint, toJSON: () => sub, unsubscribe: async () => ((s = null), true) });
  Notification.requestPermission = async () => "granted"; Object.defineProperty(Notification, "permission", { get: () => "granted" });
  if (!sessionStorage.safari) Object.defineProperty(navigator, "standalone", { get: () => true }); })();`;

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
    if (d.method === "Log.entryAdded" && /Content Security/.test(d.params.entry.text)) errors.push(d.params.entry.text);
  });
  const cdp = (method: string, params: object = {}) => new Promise<any>((r) => { waiting.set(++n, r); sock.send(JSON.stringify({ id: n, method, params })); });
  const run = async (e: string) => (await cdp("Runtime.evaluate", { expression: e, awaitPromise: true, returnByValue: true })).result.value;
  const until = async (e: string) => { for (let i = 0; i < 100; i++) { if (await run(e)) return; await pause(50); } assert.fail(`${e}\n${await run("document.body.innerText")}\n${errors}`); };
  const tap = (label: string) => run(`[...document.querySelectorAll("button")].find((b) => b.textContent === ${JSON.stringify(label)}).click()`);
  const shot = async (name: string, width: number, height: number) => {
    await cdp("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: true });
    await pause(100);
    assert.equal(await run("document.documentElement.scrollWidth <= innerWidth"), true, `${name} cabe na largura`);
    writeFileSync(new URL(`${name}.png`, artifacts), Buffer.from((await cdp("Page.captureScreenshot")).data, "base64"));
  };
  for (const d of ["Page", "Runtime", "Log"]) await cdp(`${d}.enable`);
  await cdp("Page.addScriptToEvaluateOnNewDocument", { source: fake });

  await cdp("Page.navigate", { url: `${base}/avisos/#p=${avisos.newCode().code}` });
  await until(`document.querySelector(".name")?.textContent.startsWith("Mac")`);
  assert.equal(await run("localStorage.length"), 1, "só a chave de avisos");
  await tap("Ligar avisos");
  await until(`document.querySelector("#status").textContent.includes("aviso de teste")`);
  assert.deepEqual(sent, [sub.endpoint]);
  assert.equal(await run(`navigator.serviceWorker.getRegistrations().then((r) => r.map((x) => new URL(x.scope).pathname).join())`), "/avisos/s/aqui/");
  await shot("ligado-ipad-11", 1408, 970);
  await shot("ligado-estreito", 375, 700);
  await tap("Desligar");
  await until(`document.querySelector(".state").textContent === "Avisos desligados"`);
  assert.equal(channels.isSubscribed(sub.endpoint), false);
  await shot("desligado-ipad-11", 1408, 970);
  await cdp("Page.reload");
  await until(`document.querySelector(".name")?.textContent.startsWith("Mac")`);

  await run(`localStorage.clear()`);
  await cdp("Page.reload");
  await until(`!document.querySelector("#access").hidden && document.querySelector("#intro").textContent.includes("já foi usado")`);
  await shot("codigo-vencido", 1408, 970);
  await run(`document.querySelector("#code").value = "${base}/avisos/#p=${avisos.newCode().code}"; document.querySelector("#access button").click()`);
  await until(`document.querySelector(".name")?.textContent.startsWith("Mac")`);

  await run(`localStorage.clear(); sessionStorage.safari = "1"`);
  await cdp("Page.reload");
  await until(`!document.querySelector("#steps").hidden && document.querySelectorAll("#steps li").length === 3`);
  await shot("safari-passos", 1408, 970);
  assert.deepEqual(errors, []);
  console.log("PASSOU: conectar, ligar, testar, desligar, código vencido e passos no Safari");
} finally {
  ws?.close();
  chrome.kill();
  await srv.close();
  await pause(300);
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
