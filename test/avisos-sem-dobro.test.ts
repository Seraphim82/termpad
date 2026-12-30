/** Um aviso só no iPad que tem o TP Avisos: regra da página, rotas do 🔔 e o que vai junto do `np`. */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { createECDH, randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import WebSocket from "ws";
import { createAvisos, HERE } from "../src/avisos.ts";
import { createPushChannels } from "../src/push-channels.ts";
import { createServer } from "../src/server.ts";
import { FakePty } from "./helpers.ts";
// @ts-ignore: módulo JS do navegador, testado direto no Node.
import { iconCoversNotice, noticeChannels } from "../public/keys.js";

const TOKEN = "token-de-teste-icone-dobro-1234567890";
const KEY = "chave-de-aviso-icone-dobro-abcdef";
type Msg = { t: string; i?: string[]; [k: string]: unknown };
type Icons = { icons: { id: string; on: boolean }[] };

test("só cala o app quando o aviso sai por push e o ícone confirmado está ligado agora", () => {
  assert.equal(iconCoversNotice(true, ["a", "b"], "a"), true, "dois ícones, um é daqui");
  assert.equal(iconCoversNotice(true, ["b"], "a"), false, "desligado, trocado ou de outro aparelho");
  assert.equal(iconCoversNotice(true, ["a"], null), false, "este iPad não confirmou");
  assert.equal(iconCoversNotice(true, [""], ""), false);
  assert.equal(iconCoversNotice(true, undefined, "a"), false, "servidor antigo");
  assert.equal(iconCoversNotice(true, "abc", "a"), false, "lista estranha");
  assert.equal(iconCoversNotice(undefined, ["a"], "a"), false, "aviso sem push");
});

test("painel do 🔔: estado de cada canal para este iPad", () => {
  const none = { icon: null, topic: null };
  const icons = [{ id: "a", on: true }, { id: "b", on: true }, { id: "c", on: false }];
  const off = { icon: "off", ntfy: "off", toConfirm: [] };
  assert.deepEqual(noticeChannels(null, none), off);
  assert.deepEqual(noticeChannels({ ntfy: { enabled: false, topic: null } }, { icon: "a", topic: "x" }), off, "servidor antigo, sem ícones");
  assert.deepEqual(noticeChannels({ icons }, none), { icon: "on", ntfy: "off", toConfirm: ["a", "b"] });
  assert.deepEqual(noticeChannels({ icons }, { icon: "b", topic: null }), { icon: "here", ntfy: "off", toConfirm: [] });
  assert.deepEqual(noticeChannels({ icons }, { icon: "c", topic: null }).toConfirm, ["a", "b"], "o confirmado foi desligado");
  assert.deepEqual(noticeChannels({ icons: [null, { id: 3, on: true }, { id: "z", on: "sim" }] }, none), off, "lista estranha");
  const ntfy = { enabled: true, topic: "canal" };
  assert.equal(noticeChannels({ ntfy }, none).ntfy, "on");
  assert.equal(noticeChannels({ ntfy }, { icon: null, topic: "canal" }).ntfy, "here");
  assert.equal(noticeChannels({ ntfy }, { icon: null, topic: "antigo" }).ntfy, "on");
});

const dir = mkdtempSync(join(tmpdir(), "termpad-avisos-dobro-"));
const sent: string[] = [];
let pushStatus = 201;
const fetchImpl = (async (u: string | URL | Request) => (sent.push(String(u)), new Response(null, { status: pushStatus }))) as typeof fetch;
const channels = createPushChannels({ stateDir: dir, projectDir: "/p", settingsFile: join(dir, "s.json"), mark: "Linux", env: {}, fetchImpl });
const avisos = createAvisos({ stateDir: dir, name: "Linux", channels });
const base0 = { token: TOKEN, notifyKey: KEY, approvalWaitMs: 300, spawn: (c: number, r: number) => new FakePty(c, r), sessionTtlMs: 60_000, scrollbackChars: 1_000, maxAuthFailuresPerMin: 200 };
const srv = createServer({ ...base0, channels, avisos, push: (k, a) => channels.push(k, a) });
await new Promise<void>((r) => srv.http.listen(0, "127.0.0.1", r));
const host = `127.0.0.1:${(srv.http.address() as AddressInfo).port}`;
after(async () => {
  await srv.close();
  rmSync(dir, { recursive: true, force: true });
});
const call = (path: string, key: string | null, body?: unknown) =>
  fetch(`http://${host}${path}`, { method: body === undefined ? "GET" : "POST", headers: { ...(key ? { Authorization: `Bearer ${key}` } : {}), "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
const config = async () => (await (await call("/api/push/config", TOKEN)).json()) as Icons;
/** Cria um ícone já ligado e devolve a chave dele, o endereço de push e o id curto. */
function newIcon(name: string) {
  const ua = createECDH("prime256v1");
  ua.generateKeys();
  const endpoint = `https://web.push.apple.com/${name}`;
  const key = avisos.redeem(avisos.newCode().code)!;
  assert.deepEqual(avisos.turnOn(avisos.icon(key)!, HERE, { endpoint, keys: { p256dh: ua.getPublicKey().toString("base64url"), auth: randomBytes(16).toString("base64url") } }), { ok: true });
  return { key, endpoint, id: avisos.icons()[0]!.id };
}
const ipad = newIcon("ipad"), iphone = newIcon("iphone");

test("o 🔔 recebe só o id curto e o estado: nem a chave, nem o hash inteiro, nem o endereço de push", async () => {
  const text = await (await call("/api/push/config", TOKEN)).text();
  assert.deepEqual((JSON.parse(text) as Icons).icons, [{ id: iphone.id, on: true }, { id: ipad.id, on: true }], "o mais novo primeiro");
  assert.match(ipad.id, /^[0-9a-f]{16}$/);
  for (const secret of [ipad.key, avisos.icon(ipad.key)!, ipad.endpoint]) assert.ok(!text.includes(secret));
  assert.equal((await call("/api/avisos/systems", ipad.id)).status, 401, "o id não serve de chave");
});

test("testar um ícone manda só para ele; as rotas pedem o token do termpad", async () => {
  for (const path of ["/api/push/icon/test", "/api/push/icon/off"])
    for (const key of [null, KEY, ipad.key]) assert.equal((await call(path, key, { id: ipad.id })).status, 401, `${path} ${key}`);
  sent.length = 0;
  assert.equal((await call("/api/push/icon/test", TOKEN, { id: ipad.id })).status, 200);
  assert.deepEqual(sent, [ipad.endpoint]);
  assert.equal((await call("/api/push/icon/test", TOKEN, { id: ipad.id })).status, 429, "sem repetir em seguida");
  for (const id of ["naoexiste", "", null, 3, { a: 1 }]) assert.equal((await call("/api/push/icon/test", TOKEN, { id })).status, 404, String(id));
  assert.equal((await call("/api/push/icon/off", TOKEN, [])).status, 404);
});

test("o `np` diz quais ícones estão ligados naquela hora; desligar pelo 🔔 vale no aviso seguinte", async () => {
  const ws = new WebSocket(`ws://${host}/ws?token=${TOKEN}`);
  const msgs: Msg[] = [];
  ws.on("message", (d) => msgs.push(JSON.parse(d.toString()) as Msg));
  const marks = () => msgs.filter((m) => m.t === "np");
  const until = async (pred: () => boolean) => {
    for (let i = 0; i < 300 && !pred(); i++) await sleep(10);
    assert.ok(pred(), JSON.stringify(msgs));
  };
  await until(() => msgs.some((m) => m.t === "s"));
  const session = msgs.find((m) => m.t === "s")!.id;
  ws.send(JSON.stringify({ t: "v", visible: false }));
  await sleep(50);
  const notify = (agent: string) => call("/api/notify", KEY, { session, kind: "stop", agent });

  await notify("claude");
  await until(() => marks().length === 1);
  assert.deepEqual(marks()[0]!.i, [iphone.id, ipad.id]);

  sent.length = 0;
  const off = (await (await call("/api/push/icon/off", TOKEN, { id: ipad.id })).json()) as Icons;
  assert.deepEqual(off.icons.find((i) => i.id === ipad.id), { id: ipad.id, on: false });
  assert.equal(avisos.systems(avisos.icon(ipad.key)!)[0]!.on, false, "a lista do TP Avisos também mostra desligado");
  await notify("codex");
  await until(() => marks().length === 2);
  assert.deepEqual(marks()[1]!.i, [iphone.id]);
  await until(() => sent.length === 1);
  assert.deepEqual(sent, [iphone.endpoint], "o ícone desligado não recebe");
  assert.equal(iconCoversNotice(true, marks()[1]!.i, ipad.id), false, "o app deste iPad volta a avisar");

  // Pedido de aprovação leva a mesma marca.
  void call("/api/approval", KEY, { session, agent: "claude", tool: "Bash", detail: "ls" });
  await until(() => marks().length === 3);
  assert.deepEqual(marks()[2]!.i, [iphone.id]);

  // Ícone apagado no aparelho: a Apple responde 410 e ele sai da lista.
  await until(() => msgs.some((m) => m.t === "ad"));
  pushStatus = 410;
  await notify("agy");
  await until(() => channels.isSubscribed(iphone.endpoint) === false);
  pushStatus = 201;
  assert.deepEqual((await config()).icons.map((i) => i.on), [false, false]);
  assert.equal((await call("/api/push/icon/test", TOKEN, { id: iphone.id })).status, 409, "desligado: diz isso, não finge que enviou");
  ws.close();
});

test("ícone antigo: o 🔔 conta e desliga só ele, sem tocar nos ícones do TP Avisos", async () => {
  const old = async () => ((await (await call("/api/push/config", TOKEN)).json()) as { oldIcons: number }).oldIcons;
  const tp = newIcon("tp");
  assert.equal(await old(), 0, "ícone do TP Avisos não conta como antigo");
  const ua = createECDH("prime256v1");
  ua.generateKeys();
  const endpoint = "https://web.push.apple.com/antigo";
  const sub = { endpoint, keys: { p256dh: ua.getPublicKey().toString("base64url"), auth: randomBytes(16).toString("base64url") } };
  assert.equal((await call("/api/push/subscribe", TOKEN, sub)).status, 201);
  assert.equal(await old(), 1);
  assert.ok(!(await (await call("/api/push/config", TOKEN)).text()).includes(endpoint), "o endereço não vai para a página");
  for (const key of [null, KEY, tp.key]) assert.equal((await call("/api/push/old/off", key, {})).status, 401);
  assert.deepEqual(await (await call("/api/push/old/off", TOKEN, {})).json(), { removed: 1 });
  assert.equal(await old(), 0);
  assert.equal(channels.isSubscribed(endpoint), false);
  assert.equal(channels.isSubscribed(tp.endpoint), true);
});

test("servidor sem TP Avisos: lista vazia, sem erro", async () => {
  const s = createServer({ ...base0, channels });
  await new Promise<void>((r) => s.http.listen(0, "127.0.0.1", r));
  try {
    const url = `http://127.0.0.1:${(s.http.address() as AddressInfo).port}/api/push/`;
    const headers = { Authorization: `Bearer ${TOKEN}` };
    assert.deepEqual(((await (await fetch(url + "config", { headers })).json()) as Icons).icons, []);
    assert.equal((await fetch(url + "icon/off", { method: "POST", headers, body: JSON.stringify({ id: ipad.id }) })).status, 404);
  } finally {
    await s.close();
  }
});
