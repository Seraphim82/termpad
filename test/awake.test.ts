/** Item 18: tela ligada enquanto uma IA trabalha — regra pura (public/awake.js) e garantias da tela e do app. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
// @ts-ignore: módulo JS do navegador, testado direto no Node.
import { AWAKE_IDLE_MS, AWAKE_TICK_MS, awakeMode, awakeNote, awakeReason, createScreenKeeper } from "../public/awake.js";
import { ROUTES } from "../src/static.ts";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const app = read("public/app.js");
const html = read("public/index.html");
const swift = read("ios/Termpad/TerminalWebView.swift");
const config = read("ios/Termpad/ConnectionConfig.swift");

const NOW = 1_000_000_000;
const ok = { on: true, mode: "native", visible: true, connected: true, states: [null, "running"], lastInput: NOW, now: NOW };
const tick = () => new Promise((r) => setImmediate(r));

/** Trava falsa: conta pedidos e solturas; `hold` segura a resposta até você resolver. */
function fakeScreen() {
  const s = { asked: 0, released: 0, renewed: 0, refuse: false, wait: null as Promise<void> | null, systemRelease: () => {} };
  const acquire = async () => {
    s.asked++;
    if (s.wait) await s.wait;
    if (s.refuse) throw new Error("NotAllowedError");
    return {
      release: async () => { s.released++; },
      renew: () => { s.renewed++; },
      addEventListener: (_: "release", fn: () => void) => { s.systemRelease = fn; },
    };
  };
  return { s, acquire };
}

test("a tela só fica ligada com tudo certo; cada condição sozinha já a solta", () => {
  assert.equal(awakeReason(ok), "keep");
  assert.equal(awakeReason({ ...ok, mode: "web", states: ["permission"] }), "keep");
  assert.equal(awakeReason({ ...ok, on: false }), "off");
  assert.equal(awakeReason({ ...ok, visible: false }), "hidden");
  assert.equal(awakeReason({ ...ok, connected: false }), "offline");
  for (const states of [[], [null], ["waiting"], ["done"], ["waiting", "done", null], ["outro"]]) {
    assert.equal(awakeReason({ ...ok, states }), "no-agent", JSON.stringify(states));
  }
  for (const mode of ["old-app", "insecure", "unsupported"]) assert.equal(awakeReason({ ...ok, mode }), "blocked");
});

test("30 minutos sem toque: 1 ms antes ainda segura, no limite solta", () => {
  assert.equal(AWAKE_IDLE_MS, 30 * 60_000);
  assert.equal(awakeReason({ ...ok, now: NOW + AWAKE_IDLE_MS - 1 }), "keep");
  assert.equal(awakeReason({ ...ok, now: NOW + AWAKE_IDLE_MS }), "idle");
});

test("como cada aparelho segura a tela, e a explicação quando não dá", () => {
  const env = { isNativeApp: false, hasChannel: false, secureContext: true, hasWakeLock: true };
  assert.equal(awakeMode(env), "web");
  assert.equal(awakeMode({ ...env, secureContext: false, hasWakeLock: false }), "insecure");
  assert.equal(awakeMode({ ...env, hasWakeLock: false }), "unsupported");
  assert.equal(awakeMode({ ...env, isNativeApp: true }), "old-app");
  assert.equal(awakeMode({ ...env, isNativeApp: true, hasChannel: true, secureContext: false }), "native");
  const lock = { held: false, refused: false };
  assert.match(awakeNote("blocked", "old-app", lock), /Reinstale/);
  assert.match(awakeNote("blocked", "insecure", lock), /HTTPS/);
  assert.match(awakeNote("keep", "web", { held: true, refused: false }), /ligada agora/);
  assert.match(awakeNote("keep", "web", { held: false, refused: true }), /recusou/);
  assert.match(awakeNote("no-agent", "web", lock), /Nenhuma IA/);
  assert.equal(awakeNote("off", "web", lock), "");
});

test("segura uma vez só, renova enquanto vale e solta uma vez só", async () => {
  const { s, acquire } = fakeScreen();
  const k = createScreenKeeper(acquire, () => {});
  await k.set(true);
  await k.set(true);
  assert.deepEqual([k.held, s.asked, s.renewed], [true, 1, 1]);
  await k.set(false);
  await k.set(false);
  assert.deepEqual([k.held, s.asked, s.released], [false, 1, 1]);
});

