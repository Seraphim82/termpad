/** Desligar e religar o TP Avisos pelo 🔔 do app, sem abrir o ícone. */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { createECDH, randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAvisos, HERE } from "../src/avisos.ts";
import { createPushChannels } from "../src/push-channels.ts";
import { createServer } from "../src/server.ts";
import { FakePty } from "./helpers.ts";

const TOKEN = "token-de-teste-religar-1234567890";
const dir = mkdtempSync(join(tmpdir(), "termpad-religar-"));
const sent: string[] = [];
let pushStatus = 201;
const fetchImpl = (async (u: string | URL | Request) => (sent.push(String(u)), new Response(null, { status: pushStatus }))) as typeof fetch;
const channels = createPushChannels({ stateDir: dir, projectDir: "/p", settingsFile: join(dir, "s.json"), env: {}, fetchImpl });
const avisos = createAvisos({ stateDir: dir, name: "Linux", channels });
const srv = createServer({ token: TOKEN, spawn: (c, r) => new FakePty(c, r), sessionTtlMs: 60_000, scrollbackChars: 1_000, maxAuthFailuresPerMin: 200, channels, avisos });
await new Promise<void>((r) => srv.http.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${(srv.http.address() as AddressInfo).port}/api/push/`;
after(async () => {
  await srv.close();
  rmSync(dir, { recursive: true, force: true });
});
const call = (path: string, body?: unknown, key: string | null = TOKEN) =>
  fetch(base + path, { method: body === undefined ? "GET" : "POST", headers: key ? { Authorization: `Bearer ${key}` } : {}, body: body === undefined ? undefined : JSON.stringify(body) });
const config = async () => (await (await call("config")).json()) as { icons: { id: string; on: boolean }[]; pausedIcons: string[]; oldIcons: number };
function newIcon(name: string) {
  const ua = createECDH("prime256v1");
  ua.generateKeys();
  const sub = { endpoint: `https://web.push.apple.com/${name}`, keys: { p256dh: ua.getPublicKey().toString("base64url"), auth: randomBytes(16).toString("base64url") } };
  const key = avisos.redeem(avisos.newCode().code)!;
  const icon = avisos.icon(key)!;
  avisos.turnOn(icon, HERE, sub);
  return { key, icon, sub, endpoint: sub.endpoint, id: avisos.icons()[0]!.id };
}

test("desliga e religa só o ícone pedido, com um aviso de teste", async () => {
  const a = newIcon("a"), b = newIcon("b");
  assert.equal((await call("icon/off", { id: a.id })).status, 200);
  assert.equal(channels.isSubscribed(a.endpoint), false);
  assert.deepEqual((await config()).pausedIcons, [a.id]);
  assert.equal((await call("icon/off", { id: a.id })).status, 200, "desligar duas vezes não perde a inscrição");
  assert.ok(!(await (await call("config")).text()).includes(a.sub.keys.auth), "a inscrição não vai para a página");
  for (const key of [null, a.key]) assert.equal((await call("icon/on", { id: a.id }, key)).status, 401);
  sent.length = 0;
  assert.equal((await call("icon/on", { id: a.id })).status, 200);
  assert.deepEqual(sent, [a.endpoint]);
  const c = await config();
  assert.deepEqual([c.pausedIcons, c.oldIcons, c.icons.map((i) => i.on)], [[], 0, [true, true]]);
  assert.equal(channels.isSubscribed(b.endpoint), true);
  assert.equal((await call("icon/on", { id: "naoexiste" })).status, 404);
});

test("desligado pelo próprio TP Avisos não volta pelo 🔔: o aparelho já cancelou a inscrição", async () => {
  const c = newIcon("c");
  await call("icon/off", { id: c.id });
  avisos.turnOff(c.icon, HERE);
  assert.ok(!(await config()).pausedIcons.includes(c.id));
  assert.equal((await call("icon/on", { id: c.id })).status, 409);
});

test("ligado pelo TP Avisos depois de desligado no 🔔: nada fica pendente", async () => {
  const d = newIcon("d");
  await call("icon/off", { id: d.id });
  avisos.turnOn(d.icon, HERE, d.sub);
  assert.deepEqual((await config()).pausedIcons, []);
  assert.equal(channels.isSubscribed(d.endpoint), true);
});

test("ícone apagado do iPad: a Apple recusa, e o 🔔 não diz que ligou", async () => {
  const e = newIcon("e");
  await call("icon/off", { id: e.id });
  pushStatus = 410;
  assert.equal((await call("icon/on", { id: e.id })).status, 409);
  pushStatus = 201;
  assert.equal(channels.isSubscribed(e.endpoint), false);
  assert.ok(!(await config()).pausedIcons.includes(e.id));
});
