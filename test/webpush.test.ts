/** Web Push (src/webpush.ts), canais do 🔔 (src/push-channels.ts), rotas /api/push/* e service worker. */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createECDH, randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import vm from "node:vm";
import {
  addSubscription,
  buildPushRequest,
  encryptPayload,
  isAllowedPushEndpoint,
  isValidSubscription,
  loadOrCreateVapidKeys,
  loadSubscriptions,
  MAX_SUBSCRIPTIONS,
  removeSubscription,
  sendWebPush,
  vapidAuthorization,
  vapidKeysFrom,
  verifyVapidJwt,
} from "../src/webpush.ts";
import { createPushChannels } from "../src/push-channels.ts";
import { createServer } from "../src/server.ts";
import { FakePty } from "./helpers.ts";
// @ts-ignore: módulo JS do navegador, testado direto no Node.
import { base64UrlToBytes, hasNativeBridge, pushMode } from "../public/keys.js";

const b = (s: string) => Buffer.from(s, "base64url");
const tmp = () => mkdtempSync(join(tmpdir(), "termpad-webpush-"));

function fakeSub(endpoint = `https://web.push.apple.com/${randomBytes(8).toString("hex")}`) {
  const ua = createECDH("prime256v1");
  ua.generateKeys();
  return { endpoint, keys: { p256dh: ua.getPublicKey().toString("base64url"), auth: randomBytes(16).toString("base64url") } };
}

test("criptografia idêntica byte a byte ao exemplo oficial do RFC 8291 (Apêndice A)", () => {
  const as = createECDH("prime256v1");
  as.setPrivateKey(b("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw"));
  const out = encryptPayload(
    Buffer.from("When I grow up, I want to be a watermelon"),
    {
      endpoint: "https://web.push.apple.com/x",
      keys: {
        p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
        auth: "BTBZMqHH6r4Tts7J_aSIgg",
      },
    },
    { asKeys: as, salt: b("DGv6ra1nlYgDCS1FRnbzlw") },
  );
  assert.equal(
    out.toString("base64url"),
    "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
  );
});

