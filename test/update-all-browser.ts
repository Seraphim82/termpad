/** Prova opcional: node test/update-all-browser.ts (Chrome instalado, perfil temporário). Página real, atualização falsa. */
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

const TOKEN = "token-de-teste-atualizar-1234567890";
const dir = mkdtempSync(join(tmpdir(), "termpad-atualizar-chrome-"));
const artifacts = new URL("../artifacts/atualizar-tudo/", import.meta.url);
mkdirSync(artifacts, { recursive: true });
let starts = 0;
let result: { message: string; finishedAt: number } | null = null;
const srv = createServer({
  token: TOKEN, sessionTtlMs: 60_000, scrollbackChars: 1_000, filesDir: dir, processCwd: async () => dir, workspacesFile: join(dir, "w.json"),
  spawn: (c, r) => Object.assign(new FakePty(c, r), { pid: 9000, process: "zsh" }),
  updateAll: { start: async () => { starts++; return { started: true }; }, takeResult: () => { const r = result; result = null; return r; } },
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
  const run = async (e: string) => (await cdp("Runtime.evaluate", { expression: e, awaitPromise: true, returnByValue: true }))?.result?.value;
  const until = async (e: string) => { for (let i = 0; i < 160; i++) { if (await run(e)) return; await pause(50); } assert.fail(`${e}\n${errors}`); };
  const tap = async (label: string) => {
    const [x, y] = await run(`(() => { const r = [...document.querySelectorAll(".update-all-dialog button")].find((b) => b.textContent === ${JSON.stringify(label)}).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
    await cdp("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
    await cdp("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await pause(120);
  };
  const photo = async (name: string) => { await pause(200); writeFileSync(new URL(`${name}.png`, artifacts), Buffer.from((await cdp("Page.captureScreenshot")).data, "base64")); };
  const text = `(document.querySelector(".update-all-dialog p")?.textContent ?? "")`;
  const step = (s: string) => console.log(`ok  ${s}`);

  await cdp("Runtime.enable");
  await cdp("Page.enable");
  await cdp("Page.addScriptToEvaluateOnNewDocument", { source: `localStorage.setItem("termpad.token", ${JSON.stringify(TOKEN)}); localStorage.setItem("termpad.welcome", "done");` });
  await cdp("Emulation.setDeviceMetricsOverride", { width: 1210, height: 834, deviceScaleFactor: 2, mobile: true });
  await cdp("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  await cdp("Page.navigate", { url: base });
  await until(`document.readyState === "complete" && !!window.termpadBridge && document.querySelector("#login").hidden`);
  await pause(400);

  await run(`window.termpadBridge.updateAll()`);
  await until(`${text}.includes("As abas vão fechar")`);
  await photo("pergunta-deitado");
  await cdp("Emulation.setDeviceMetricsOverride", { width: 375, height: 834, deviceScaleFactor: 2, mobile: true });
  assert.ok(await run(`[...document.querySelectorAll(".update-all-dialog, .update-all-dialog button")].every((e) => { const r = e.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.height >= 40; })`), "cabe na tela estreita, com alvo de toque");
  await photo("pergunta-estreita");
  await cdp("Emulation.setDeviceMetricsOverride", { width: 1210, height: 834, deviceScaleFactor: 2, mobile: true });
  await tap("Cancelar");
  assert.deepEqual([starts, await run(`!!document.querySelector(".update-all-dialog")`)], [0, false]);
  step("menu Ajuda abre a pergunta; cancelar não atualiza");

  await run(`window.termpadBridge.updateAll()`);
  await until(`!!document.querySelector(".update-all-dialog")`);
  await tap("Atualizar agora");
  await until(`${text}.includes("Atualizando")`);
  assert.equal(starts, 1);
  const waiting1 = `(() => { const b = document.querySelectorAll(".update-all-dialog button"); return b.length === 1 && b[0].disabled && b[0].textContent === "Carregando…"; })()`;
  assert.ok(await run(waiting1), "botão apagado enquanto atualiza");
  await tap("Carregando…");
  assert.ok(await run(waiting1), "tocar no botão apagado não fecha");
  await photo("carregando");
  step("confirmar com o dedo pede uma vez só, e o botão espera apagado");

  await run("window.__antes = 1");
  await cdp("Page.reload");
  await until(`window.__antes === undefined && ${waiting1}`);
  step("recarregar no meio volta para a espera");
  result = { message: "Servidor atualizado, na mesma tela.", finishedAt: Date.now() };
  await pause(4_000);
  assert.ok(await run(waiting1), "resultado rápido não faz o cartão piscar");
  await until(`${text}.includes("na mesma tela")`);
  assert.equal(await run(`document.querySelectorAll(".update-all-dialog").length`), 1);
  await tap("Fechar");
  assert.equal(await run(`document.querySelectorAll(".update-all-dialog").length`), 0);
  step("o resultado troca o cartão de espera sozinho");

  // Resultado já entregue pelo servidor, e a pessoa recarrega durante o tempo de leitura: ele não se perde.
  const reload = async () => { await run("window.__antes = 1"); await cdp("Page.reload"); await until(`window.__antes === undefined && !!window.termpadBridge && document.querySelector("#login").hidden`); };
  await run(`window.termpadBridge.updateAll()`);
  await until(`!!document.querySelector(".update-all-dialog")`);
  await tap("Atualizar agora");
  await until(waiting1);
  result = { message: "Resultado que não pode sumir.", finishedAt: Date.now() };
  for (let i = 0; i < 60 && result; i++) await pause(50);
  assert.equal(result, null, "o servidor já entregou");
  assert.ok(await run(waiting1), "ainda no tempo de leitura");
  await reload();
  await until(`${text}.includes("não pode sumir")`);
  await tap("Fechar");
  await reload(); await pause(600);
  assert.equal(await run(`document.querySelectorAll(".update-all-dialog").length`), 0, "fechado, não volta");
  step("recarregar durante a leitura não perde o resultado, e fechado ele não volta");

  // Resposta do pedido atrasada, com o resultado já pronto: um cartão de cada vez, e o resultado no fim.
  await run(`(() => { const real = window.fetch; window.fetch = async (u, i) => { const r = await real(u, i); if (u === "/api/update-all") { window.__pedido = 1; await new Promise((ok) => { window.__solta = ok; }); } return r; }; })()`);
  await run(`window.termpadBridge.updateAll()`);
  await until(`!!document.querySelector(".update-all-dialog")`);
  await tap("Atualizar agora");
  await until("window.__pedido === 1");
  result = { message: "Chegou na hora certa.", finishedAt: Date.now() };
  await run(`document.dispatchEvent(new Event("visibilitychange"))`); await pause(400);
  assert.ok(result, "sem cartão na tela, ninguém busca o resultado");
  await run("window.__solta()");
  await until(waiting1);
  await until(`${text}.includes("na hora certa")`);
  assert.equal(await run(`document.querySelectorAll(".update-all-dialog").length`), 1);
  await tap("Fechar");
  step("resposta atrasada não abre dois cartões");

  // Outra tela ficou com o resultado: a consulta de 1 s para quando o botão libera.
  await reload();
  await run(`(() => { const real = window.setTimeout; window.setTimeout = (f, ms, ...a) => real(f, ms === 20000 ? 1500 : ms, ...a); const f = window.fetch; window.__n = 0; window.fetch = (u, i) => { if (u === "/api/update-all/result") window.__n++; return f(u, i); }; })()`);
  await run(`window.termpadBridge.updateAll()`);
  await until(`!!document.querySelector(".update-all-dialog")`);
  await tap("Atualizar agora");
  await until(`${text}.includes("Pode fechar")`);
  await run(`localStorage.removeItem("termpad-update-pending"); window.__n = 0`);
  await pause(2_500);
  assert.equal(await run("window.__n"), 0);
  await tap("Fechar");
  step("consulta rápida tem prazo");
  await run(`localStorage.setItem("termpad-update-pending", String(Date.now()))`);

  result = { message: "Servidor atualizado. Tudo certo: app reinstalado.", finishedAt: Date.now() };
  await cdp("Page.reload");
  await until(`${text}.includes("Tudo certo")`);
  await photo("resultado");
  await tap("Fechar");
  assert.equal(await run(`localStorage.getItem("termpad-update-pending")`), null);
  step("ao reconectar, mostra o resultado uma vez e para de consultar");
  assert.deepEqual(errors, []);
  console.log("Tudo certo. Fotos em artifacts/atualizar-tudo/");
} finally {
  ws?.close();
  chrome.kill();
  await new Promise((r) => (chrome.exitCode === null && chrome.signalCode === null ? chrome.once("exit", r) : r(0)));
  srv.close();
  rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}
process.exit(0);
