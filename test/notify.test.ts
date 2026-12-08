/** Avisos do Claude Code: módulo do servidor (src/notify.ts) e rota POST /api/notify. */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WebSocket } from "ws";
import {
  buildNtfyPublish,
  createNotifyThrottle,
  createNtfyNotifier,
  createNtfyTopic,
  generateNtfyTopic,
  loadNtfyTopic,
  NOTIFY_TEXT,
  type NotifyKind,
  ntfyServer,
  parseNotifyRequest,
  shouldPush,
} from "../src/notify.ts";
import { createServer } from "../src/server.ts";
import { FakePty } from "./helpers.ts";

const UUID = "1b4e28ba-2fa1-4d3b-9c3a-0123456789ab";

test("parseNotifyRequest aceita só tipos conhecidos e id de sessão no formato UUID", () => {
  // Sem `agent` (hooks do Claude, como sempre foi) = "claude".
  assert.deepEqual(parseNotifyRequest({ kind: "stop" }), { kind: "stop", session: null, agent: "claude" });
  assert.deepEqual(parseNotifyRequest({ kind: "permission", session: UUID }), { kind: "permission", session: UUID, agent: "claude" });
  assert.deepEqual(parseNotifyRequest({ kind: "waiting", session: "" }), { kind: "waiting", session: null, agent: "claude" });
  for (const bad of [null, "stop", [], {}, { kind: "rm -rf" }, { kind: "stop", session: "../x" }, { kind: "stop", session: 42 }]) {
    assert.equal(parseNotifyRequest(bad), null, JSON.stringify(bad));
  }
});

test("shouldPush: 'terminou' só sem ninguém olhando; aprovação e espera sempre", () => {
  assert.equal(shouldPush("stop", 0), true);
  assert.equal(shouldPush("stop", 1), false);
  assert.equal(shouldPush("permission", 2), true);
  assert.equal(shouldPush("waiting", 1), true);
});

test("throttle: mesmo aviso da mesma aba no máximo a cada 10 s, e teto por minuto", () => {
  let t = 0;
  const th = createNotifyThrottle({ now: () => t, perKeyMs: 10_000, maxPerMinute: 3 });
  assert.equal(th.allow("stop|a"), true);
  assert.equal(th.allow("stop|a"), false);
  assert.equal(th.allow("permission|a"), true);
  t = 10_001;
  assert.equal(th.allow("stop|a"), true);
  assert.equal(th.allow("stop|b"), false, "teto de 3 por minuto");
  t = 70_002;
  assert.equal(th.allow("stop|b"), true);
});