test("a IA terminou (ou você saiu) antes de a resposta chegar: solta na hora", async () => {
  const { s, acquire } = fakeScreen();
  let go = () => {};
  s.wait = new Promise<void>((r) => { go = r; });
  const k = createScreenKeeper(acquire, () => {});
  const first = k.set(true);
  await k.set(true);
  await k.set(false);
  go();
  await first;
  assert.deepEqual([k.held, s.asked, s.released], [false, 1, 1]);
});

test("pedido recusado não quebra nada e a próxima tentativa funciona", async () => {
  const { s, acquire } = fakeScreen();
  s.refuse = true;
  let changes = 0;
  const k = createScreenKeeper(acquire, () => { changes++; });
  await k.set(true);
  assert.deepEqual([k.held, k.refused, k.authorized], [false, true, false]);
  assert.ok(changes > 0, "a tela mostra a recusa");
  s.refuse = false;
  await k.set(true, true);
  assert.deepEqual([k.held, k.refused], [true, false]);
});

test("Safari: um toque sem IA rodando só garante a permissão (pede e solta), uma vez", async () => {
  const { s, acquire } = fakeScreen();
  const k = createScreenKeeper(acquire, () => {});
  await k.set(false);
  assert.equal(s.asked, 0, "sem toque, não pede");
  await k.set(false, true);
  await tick();
  assert.deepEqual([k.held, k.authorized, s.asked, s.released], [false, true, 1, 1]);
  await k.set(false, true);
  assert.equal(s.asked, 1);
});

test("o aparelho soltou sozinho: deixa de contar como ligada e pede de novo", async () => {
  const { s, acquire } = fakeScreen();
  const k = createScreenKeeper(acquire, () => {});
  await k.set(true);
  s.systemRelease();
  assert.equal(k.held, false);
  await k.set(true);
  assert.deepEqual([k.held, s.asked], [true, 2]);
});

test("tela: desligado de início, reage a estado, conexão e saída, e nada vai para o terminal", () => {
  assert.match(ROUTES["/awake.js"]!.type, /javascript/);
  assert.match(html, /<input type="checkbox" id="awake-toggle"/);
  assert.match(app, /on: store\.get\(STORE\.awake\) === "1"/);
  const section = app.slice(app.indexOf("// === Tela ligada enquanto uma IA trabalha (item 18) ==="), app.indexOf("// === fim da tela ligada ==="));
  assert.ok(section.length > 1000);
  assert.ok(!section.includes("innerHTML"));
  assert.ok(!/\bsend\(|apiFetch\(/.test(section));
  assert.match(app.slice(app.indexOf("function updateAgents("), app.indexOf("function markAgentsSeen(")), /syncAwake\(\);/);
  assert.match(app.slice(app.indexOf("function syncConnIndicator("), app.indexOf("function setTabStatus(")), /syncAwake\(\);/);
  assert.match(app, /"visibilitychange", \(\) => \{\s*reportVisibility\(\);\s*if [^\n]*awake\.lastInput = Date\.now\(\);\s*syncAwake\(\);/);
});

test("app nativo: canal com origem conferida, solta ao navegar ou fechar, e vence se a página não renovar", () => {
  assert.match(swift, /userContentController\.add\(context\.coordinator, name: "termpadAwake"\)/);
  assert.match(swift, /removeScriptMessageHandler\(forName: "termpadAwake"\)\s*coordinator\.setAwake\(false\)/);
  const handler = swift.slice(swift.indexOf('if message.name == "termpadAwake"'), swift.indexOf('if message.name == "termpadCopy"'));
  assert.match(handler, /ConnectionConfig\.awakeFromPageMessage\(/);
  assert.match(handler, /isMainFrame: message\.frameInfo\.isMainFrame/);
  assert.match(handler, /originHost: origin\.host/);
  assert.match(swift, /didStartProvisionalNavigation navigation: WKNavigation!\) \{\s*setAwake\(false\)/);
  const seconds = Number(/static let pageAwakeSeconds: UInt64 = (\d+)/.exec(config)![1]);
  assert.ok(seconds * 1000 >= AWAKE_TICK_MS * 3, "duas renovações perdidas não apagam a tela");
});