test("VAPID: chaves 0600 reaproveitadas, JWT ES256 válido por 12 h para a origem do serviço", () => {
  const dir = tmp();
  try {
    const file = join(dir, "vapid.json");
    const k = loadOrCreateVapidKeys(file);
    assert.equal(statSync(file).mode & 0o777, 0o600);
    assert.deepEqual(loadOrCreateVapidKeys(file), k, "não troca a chave (as inscrições dependem dela)");
    writeFileSync(file, "lixo");
    assert.notDeepEqual(loadOrCreateVapidKeys(file), k, "arquivo corrompido: gera chave nova");

    const auth = vapidAuthorization("https://web.push.apple.com/abc", k, "https://github.com/Seraphim82/termpad", 1_000);
    const m = /^vapid t=([^,]+), k=(.+)$/.exec(auth)!;
    const claims = JSON.parse(b(m[1]!.split(".")[1]!).toString());
    assert.deepEqual(claims, { aud: "https://web.push.apple.com", exp: 1_000 + 12 * 3600, sub: "https://github.com/Seraphim82/termpad" });
    assert.equal(verifyVapidJwt(m[1]!, m[2]!), true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("só serviços de push conhecidos e inscrições bem formadas", () => {
  assert.equal(isAllowedPushEndpoint("https://web.push.apple.com/x"), true);
  assert.equal(isAllowedPushEndpoint("https://fcm.googleapis.com/fcm/send/x"), true);
  for (const bad of [
    "http://web.push.apple.com/x",
    "https://evil.com/x",
    "https://web.push.apple.com.evil.com/x",
    "https://127.0.0.1/x",
    "https://web.push.apple.com:8443/x",
    "https://u:p@web.push.apple.com/x",
    "não é url",
  ]) {
    assert.equal(isAllowedPushEndpoint(bad), false, bad);
  }
  const s = fakeSub();
  assert.equal(isValidSubscription(s), true);
  assert.equal(isValidSubscription({ ...s, keys: { ...s.keys, auth: "curto" } }), false);
  assert.equal(isValidSubscription({ ...s, endpoint: "https://evil.com/x" }), false);
  assert.equal(isValidSubscription({ ...s, endpoint: `https://web.push.apple.com/${"a".repeat(3000)}` }), false);
  assert.equal(isValidSubscription(null), false);
});

test("lista de inscrições: 0600, sem duplicar o mesmo aparelho, no máximo 10, remove", () => {
  const dir = tmp();
  try {
    const file = join(dir, "push-subscriptions.json");
    const a = fakeSub("https://web.push.apple.com/a");
    assert.equal(addSubscription(file, a), 1);
    assert.equal(addSubscription(file, { ...a, keys: fakeSub().keys }), 1, "mesmo endpoint = mesmo aparelho");
    assert.equal(statSync(file).mode & 0o777, 0o600);
    for (let i = 0; i < 15; i++) addSubscription(file, fakeSub());
    assert.equal(loadSubscriptions(file).length, MAX_SUBSCRIPTIONS);
    const last = loadSubscriptions(file).at(-1)!;
    assert.equal(removeSubscription(file, last.endpoint), true);
    assert.equal(removeSubscription(file, last.endpoint), false);
    writeFileSync(file, JSON.stringify([{ endpoint: "https://evil.com/x", keys: {} }, ...loadSubscriptions(file)]));
    assert.equal(loadSubscriptions(file).length, MAX_SUBSCRIPTIONS - 1, "entradas inválidas são ignoradas");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("envio: texto fixo cifrado, cabeçalhos do padrão; 410 remove a inscrição; erro não lança", async () => {
  const dir = tmp();
  try {
    const keysFile = join(dir, "vapid.json");
    const subsFile = join(dir, "push-subscriptions.json");
    const ok = fakeSub("https://web.push.apple.com/ok");
    const gone = fakeSub("https://web.push.apple.com/gone");
    const boom = fakeSub("https://web.push.apple.com/boom");
    for (const s of [ok, gone, boom]) addSubscription(subsFile, s);
    const calls: { url: string; headers: Record<string, string>; body: Uint8Array }[] = [];
    const fakeFetch = (async (url: string, init: RequestInit) => {
      calls.push({ url, headers: init.headers as Record<string, string>, body: init.body as Uint8Array });
      if (url.endsWith("/gone")) return new Response("", { status: 410 });
      if (url.endsWith("/boom")) throw new Error("rede caiu");
      return new Response("", { status: 201 });
    }) as unknown as typeof fetch;
    const errors: string[] = [];
    const r = await sendWebPush({ kind: "permission", keysFile, subscriptionsFile: subsFile, fetchImpl: fakeFetch, onError: (m) => errors.push(m) });
    assert.deepEqual(r, { sent: 1, removed: 1, failed: 1 });
    assert.deepEqual(loadSubscriptions(subsFile).map((s) => s.endpoint).sort(), [boom.endpoint, ok.endpoint].sort());
    const h = calls[0]!.headers;
    assert.equal(h["Content-Encoding"], "aes128gcm");
    assert.equal(h.Urgency, "high");
    assert.match(h.Authorization!, /^vapid t=.+, k=.+$/);
    assert.ok(!Buffer.from(calls[0]!.body).includes(Buffer.from("aprovação")), "mensagem nunca vai em texto claro");
    assert.ok(errors.every((e) => !e.includes("/boom")), "log não leva o endereço completo da inscrição");

    const req = buildPushRequest(ok, "stop", loadOrCreateVapidKeys(keysFile));
    assert.equal(req.headers.Urgency, "normal");
    assert.equal(req.url, ok.endpoint);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("pushMode: PWA usa Web Push, app nativo usa ntfy, Safari comum pede a Tela de Início", () => {
  const base = { isNativeApp: false, standalone: true, secureContext: true, hasServiceWorker: true, hasPushManager: true };
  assert.equal(pushMode(base), "webpush");
  assert.equal(pushMode({ ...base, isNativeApp: true }), "ntfy");
  assert.equal(pushMode({ ...base, standalone: false, hasPushManager: false }), "install");
  assert.equal(pushMode({ ...base, secureContext: false }), "unsupported", "sem HTTPS não há Web Push");
  assert.equal(pushMode({ ...base, hasPushManager: false }), "unsupported");
  assert.deepEqual([...base64UrlToBytes("AQID_-8")], [1, 2, 3, 255, 239]);
});

test("service worker: mostra o aviso com limites e volta ao termpad ao tocar", async () => {
  const code = readFileSync(new URL("../public/sw.js", import.meta.url), "utf8");
  const listeners: Record<string, (e: any) => void> = {};
  const shown: { title: string; opts: any }[] = [];
  const opened: string[] = [];
  const sandbox = {
    self: {
      addEventListener: (t: string, f: (e: any) => void) => (listeners[t] = f),
      skipWaiting: () => {},
      clients: { claim: async () => {}, matchAll: async () => [], openWindow: async (u: string) => opened.push(u) },
      registration: { showNotification: async (title: string, opts: any) => shown.push({ title, opts }) },
      location: { origin: "https://mac.tail.ts.net" },
    },
    URL,
  };
  vm.runInNewContext(code, sandbox);
  const fire = async (type: string, event: any) => {
    const waits: Promise<unknown>[] = [];
    listeners[type]!({ ...event, waitUntil: (p: Promise<unknown>) => waits.push(p) });
    await Promise.all(waits);
  };
  await fire("push", { data: { json: () => ({ title: "termpad", body: "Claude terminou uma tarefa.", tag: "termpad-stop" }) } });
  await fire("push", { data: { json: () => ({ title: "x".repeat(500), body: 42, tag: "<script>" }) } });
  await fire("push", { data: { json: () => { throw new Error("não é json"); } } });
  // Objetos criados dentro do vm são de outro "realm": compara pelo conteúdo.
  const plain = JSON.parse(JSON.stringify(shown));
  assert.deepEqual(plain[0], { title: "termpad", opts: { body: "Claude terminou uma tarefa.", tag: "termpad-stop" } });
  assert.equal(plain[1].title.length, 60);
  assert.deepEqual(plain[1].opts, { body: "Novo aviso do termpad.", tag: "termpad" });
  assert.equal(shown[2]!.title, "termpad");
  let closed = false;
  await fire("notificationclick", { notification: { close: () => (closed = true) } });
  assert.equal(closed, true);
  assert.deepEqual(opened, ["/"]);
});

// ---------------------------------------------------------------- rotas /api/push/*

const TOKEN = "token-de-teste-1234567890";
const NOTIFY_KEY = "chave-de-aviso-abcdefghijkl";
const stateDir = tmp();
const claudeDir = join(stateDir, "claude");
mkdirSync(claudeDir);
const settingsFile = join(claudeDir, "settings.json");
writeFileSync(settingsFile, JSON.stringify({ model: "opus", hooks: { Stop: [{ hooks: [{ type: "command", command: "say pronto" }] }] } }));
const sentTo: string[] = [];
const channels = createPushChannels({
  stateDir,
  projectDir: "/Users/dev/termpad",
  settingsFile,
  env: {},
  fetchImpl: (async (url: string) => {
    sentTo.push(new URL(url).hostname);
    return new Response("", { status: 201 });
  }) as unknown as typeof fetch,
});
const srv = createServer({
  token: TOKEN,
  notifyKey: NOTIFY_KEY,
  channels,
  push: (k) => channels.push(k),
  spawn: (c, r) => new FakePty(c, r),
  sessionTtlMs: 60_000,
  scrollbackChars: 1_000,
});
await new Promise<void>((r) => srv.http.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${(srv.http.address() as AddressInfo).port}`;
after(async () => {
  await srv.close();
  rmSync(stateDir, { recursive: true, force: true });
});

const api = (path: string, method = "GET", body?: unknown, auth = TOKEN) =>
  fetch(`${base}/api/push/${path}`, {
    method,
    headers: { Authorization: `Bearer ${auth}`, ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

test("/api/push/* exige o token principal (a chave de avisos dos shells não serve)", async () => {
  assert.equal((await api("config", "GET", undefined, "errado")).status, 401);
  assert.equal((await api("config", "GET", undefined, NOTIFY_KEY)).status, 401);
  assert.equal((await api("hooks", "POST", undefined, NOTIFY_KEY)).status, 401, "shell não liga hooks sozinho");
  assert.equal((await api("nada")).status, 404);
});

test("🔔 no PWA: config, inscrição, teste, desinscrição", async () => {
  const cfg = await (await api("config")).json();
  assert.equal(b(cfg.vapidPublicKey).length, 65);
  assert.equal(cfg.webPushDevices, 0);
  assert.equal(cfg.hooksInstalled, false);
  assert.deepEqual(cfg.ntfy, { enabled: false, topic: null, server: "https://ntfy.sh" });

  assert.equal((await api("subscribe", "POST", { endpoint: "https://evil.com/x", keys: {} })).status, 400);
  const sub = fakeSub();
  const res = await api("subscribe", "POST", sub);
  assert.equal(res.status, 201);
  assert.deepEqual(await res.json(), { devices: 1 });
  assert.equal(statSync(join(stateDir, "push-subscriptions.json")).mode & 0o777, 0o600);

  sentTo.length = 0;
  assert.deepEqual(await (await api("test", "POST")).json(), { webPush: 1, ntfy: "disabled" });
  assert.deepEqual(sentTo, ["web.push.apple.com"]);
  assert.equal((await api("test", "POST")).status, 429, "teste também tem limite anti-spam");

  assert.deepEqual(await (await api("unsubscribe", "POST", { endpoint: sub.endpoint })).json(), { removed: true });
  assert.equal((await (await api("config")).json()).webPushDevices, 0);
});

test("🔔 liga os hooks do Claude Code preservando o que existia (com backup)", async () => {
  // codex: false — sem pasta do Codex neste "Mac", nada é criado lá.
  assert.deepEqual(await (await api("hooks", "POST")).json(), { changed: true, codex: false });
  const s = JSON.parse(readFileSync(settingsFile, "utf8"));
  assert.equal(s.model, "opus");
  assert.equal(s.hooks.Stop.length, 2);
  assert.equal(s.hooks.Stop[0].hooks[0].command, "say pronto");
  assert.match(s.hooks.Notification[0].hooks[0].command, /claude-hook\.ts waiting$/);
  assert.match(s.hooks.PermissionRequest[0].hooks[0].command, /claude-hook\.ts approve$/);
  assert.equal((await (await api("config")).json()).hooksInstalled, true);
  assert.deepEqual(await (await api("hooks", "POST")).json(), { changed: false, codex: false }, "não duplica");

  writeFileSync(settingsFile, "{ isto não é json");
  const bad = await api("hooks", "POST");
  assert.equal(bad.status, 409);
  assert.equal(readFileSync(settingsFile, "utf8"), "{ isto não é json", "arquivo estranho não é tocado");
});

test("🔔 no app nativo: liga/desliga o canal do ntfy", async () => {
  const on = await (await api("ntfy", "POST")).json();
  assert.match(on.topic, /^termpad-[a-z2-9]{4}(-[a-z2-9]{4}){3}$/);
  assert.equal((await (await api("ntfy", "POST")).json()).topic, on.topic, "religar mantém o canal já assinado");
  const cfg = await (await api("config")).json();
  assert.deepEqual(cfg.ntfy, { enabled: true, topic: on.topic, server: "https://ntfy.sh" });
  assert.deepEqual(await (await api("ntfy", "DELETE")).json(), { disabled: true });
  assert.equal((await (await api("config")).json()).ntfy.enabled, false);
});

test("aviso do Claude vai pelo Web Push quando ninguém está olhando a aba", async () => {
  addSubscription(join(stateDir, "push-subscriptions.json"), fakeSub());
  sentTo.length = 0;
  const res = await fetch(`${base}/api/notify`, {
    method: "POST",
    headers: { Authorization: `Bearer ${NOTIFY_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ kind: "permission" }),
  });
  assert.deepEqual(await res.json(), { delivered: 0, push: true });
  for (let i = 0; i < 100 && sentTo.length === 0; i++) await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(sentTo, ["web.push.apple.com"]);
});

test("/sw.js é servido da raiz (vale para o app inteiro)", async () => {
  const res = await fetch(`${base}/sw.js`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type") ?? "", /javascript/);
  assert.match(await res.text(), /showNotification/);
});

test("app nativo é reconhecido pela ponte termpadNotify, nunca pelo user agent (o PWA também vem sem 'Safari/')", () => {
  assert.equal(hasNativeBridge({ webkit: { messageHandlers: { termpadNotify: { postMessage() {} } } } }), true);
  // PWA da Tela de Início e Safari: sem a ponte do app nativo.
  assert.equal(hasNativeBridge({}), false);
  assert.equal(hasNativeBridge({ webkit: {} }), false);
  assert.equal(hasNativeBridge({ webkit: { messageHandlers: {} } }), false);
  assert.equal(hasNativeBridge(undefined), false);

  // Regressão: o 🔕 do PWA mostrava o caminho do ntfy porque isNativeApp olhava o user agent.
  const app = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
  assert.match(app, /const isNativeApp = hasNativeBridge\(g\);/);
  assert.doesNotMatch(app, /const isNativeApp = [^;]*userAgent/, "isNativeApp não pode depender do user agent");
  assert.match(app, /pushMode\(\{\s*isNativeApp,/);
});

/** Par P-256 cuja chave privada começa com o byte zero: o OpenSSL devolve só 31 bytes. */
function shortKeyPair() {
  const ecdh = createECDH("prime256v1");
  const rest = randomBytes(31);
  rest[0]! |= 1; // só UM zero à esquerda: com dois (1 em 256) a chave sairia com 30 bytes
  ecdh.setPrivateKey(Buffer.concat([Buffer.from([0]), rest]));
  assert.equal(ecdh.getPrivateKey().length, 31, "o teste precisa de uma chave curta de verdade");
  return ecdh;
}
const b64uDec = (s: string) => Buffer.from(s, "base64url");

test("VAPID: chave privada que começa com zero sai com 32 bytes e é reaproveitada (não troca a cada início)", () => {
  const dir = tmp();
  try {
    const k = vapidKeysFrom(shortKeyPair());
    assert.equal(b64uDec(k.privateKey).length, 32);
    assert.equal(b64uDec(k.privateKey)[0], 0);
    const file = join(dir, "vapid.json");
    writeFileSync(file, JSON.stringify(k));
    assert.deepEqual(loadOrCreateVapidKeys(file), k, "não troca a chave (as inscrições dependem dela)");
    const auth = vapidAuthorization("https://web.push.apple.com/abc", k, "https://github.com/Seraphim82/termpad", 1_000);
    const m = /^vapid t=([^,]+), k=(.+)$/.exec(auth)!;
    assert.equal(verifyVapidJwt(m[1]!, m[2]!), true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("VAPID: arquivo antigo com a privada em 31 bytes é completado e mantém a mesma chave", () => {
  const dir = tmp();
  try {
    const ecdh = shortKeyPair();
    const pub = ecdh.getPublicKey().toString("base64url");
    const file = join(dir, "vapid.json");
    writeFileSync(file, JSON.stringify({ publicKey: pub, privateKey: ecdh.getPrivateKey().toString("base64url") }));
    const k = loadOrCreateVapidKeys(file);
    assert.equal(k.publicKey, pub, "a pública (que o iPad usou para se inscrever) é a mesma");
    assert.equal(b64uDec(k.privateKey).length, 32);
    assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), k, "gravada já completa");
    assert.equal(statSync(file).mode & 0o777, 0o600);
    assert.deepEqual(loadOrCreateVapidKeys(file), k);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("VAPID: privada curta que não bate com a pública não é aceita (gera chave nova)", () => {
  const dir = tmp();
  try {
    const a = shortKeyPair();
    const b = createECDH("prime256v1");
    b.generateKeys();
    const file = join(dir, "vapid.json");
    const bad = { publicKey: b.getPublicKey().toString("base64url"), privateKey: a.getPrivateKey().toString("base64url") };
    writeFileSync(file, JSON.stringify(bad));
    const k = loadOrCreateVapidKeys(file);
    assert.notEqual(k.publicKey, bad.publicKey);
    assert.equal(b64uDec(k.privateKey).length, 32);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("envio: falha ao preparar as chaves não derruba (nunca lança)", async () => {
  const dir = tmp();
  try {
    const keysFile = join(dir, "chaves-dir"); // é uma PASTA: gravar a chave VAPID lança
    mkdirSync(keysFile);
    const subsFile = join(dir, "push-subscriptions.json");
    addSubscription(subsFile, fakeSub("https://web.push.apple.com/a"));
    const errors: string[] = [];
    /** @type {{ sent: number; removed: number; failed: number } | undefined} */
    let r: { sent: number; removed: number; failed: number } | undefined;
    const fakeFetch = (async () => new Response("", { status: 201 })) as unknown as typeof fetch;
    await assert.doesNotReject(async () => {
      r = await sendWebPush({ kind: "permission", keysFile, subscriptionsFile: subsFile, fetchImpl: fakeFetch, onError: (m) => errors.push(m) });
    });
    assert.deepEqual(r, { sent: 0, removed: 0, failed: 1 });
    assert.ok(errors.some((e) => e.includes("chaves")), "avisa que não preparou as chaves");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