test("canal do ntfy: fácil de digitar, aleatório, salvo com 0600 e reaproveitado", () => {
  const topic = generateNtfyTopic();
  assert.match(topic, /^termpad-[a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4}$/);
  assert.doesNotMatch(topic.slice(8), /[01ilo]/, "sem caracteres que se confundem");
  assert.notEqual(generateNtfyTopic(), topic);

  const dir = mkdtempSync(join(tmpdir(), "termpad-ntfy-"));
  try {
    const file = join(dir, "sub", "ntfy-topic");
    assert.equal(loadNtfyTopic(file), null, "sem arquivo = push desligado");
    const created = createNtfyTopic(file);
    assert.equal(statSync(file).mode & 0o777, 0o600);
    assert.equal(createNtfyTopic(file), created, "não troca o canal já assinado no iPad");
    assert.equal(loadNtfyTopic(file), created);
    writeFileSync(file, "curto\n");
    assert.equal(loadNtfyTopic(file), null, "conteúdo inválido não vira canal");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("ntfyServer: padrão ntfy.sh, só HTTPS (HTTP só dentro do Mac/tailnet)", () => {
  assert.equal(ntfyServer({}), "https://ntfy.sh");
  assert.equal(ntfyServer({ TERMPAD_NTFY_URL: "https://ntfy.exemplo.com/" }), "https://ntfy.exemplo.com");
  assert.equal(ntfyServer({ TERMPAD_NTFY_URL: "http://127.0.0.1:8080" }), "http://127.0.0.1:8080");
  assert.equal(ntfyServer({ TERMPAD_NTFY_URL: "http://100.70.1.2" }), "http://100.70.1.2");
  assert.equal(ntfyServer({ TERMPAD_NTFY_URL: "http://ntfy.exemplo.com" }), null, "HTTP pela internet não");
  assert.equal(ntfyServer({ TERMPAD_NTFY_URL: "https://user:pw@ntfy.exemplo.com" }), null);
  assert.equal(ntfyServer({ TERMPAD_NTFY_URL: "ftp://x" }), null);
  assert.equal(ntfyServer({ TERMPAD_NTFY_URL: "não é url" }), null);
});

test("publicação no ntfy leva só textos fixos, e o canal vai no corpo (não na URL)", () => {
  for (const kind of ["stop", "permission", "waiting"] as NotifyKind[]) {
    const { url, body } = buildNtfyPublish("https://ntfy.sh", "termpad-abcd-efgh-jkmn-pqrs", kind);
    assert.equal(url, "https://ntfy.sh/");
    const parsed = JSON.parse(body);
    assert.deepEqual(Object.keys(parsed).sort(), ["message", "priority", "tags", "title", "topic"]);
    assert.equal(parsed.message, NOTIFY_TEXT[kind].message);
    assert.equal(parsed.topic, "termpad-abcd-efgh-jkmn-pqrs");
  }
});

test("notifier: desligado sem canal; envia com canal; erro não expõe o canal", async () => {
  const dir = mkdtempSync(join(tmpdir(), "termpad-ntfy-"));
  try {
    const file = join(dir, "ntfy-topic");
    const calls: { url: string; body: string }[] = [];
    const errors: string[] = [];
    let status = 200;
    const fakeFetch = (async (url: string, init: RequestInit) => {
      calls.push({ url, body: String(init.body) });
      return new Response("", { status });
    }) as unknown as typeof fetch;
    const push = createNtfyNotifier({ topicFile: file, env: {}, fetchImpl: fakeFetch, onError: (m) => errors.push(m) });

    assert.equal(await push("stop"), "disabled");
    assert.equal(calls.length, 0, "sem notify:setup nada sai do Mac");

    const topic = createNtfyTopic(file);
    assert.equal(await push("permission"), "sent");
    assert.equal(calls.length, 1);
    assert.equal(JSON.parse(calls[0]!.body).message, NOTIFY_TEXT.permission.message);

    status = 500;
    assert.equal(await push("stop"), "failed");
    assert.equal(errors.length, 1);
    assert.ok(!errors[0]!.includes(topic), "log nunca contém o canal");
    assert.equal(readFileSync(file, "utf8").trim(), topic);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------- rota POST /api/notify

const TOKEN = "token-de-teste-1234567890";
const NOTIFY_KEY = "chave-de-aviso-abcdefghijkl";
const pushes: NotifyKind[] = [];
const spawned: string[] = [];
const srv = createServer({
  token: TOKEN,
  notifyKey: NOTIFY_KEY,
  push: async (kind) => {
    pushes.push(kind);
    return "sent";
  },
  spawn: (c, r, id) => {
    spawned.push(id);
    return new FakePty(c, r);
  },
  sessionTtlMs: 60_000,
  scrollbackChars: 1_000,
});
await new Promise<void>((r) => srv.http.listen(0, "127.0.0.1", r));
const base = `127.0.0.1:${(srv.http.address() as AddressInfo).port}`;
after(() => srv.close());

function postNotify(body: unknown, auth = `Bearer ${NOTIFY_KEY}`) {
  return fetch(`http://${base}/api/notify`, {
    method: "POST",
    headers: { Authorization: auth, "Content-Type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

async function openSession() {
  const ws = new WebSocket(`ws://${base}/ws?token=${TOKEN}`);
  const msgs: { t: string; [k: string]: unknown }[] = [];
  ws.on("message", (d) => msgs.push(JSON.parse(d.toString())));
  await new Promise((res, rej) => {
    ws.on("open", res);
    ws.on("error", rej);
  });
  for (let i = 0; i < 100 && !msgs.some((m) => m.t === "s"); i++) await new Promise((r) => setTimeout(r, 10));
  const id = msgs.find((m) => m.t === "s")!.id as string;
  return { ws, msgs, id };
}

const until = async (pred: () => boolean) => {
  for (let i = 0; i < 100 && !pred(); i++) await new Promise((r) => setTimeout(r, 10));
};

test("o shell de cada aba recebe o id da própria sessão (TERMPAD_SESSION)", async () => {
  const s = await openSession();
  assert.ok(spawned.includes(s.id), "spawn recebe o mesmo id que o iPad vê");
  s.ws.close();
});

test("/api/notify exige o token ou a chave de avisos", async () => {
  assert.equal((await postNotify({ kind: "stop" }, "Bearer errado")).status, 401);
  assert.equal((await postNotify({ kind: "stop" }, "")).status, 401);
  assert.equal((await postNotify({ kind: "waiting", session: "1b4e28ba-2fa1-4d3b-9c3a-00000000aaaa" }, `Bearer ${TOKEN}`)).status, 202);
});

test("a chave de avisos NÃO abre outras rotas nem o terminal", async () => {
  const auth = { Authorization: `Bearer ${NOTIFY_KEY}` };
  assert.equal((await fetch(`http://${base}/api/sessions`, { headers: auth })).status, 401);
  assert.equal((await fetch(`http://${base}/api/version`, { headers: auth })).status, 401);
  assert.equal((await fetch(`http://${base}/api/download?path=~/x`, { headers: auth })).status, 401);
  const status = await new Promise<number>((res) => {
    const ws = new WebSocket(`ws://${base}/ws?token=${NOTIFY_KEY}`);
    ws.on("unexpected-response", (_q, r) => res(r.statusCode ?? 0));
    ws.on("open", () => {
      ws.close();
      res(101);
    });
    ws.on("error", () => {});
  });
  assert.equal(status, 401);
});

test("/api/notify rejeita corpo inválido ou grande demais", async () => {
  assert.equal((await postNotify({ kind: "rm -rf /" })).status, 400);
  assert.equal((await postNotify("não é json")).status, 400);
  const res = await postNotify({ kind: "stop", pad: "x".repeat(10_000) }).catch(() => null);
  assert.ok(!res || res.status === 400, "corpo acima do limite não é aceito");
});

test("aviso chega à aba certa; 'terminou' com a aba aberta não manda push", async () => {
  const a = await openSession();
  const b = await openSession();
  pushes.length = 0;
  const res = await postNotify({ kind: "stop", session: a.id });
  assert.equal(res.status, 202);
  assert.deepEqual(await res.json(), { delivered: 1, push: false });
  await until(() => a.msgs.some((m) => m.t === "n"));
  assert.deepEqual(a.msgs.find((m) => m.t === "n"), { t: "n", kind: "stop" });
  assert.equal(b.msgs.some((m) => m.t === "n"), false, "outra aba não recebe");
  assert.deepEqual(pushes, []);

  const perm = await postNotify({ kind: "permission", session: a.id });
  assert.deepEqual(await perm.json(), { delivered: 1, push: true }, "aprovação sempre vira push");
  await until(() => pushes.length === 1);
  assert.deepEqual(pushes, ["permission"]);
  a.ws.close();
  b.ws.close();
});

test("'terminou' sem ninguém olhando vira push; repetir logo em seguida é barrado (429)", async () => {
  const s = await openSession();
  s.ws.close();
  await until(() => srv.sessions.get(s.id)?.viewerCount === 0);
  pushes.length = 0;
  const res = await postNotify({ kind: "stop", session: s.id });
  assert.deepEqual(await res.json(), { delivered: 0, push: true });
  await until(() => pushes.length === 1);
  assert.deepEqual(pushes, ["stop"]);
  assert.equal((await postNotify({ kind: "stop", session: s.id })).status, 429);
});

// ---------------------------------------------------------------- visibilidade instantânea

test("protocolo: { t: 'v', visible } só com booleano", async () => {
  const { parseClientMessage } = await import("../src/protocol.ts");
  assert.deepEqual(parseClientMessage(JSON.stringify({ t: "v", visible: false })), { t: "v", visible: false });
  assert.deepEqual(parseClientMessage(JSON.stringify({ t: "v", visible: true })), { t: "v", visible: true });
  for (const bad of [{ t: "v" }, { t: "v", visible: "false" }, { t: "v", visible: 0 }, { t: "v", visible: null }]) {
    assert.equal(parseClientMessage(JSON.stringify(bad)), null, JSON.stringify(bad));
  }
});

test("'terminou' logo depois de sair da tela vira push NA HORA (sem esperar a conexão cair)", async () => {
  const s = await openSession();
  const sess = srv.sessions.get(s.id)!;
  assert.equal(sess.visibleViewerCount, 1);

  s.ws.send(JSON.stringify({ t: "v", visible: false })); // foi para outro app
  await until(() => sess.visibleViewerCount === 0);
  assert.equal(sess.viewerCount, 1, "a conexão continua aberta (ainda não caiu)");

  pushes.length = 0;
  const res = await postNotify({ kind: "stop", session: s.id });
  assert.deepEqual(await res.json(), { delivered: 1, push: true }, "aviso na tela E push");
  await until(() => pushes.length === 1);
  assert.deepEqual(pushes, ["stop"]);
  s.ws.close();
});

test("voltou para a tela: 'terminou' não vira push (o aviso aparece dentro do app)", async () => {
  const s = await openSession();
  const sess = srv.sessions.get(s.id)!;
  s.ws.send(JSON.stringify({ t: "v", visible: false }));
  await until(() => sess.visibleViewerCount === 0);
  s.ws.send(JSON.stringify({ t: "v", visible: true }));
  await until(() => sess.visibleViewerCount === 1);
  pushes.length = 0;
  const res = await postNotify({ kind: "stop", session: s.id });
  assert.deepEqual(await res.json(), { delivered: 1, push: false });
  s.ws.close();
});

test("dois aparelhos na mesma aba: um fora da tela e outro olhando → sem push de 'terminou'", async () => {
  const a = await openSession();
  const b = new WebSocket(`ws://${base}/ws?token=${TOKEN}&session=${a.id}`);
  await new Promise((r) => b.on("open", r));
  const sess = srv.sessions.get(a.id)!;
  await until(() => sess.viewerCount === 2);
  a.ws.send(JSON.stringify({ t: "v", visible: false }));
  await until(() => sess.visibleViewerCount === 1);
  const res = await postNotify({ kind: "stop", session: a.id });
  assert.deepEqual(await res.json(), { delivered: 2, push: false }, "alguém ainda está vendo");
  a.ws.close();
  b.close();
});

test("app.js avisa o Mac ao sair/voltar da tela e ao conectar em segundo plano", () => {
  const app = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
  assert.match(app, /addEventListener\("visibilitychange", \(\) => \{\s*reportVisibility\(\);/);
  assert.match(app, /addEventListener\("pagehide"/);
  assert.match(app, /if \(document\.visibilityState !== "visible"\) send\(tab, \{ t: "v", visible: false \}\);/);
});
