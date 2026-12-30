/** Ícone "TP Avisos": chave limitada (src/avisos.ts), rotas /api/avisos/*, tela e service worker. */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { createECDH, randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import vm from "node:vm";
import { createAvisos, HERE, MAX_ICONS } from "../src/avisos.ts";
import { createPushChannels } from "../src/push-channels.ts";
import { createServer } from "../src/server.ts";
import { resolveRoute } from "../src/static.ts";
import { FakePty } from "./helpers.ts";
// @ts-ignore: módulo JS do navegador, testado direto no Node.
import { avisosError, avisosStep, computerOrigin, invitesFrom, labelOf, loadState, sameKey, scopeOf, within } from "../public/avisos.js";

const TOKEN = "token-de-teste-1234567890";
const NOTIFY_KEY = "chave-de-aviso-abcdefghijkl";
const fakeSub = (n = randomBytes(6).toString("hex")) => {
  const ua = createECDH("prime256v1");
  ua.generateKeys();
  return { endpoint: `https://web.push.apple.com/${n}`, keys: { p256dh: ua.getPublicKey().toString("base64url"), auth: randomBytes(16).toString("base64url") } };
};

const dir = mkdtempSync(join(tmpdir(), "termpad-avisos-"));
const sent: string[] = [];
let pushStatus = 201;
const fetchImpl = (async (url: string | URL | Request) => {
  sent.push(String(url));
  return new Response(null, { status: pushStatus });
}) as typeof fetch;
const make = (stateDir: string) => {
  const channels = createPushChannels({ stateDir, projectDir: "/p", settingsFile: join(stateDir, "settings.json"), mark: "Mac", env: {}, fetchImpl });
  return { channels, avisos: createAvisos({ stateDir, name: "Mac", channels }) };
};
const { channels, avisos } = make(dir);
const base0 = { token: TOKEN, notifyKey: NOTIFY_KEY, spawn: (c: number, r: number) => new FakePty(c, r), sessionTtlMs: 60_000, scrollbackChars: 1_000 };
const srv = createServer({ ...base0, channels, avisos, pairingFile: join(dir, "pairing.json"), maxAuthFailuresPerMin: 200 } as Parameters<typeof createServer>[0]);
await new Promise<void>((r) => srv.http.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${(srv.http.address() as AddressInfo).port}`;
after(async () => {
  await srv.close();
  rmSync(dir, { recursive: true, force: true });
});
const call = (path: string, key: string | null, body?: unknown, method = body === undefined ? "GET" : "POST") =>
  fetch(base + path, { method, headers: { ...(key ? { Authorization: `Bearer ${key}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
const newKey = async () => {
  const { code } = (await (await call("/api/avisos/code", TOKEN, {})).json()) as { code: string };
  return ((await (await call("/api/avisos/pair", null, { code })).json()) as { key: string }).key;
};

test("o código do ícone vale uma vez e não dá o token do terminal", async () => {
  assert.equal((await call("/api/avisos/code", null, {})).status, 401);
  assert.equal((await call("/api/avisos/code", NOTIFY_KEY, {})).status, 401);
  const res = await call("/api/avisos/code", TOKEN, {});
  assert.equal(res.status, 201);
  const { code } = (await res.json()) as { code: string };
  assert.equal((await call("/api/pair", null, { code })).status, 401, "código do ícone não serve em /api/pair");
  const ok = await call("/api/avisos/pair", null, { code });
  const body = (await ok.json()) as Record<string, string>;
  assert.deepEqual(Object.keys(body), ["key"]);
  assert.notEqual(body.key, TOKEN);
  assert.equal((await call("/api/avisos/pair", null, { code })).status, 401, "segunda vez");
});

test("o código do QR do terminal não cria ícone", async () => {
  const { code } = (await (await call("/api/pair/new", TOKEN, {})).json()) as { code: string };
  assert.equal((await call("/api/avisos/pair", null, { code })).status, 401);
});

test("a chave do ícone só abre as rotas de avisos do ícone", async () => {
  const key = await newKey();
  assert.equal((await call("/api/avisos/systems", key)).status, 200);
  assert.equal((await call("/api/avisos/code", key, {})).status, 401, "não gera outro ícone");
  for (const [path, body] of [["/auth", {}], ["/api/sessions"], ["/api/push/config"], ["/api/push/test", {}], ["/api/pair/new", {}], ["/api/files/list"], ["/api/version"], ["/api/notify", { kind: "stop" }], ["/api/redeploy", {}]] as [string, unknown?][])
    assert.equal((await call(path, key, body)).status, 401, path);
  assert.equal((await call("/api/avisos/systems", "x".repeat(43))).status, 401);
  assert.equal((await call("/api/avisos/systems", null)).status, 401);
});

test("ligar, testar e desligar valem só para aquele ícone", async () => {
  const [a, b] = [await newKey(), await newKey()];
  const [sa, sb] = [fakeSub("a"), fakeSub("b")];
  const on = (await (await call("/api/avisos/on", a, { system: HERE, subscription: sa })).json()) as { systems: { name: string; on: boolean }[] };
  assert.equal(on.systems[0]!.name, "Mac");
  assert.equal(on.systems[0]!.on, true);
  await call("/api/avisos/on", b, { system: HERE, subscription: sb });
  sent.length = 0;
  assert.equal((await call("/api/avisos/test", a, { system: HERE })).status, 200);
  assert.deepEqual(sent, [sa.endpoint], "o teste não vai para os outros aparelhos");
  assert.equal((await call("/api/avisos/test", a, { system: HERE })).status, 429, "sem repetir em seguida");
  sent.length = 0;
  await channels.push("stop", "codex");
  assert.deepEqual(sent.sort(), [sa.endpoint, sb.endpoint], "aviso de verdade chega nos dois");
  assert.equal((await call("/api/avisos/off", a, { system: HERE })).status, 200);
  assert.equal(channels.isSubscribed(sa.endpoint), false);
  assert.equal(channels.isSubscribed(sb.endpoint), true);
  assert.equal((await call("/api/avisos/off", b, { system: HERE })).status, 200);
  assert.equal((await call("/api/avisos/test", b, { system: HERE })).status, 409, "desligado");
});

test("pedidos estranhos são recusados", async () => {
  const key = await newKey();
  assert.equal((await call("/api/avisos/on", key, { system: "outro", subscription: fakeSub() })).status, 404);
  assert.equal((await call("/api/avisos/on", key, { system: HERE, subscription: { endpoint: "https://exemplo.com/x" } })).status, 400);
  assert.equal((await call("/api/avisos/on", key, [], "POST")).status, 404);
  assert.equal((await call("/api/avisos/nada", key)).status, 404);
});

test("ícone apagado no iPad (410) aparece desligado", async () => {
  const s = mkdtempSync(join(tmpdir(), "termpad-avisos-"));
  try {
    const { avisos, channels } = make(s);
    const id = avisos.icon(avisos.redeem(avisos.newCode().code)!)!;
    assert.deepEqual(avisos.turnOn(id, HERE, fakeSub()), { ok: true });
    pushStatus = 410;
    await channels.push("stop");
    assert.equal(avisos.systems(id)[0]!.on, false);
    assert.deepEqual(await avisos.test(id, HERE), { ok: false, error: "off" });
  } finally {
    pushStatus = 201;
    rmSync(s, { recursive: true, force: true });
  }
});

test("trocar de inscrição tira a antiga; o ícone que passa do limite para de receber", () => {
  const s = mkdtempSync(join(tmpdir(), "termpad-avisos-"));
  try {
    const { avisos, channels } = make(s);
    const first = avisos.redeem(avisos.newCode().code)!;
    const id = avisos.icon(first)!;
    const [x, y] = [fakeSub(), fakeSub()];
    avisos.turnOn(id, HERE, x);
    avisos.turnOn(id, HERE, y);
    assert.equal(channels.isSubscribed(x.endpoint), false);
    for (let i = 0; i < MAX_ICONS; i++) avisos.redeem(avisos.newCode().code);
    assert.equal(avisos.icon(first), null);
    assert.equal(channels.isSubscribed(y.endpoint), false);
  } finally {
    rmSync(s, { recursive: true, force: true });
  }
});

test("avisos.json é 0600 e não guarda a chave", async () => {
  const key = await newKey();
  const file = join(dir, "avisos.json");
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.ok(!readFileSync(file, "utf8").includes(key));
});

test("sem o módulo as rotas dão 503; chave errada conta no limite de tentativas", async () => {
  const s = createServer({ ...base0, avisos, maxAuthFailuresPerMin: 3 } as Parameters<typeof createServer>[0]);
  const off = createServer({ ...base0 } as Parameters<typeof createServer>[0]);
  try {
    for (const x of [s, off]) await new Promise<void>((r) => x.http.listen(0, "127.0.0.1", r));
    const url = (x: typeof s) => `http://127.0.0.1:${(x.http.address() as AddressInfo).port}/api/avisos/`;
    assert.equal((await fetch(url(off) + "systems")).status, 503);
    for (let i = 0; i < 3; i++) assert.equal((await fetch(url(s) + "pair", { method: "POST", body: "{}" })).status, 401);
    assert.equal((await fetch(url(s) + "pair", { method: "POST", body: "{}" })).status, 429);
    assert.equal((await fetch(url(s) + "systems")).status, 429);
  } finally {
    await s.close();
    await off.close();
  }
});

test("a tela é servida em /avisos/, com manifesto próprio e sem o terminal", async () => {
  const html = await (await call("/avisos/", null)).text();
  assert.ok(!html.includes("__VERSION__"));
  assert.ok(!/app\.js|xterm/.test(html));
  assert.match(html, /src="\/avisos\.js\?v=/);
  for (const path of ["/avisos.js", "/avisos-sw.js"]) assert.equal((await call(path, null)).status, 200, path);
  for (const path of ["avisos.css", "manifest.webmanifest", "icon-180.png", "icon-512.png"])
    assert.equal((await call(`/avisos/${path}`, null)).status, 200, path);
  const m = JSON.parse(readFileSync(resolveRoute("/avisos/manifest.webmanifest")!.path, "utf8")) as Record<string, string>;
  assert.equal(m.scope, "/avisos/");
  assert.equal(m.name, "TP Avisos");
  // Sem start_url: o ícone abre o endereço em que foi criado, com o código do link.
  assert.equal(m.start_url, undefined);
});

const OWN = "https://mac.rede.ts.net";
const code = (c: string) => c.repeat(22);
const linkWith = (others: unknown) => `${OWN}/avisos/#p=${code("a")}&m=${Buffer.from(JSON.stringify(others)).toString("base64url")}`;

test("um link leva os convites de todos os computadores; o que é estranho fica de fora", () => {
  assert.deepEqual(invitesFrom(linkWith([["https://linux.rede.ts.net:8443", code("b")]]), OWN), [
    { origin: OWN, code: code("a") },
    { origin: "https://linux.rede.ts.net:8443", code: code("b") },
  ]);
  const bad = [["http://linux.rede.ts.net", code("b")], ["https://exemplo.com", code("b")], ["https://ts.net.exemplo.com", code("b")], ["https://x.ts.net", "curto"], [OWN, code("c")], null, "x"];
  assert.deepEqual(invitesFrom(linkWith(bad), OWN), [{ origin: OWN, code: code("a") }]);
  assert.equal(invitesFrom(linkWith(Array.from({ length: 40 }, (_, i) => [`https://m${i}.ts.net`, code("b")])), OWN).length, 12);
  // Link de outro computador, colado em "Adicionar computador".
  assert.deepEqual(invitesFrom(`https://win.rede.ts.net/avisos/#p=${code("w")}`, OWN), [{ origin: "https://win.rede.ts.net", code: code("w") }]);
  for (const x of ["", "abc", `${OWN}/#p=${code("a")}`, `${OWN}/avisos/`, `${OWN}/avisos/#t=${"t".repeat(32)}`]) assert.deepEqual(invitesFrom(x, OWN), [], x);
});

test("estado guardado, nomes e pastas dos computadores", async () => {
  const c = { origin: OWN, key: "k", name: "Linux", ready: true };
  assert.deepEqual(loadState(JSON.stringify({ used: "#p", computers: [c, c, { origin: "https://exemplo.com" }, null] }), OWN), { used: "#p", computers: [c] });
  assert.deepEqual(loadState("{estragado", OWN), { used: "", computers: [] });
  const d = { ...c, origin: "https://vps.rede.ts.net" };
  assert.equal(labelOf(c, [c]), "Linux");
  assert.equal(labelOf(c, [c, d]), "Linux (mac)");
  assert.equal(labelOf({ ...c, name: "" }, [c]), "mac");
  assert.equal(computerOrigin("https://vps.rede.ts.net/qualquer", OWN), d.origin);
  assert.match(await scopeOf(OWN), /^\/avisos\/s\/[0-9a-f]{16}\/$/);
  assert.notEqual(await scopeOf(OWN), await scopeOf(d.origin));
  assert.equal(avisosStep({ standalone: false, push: true }), "install");
  assert.equal(avisosStep({ standalone: true, push: false }), "unsupported");
  assert.equal(avisosStep({ standalone: true, push: true }), "icon");
  assert.equal(sameKey(new Uint8Array([1, 2]).buffer, new Uint8Array([1, 2])), true);
  assert.equal(sameKey(new Uint8Array([1, 3]).buffer, new Uint8Array([1, 2])), false);
  assert.equal(sameKey(null, new Uint8Array([1])), false);
  assert.match(avisosError(429), /segundos/);
});

test("outro computador do Tailscale só alcança as rotas do ícone", async () => {
  const other = "https://linux.rede.ts.net:8443";
  const ask = (path: string, origin: string, method = "OPTIONS", key?: string) =>
    fetch(base + path, { method, headers: { Origin: origin, ...(key ? { Authorization: `Bearer ${key}` } : {}) } });
  const pre = await ask("/api/avisos/on", other);
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get("access-control-allow-origin"), other);
  assert.match(pre.headers.get("access-control-allow-headers")!, /Authorization/);
  assert.equal(pre.headers.get("access-control-allow-credentials"), null);
  const ok = await ask("/api/avisos/systems", other, "GET", await newKey());
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get("access-control-allow-origin"), other);
  assert.equal((await ask("/api/avisos/systems", other, "GET")).status, 401, "sem chave continua fechado");
  for (const origin of ["https://exemplo.com", "http://linux.rede.ts.net", "https://ts.net.exemplo.com", "null"])
    assert.equal((await ask("/api/avisos/on", origin)).headers.get("access-control-allow-origin"), null, origin);
  for (const path of ["/api/avisos/code", "/api/sessions", "/api/push/config", "/auth", "/api/pair"])
    assert.equal((await ask(path, other)).headers.get("access-control-allow-origin"), null, path);
});

test("só a tela de avisos pode falar com outros computadores", async () => {
  const csp = async (path: string) => (await call(path, null)).headers.get("content-security-policy")!;
  assert.match(await csp("/avisos/"), /connect-src 'self' https:\/\/\*\.ts\.net:\*;/);
  assert.doesNotMatch(await csp("/avisos/"), /ws:/);
  assert.doesNotMatch(await csp("/"), /ts\.net/);
});

test("service worker: mostra o aviso e o toque abre a lista, nunca o terminal", async () => {
  const on: Record<string, (e: unknown) => void> = {};
  const shown: unknown[][] = [];
  const opened: string[] = [];
  let windows: { url: string; focus(): string }[] = [];
  const self = {
    addEventListener: (n: string, f: (e: unknown) => void) => (on[n] = f),
    skipWaiting() {},
    registration: { showNotification: (...a: unknown[]) => shown.push(a) },
    clients: { matchAll: async () => windows, openWindow: (u: string) => opened.push(u) },
  };
  vm.runInNewContext(readFileSync(resolveRoute("/avisos-sw.js")!.path, "utf8"), { self, URL });
  const waits: Promise<unknown>[] = [];
  const ev = (x: object) => ({ ...x, waitUntil: (p: Promise<unknown>) => waits.push(p) });
  on.push!(ev({ data: { json: () => ({ title: "Linux · Codex", body: "Terminou a tarefa.", tag: "termpad-codex-stop" }) } }));
  on.push!(ev({ data: { json: () => { throw new Error("x"); } } }));
  assert.equal(JSON.stringify(shown[0]), JSON.stringify(["Linux · Codex", { body: "Terminou a tarefa.", tag: "termpad-codex-stop" }]));
  assert.equal(shown[1]![0], "TP Avisos");
  on.notificationclick!(ev({ notification: { close() {} } }));
  await Promise.all(waits);
  assert.deepEqual(opened, ["/avisos/"]);
  let focused = 0;
  windows = [{ url: "https://mac/", focus: () => "terminal" }, { url: "https://mac/avisos/#p=x", focus: () => (focused++, "lista") }];
  on.notificationclick!(ev({ notification: { close() {} } }));
  await Promise.all(waits);
  assert.equal(focused, 1);
  assert.equal(opened.length, 1);
});

test("serviço de avisos que não responde vira erro com explicação, não tela presa", async () => {
  await assert.rejects(within(new Promise(() => {}), 10), { status: 504 });
  assert.equal(await within(Promise.resolve("ok"), 1_000), "ok");
  assert.match(avisosError(504), /tente de novo/);
});

test("o aviso de um computador não apaga o do outro", () => {
  const tagOf = (scope: string) => {
    const on: Record<string, (e: unknown) => void> = {};
    let tag = "";
    const self = {
      addEventListener: (n: string, f: (e: unknown) => void) => (on[n] = f),
      registration: { scope, showNotification: (_: string, o: { tag: string }) => (tag = o.tag) },
    };
    vm.runInNewContext(readFileSync(resolveRoute("/avisos-sw.js")!.path, "utf8"), { self, URL });
    on.push!({ data: { json: () => ({ title: "Mac · Claude", body: "Terminou a tarefa.", tag: "termpad-stop" }) }, waitUntil() {} });
    return tag;
  };
  const mac = tagOf("https://mac.rede.ts.net/avisos/s/aaaa/"), linux = tagOf("https://mac.rede.ts.net/avisos/s/bbbb/");
  assert.notEqual(mac, linux);
  assert.match(mac, /termpad-stop$/, "o mesmo computador ainda substitui o próprio aviso");
});
