/**
 * Item 9: painel dos agentes no servidor — rota GET /api/agents e mensagem { t: "ag" } pelo WebSocket.
 * O estado vem só do tipo do aviso e da IA; nada do que a IA escreveu, nenhum comando, sai daqui.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { WebSocket } from "ws";
import { createServer } from "../src/server.ts";
import { parseNotifyRequest } from "../src/notify.ts";
import { FakePty } from "./helpers.ts";

const TOKEN = "token-de-teste-agentes-1234567890";
const NOTIFY_KEY = "chave-de-aviso-agentes-abcdef";
const root = realpathSync(mkdtempSync(join(tmpdir(), "termpad-agents-")));
mkdirSync(join(root, "projeto-x", "sub"), { recursive: true });
after(() => rmSync(root, { recursive: true, force: true }));

/** Pasta de cada aba, pelo pid falso (sem lsof de verdade). */
const cwdByPid = new Map<number, string>();
let nextPid = 1000;
const ptys: FakePty[] = [];
const pushes: string[] = [];
const srv = createServer({
  token: TOKEN,
  notifyKey: NOTIFY_KEY,
  approvalWaitMs: 300,
  filesDir: root,
  processCwd: async (pid) => (pid ? cwdByPid.get(pid) ?? null : null),
  push: async (kind, agent) => {
    pushes.push(`${agent}|${kind}`);
    return "sent";
  },
  spawn: (c, r) => {
    const p = new FakePty(c, r) as FakePty & { pid: number };
    (p as { pid: number }).pid = nextPid++;
    ptys.push(p);
    return p;
  },
  sessionTtlMs: 60_000,
  scrollbackChars: 1_000,
});
await new Promise<void>((r) => srv.http.listen(0, "127.0.0.1", r));
const base = `127.0.0.1:${(srv.http.address() as AddressInfo).port}`;
after(() => srv.close());

type Row = { id: string; name: string; agent?: string; state?: string; ago?: number; folder?: string | null };
type Msg = { t: string; s?: Row[]; [k: string]: unknown };

async function openTab(session?: string) {
  const ws = new WebSocket(`ws://${base}/ws?token=${TOKEN}${session ? `&session=${session}` : ""}`);
  const msgs: Msg[] = [];
  ws.on("message", (d) => msgs.push(JSON.parse(d.toString())));
  await new Promise((res, rej) => {
    ws.on("open", res);
    ws.on("error", rej);
  });
  const waitFor = async (pred: (m: Msg[]) => boolean) => {
    for (let i = 0; i < 200 && !pred(msgs); i++) await sleep(10);
    assert.ok(pred(msgs), `timeout; recebido: ${JSON.stringify(msgs)}`);
  };
  await waitFor((m) => m.some((x) => x.t === "s"));
  const id = msgs.find((m) => m.t === "s")!.id as string;
  const pid = ptys[ptys.length - 1] as unknown as { pid: number };
  return { ws, msgs, id, pid: pid.pid, waitFor };
}

/** Último { t: "ag" } recebido. */
function lastBoard(msgs: Msg[]): Row[] {
  const ag = msgs.filter((m) => m.t === "ag");
  return ag.length ? ag[ag.length - 1]!.s! : [];
}
const rowOf = (msgs: Msg[], id: string) => lastBoard(msgs).find((r) => r.id === id);

function notify(body: unknown, auth = `Bearer ${NOTIFY_KEY}`) {
  return fetch(`http://${base}/api/notify`, {
    method: "POST",
    headers: { Authorization: auth, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}
function postApproval(body: unknown) {
  return fetch(`http://${base}/api/approval`, {
    method: "POST",
    headers: { Authorization: `Bearer ${NOTIFY_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}
function getAgents(auth = `Bearer ${TOKEN}`) {
  return fetch(`http://${base}/api/agents`, { headers: { Authorization: auth } });
}

test("parseNotifyRequest aceita 'start' (só para o painel); tipo desconhecido segue 400", () => {
  assert.deepEqual(parseNotifyRequest({ kind: "start" }), { kind: "start", session: null, agent: "claude" });
  assert.deepEqual(parseNotifyRequest({ kind: "start", agent: "codex" }), { kind: "start", session: null, agent: "codex" });
  assert.equal(parseNotifyRequest({ kind: "running" }), null);
  assert.equal(parseNotifyRequest({ kind: "done" }), null);
});

test("GET /api/agents exige o token; a chave de avisos NÃO abre a rota", async () => {
  assert.equal((await getAgents("")).status, 401);
  assert.equal((await getAgents("Bearer errado")).status, 401);
  assert.equal((await getAgents(`Bearer ${NOTIFY_KEY}`)).status, 401, "chave dos hooks só vale para notify/approval");
  const ok = await getAgents();
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get("x-frame-options"), "DENY");
});

test("ao conectar, o aparelho recebe { t: 'ag' } com todas as abas do Mac (a sua inclusive)", async () => {
  const a = await openTab();
  await a.waitFor((m) => rowOf(m, a.id) !== undefined);
  assert.deepEqual(rowOf(a.msgs, a.id), { id: a.id, name: rowOf(a.msgs, a.id)!.name }, "sem aviso de IA = sem estado");
  a.ws.close();
});

test("start → rodando, sem aviso na aba e sem push; stop → terminou chega em OUTRA aba (outro aparelho)", async () => {
  const a = await openTab();
  const other = await openTab();
  pushes.length = 0;
  const r = await notify({ kind: "start", session: a.id });
  assert.equal(r.status, 202);
  assert.deepEqual(await r.json(), { delivered: 0, push: false });
  await other.waitFor((m) => rowOf(m, a.id)?.state === "running");
  assert.equal(rowOf(other.msgs, a.id)!.agent, "claude");
  assert.ok(!a.msgs.some((m) => m.t === "n"), "start não vira aviso { t: 'n' }");
  assert.deepEqual(pushes, [], "start nunca manda push");

  await notify({ kind: "stop", session: a.id, agent: "codex" });
  await other.waitFor((m) => rowOf(m, a.id)?.state === "done");
  assert.equal(rowOf(other.msgs, a.id)!.agent, "codex");
  assert.equal(typeof rowOf(other.msgs, a.id)!.ago, "number");
  a.ws.close();
  other.ws.close();
});

test("aprovação: pedido aberto → 'permission'; permitido → rodando; vencido → esperando", async () => {
  const a = await openTab();
  const first = postApproval({ session: a.id, tool: "Bash", detail: "rm -rf segredo-do-comando" });
  await a.waitFor((m) => m.some((x) => x.t === "a"));
  await a.waitFor((m) => rowOf(m, a.id)?.state === "permission");
  const req = a.msgs.find((m) => m.t === "a")!;
  a.ws.send(JSON.stringify({ t: "d", id: req.id, decision: "allow" }));
  assert.deepEqual(await (await first).json(), { decision: "allow" });
  await a.waitFor((m) => rowOf(m, a.id)?.state === "running");

  const second = await postApproval({ session: a.id, tool: "Bash", detail: "ls" });
  assert.deepEqual(await second.json(), { decision: "none" }, "venceu (300 ms)");
  await a.waitFor((m) => rowOf(m, a.id)?.state === "waiting");
  // Nada do comando foi para o painel.
  for (const m of a.msgs.filter((x) => x.t === "ag")) assert.ok(!JSON.stringify(m).includes("segredo-do-comando"));
  a.ws.close();
});

test("tecla de verdade na aba durante a aprovação (respondeu no terminal) → rodando", async () => {
  const a = await openTab();
  const pending = postApproval({ session: a.id, tool: "Bash", detail: "ls" });
  await a.waitFor((m) => rowOf(m, a.id)?.state === "permission");
  a.ws.send(JSON.stringify({ t: "i", d: "1" }));
  assert.deepEqual(await (await pending).json(), { decision: "none" });
  await a.waitFor((m) => rowOf(m, a.id)?.state === "running");
  a.ws.close();
});

test("aviso segurado pelo limite (429) ainda atualiza o painel", async () => {
  const a = await openTab();
  assert.equal((await notify({ kind: "waiting", session: a.id })).status, 202);
  await notify({ kind: "start", session: a.id });
  await a.waitFor((m) => rowOf(m, a.id)?.state === "running");
  // Mesmo aviso da mesma aba em menos de 10 s: 429, mas o estado anda.
  assert.equal((await notify({ kind: "waiting", session: a.id })).status, 429);
  await a.waitFor((m) => rowOf(m, a.id)?.state === "waiting");
  a.ws.close();
});

test("aba fechada some do painel; aviso de aba desconhecida não cria linha", async () => {
  const a = await openTab();
  const b = await openTab();
  await notify({ kind: "stop", session: b.id });
  await a.waitFor((m) => rowOf(m, b.id)?.state === "done");
  const del = await fetch(`http://${base}/api/sessions/${b.id}`, { method: "DELETE", headers: { Authorization: `Bearer ${TOKEN}` } });
  assert.equal(del.status, 204);
  await a.waitFor((m) => lastBoard(m).length > 0 && rowOf(m, b.id) === undefined);

  const ghost = "99999999-8888-4777-8666-555555555555";
  await notify({ kind: "start", session: ghost });
  await sleep(250);
  assert.equal(rowOf(a.msgs, ghost), undefined);
  const body = (await (await getAgents()).json()) as { agents: Row[] };
  assert.ok(!body.agents.some((r) => r.id === ghost));
  a.ws.close();
});

test("renomear a aba manda o nome novo no painel", async () => {
  const a = await openTab();
  const r = await fetch(`http://${base}/api/sessions/${a.id}`, {
    method: "PATCH",
    headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify({ name: "api do site" }),
  });
  assert.equal(r.status, 200);
  await a.waitFor((m) => rowOf(m, a.id)?.name === "api do site");
  a.ws.close();
});

test("GET /api/agents: pasta = só o último nome, dentro da raiz; fora dela = null; sem texto da IA", async () => {
  const inside = await openTab();
  const atRoot = await openTab();
  const outside = await openTab();
  cwdByPid.set(inside.pid, join(root, "projeto-x", "sub"));
  cwdByPid.set(atRoot.pid, root);
  cwdByPid.set(outside.pid, tmpdir());
  await notify({ kind: "waiting", session: inside.id, agent: "codex" });
  const body = (await (await getAgents()).json()) as { agents: Row[] };
  const by = (id: string) => body.agents.find((r) => r.id === id)!;
  assert.equal(by(inside.id).folder, "sub");
  assert.equal(by(inside.id).state, "waiting");
  assert.equal(by(inside.id).agent, "codex");
  assert.equal(by(atRoot.id).folder, "~");
  assert.equal(by(outside.id).folder, null, "fora da raiz não mostra caminho");
  for (const r of body.agents) {
    assert.deepEqual(
      Object.keys(r).filter((k) => !["id", "name", "agent", "state", "ago", "folder"].includes(k)),
      [],
      "só os campos combinados",
    );
  }
  for (const t of [inside, atRoot, outside]) t.ws.close();
});

test("muitas mudanças seguidas viram poucas mensagens 'ag' (agrupadas)", async () => {
  const a = await openTab();
  await sleep(200);
  const before = a.msgs.filter((m) => m.t === "ag").length;
  for (let i = 0; i < 20; i++) {
    await notify({ kind: i % 2 ? "start" : "stop", session: a.id, agent: i % 4 < 2 ? "claude" : "codex" });
  }
  await sleep(300);
  const sent = a.msgs.filter((m) => m.t === "ag").length - before;
  assert.ok(sent >= 1 && sent < 20, `agrupou (${sent} mensagens para 20 mudanças)`);
  a.ws.close();
});

test("agy pelo OSC 7501 sem a ferramenta do hook: rodando → aprovação → esperando → terminou → idle some; só o aviso 'esperando você', sem cartão", async () => {
  const a = await openTab();
  const pty = ptys[ptys.length - 1]!;
  pushes.length = 0;
  const seq = (body: string) => `\x1b]7501;${body}:app=antigravity\x07`;
  pty.emit(`tela ${seq("state=working")}`);
  await a.waitFor((m) => rowOf(m, a.id)?.state === "running" && rowOf(m, a.id)?.agent === "agy");
  pty.emit(seq("state=blocked:kind=permission"));
  await a.waitFor((m) => rowOf(m, a.id)?.state === "permission");
  // Cortada entre dois pedaços da saída.
  const q = seq("state=blocked:kind=question");
  pty.emit(q.slice(0, 9));
  pty.emit(q.slice(9));
  await a.waitFor((m) => rowOf(m, a.id)?.state === "waiting");
  pty.emit(seq("state=done") + "\x1b]7501;state=done:app=antigravity:msg=U0VHUkVETw==\x07");
  await a.waitFor((m) => rowOf(m, a.id)?.state === "done");
  pty.emit(seq("state=idle"));
  await a.waitFor((m) => rowOf(m, a.id) !== undefined && rowOf(m, a.id)!.state === undefined);
  // Item 2, fase B: sem a ferramenta do PreToolUse (hook não instalado, "confiar nesta pasta", OSC
  // impresso por um `cat`) a pergunta só vira o aviso "esperando você": nada de cartão nem tecla.
  assert.deepEqual(pushes, ["agy|waiting"], "um push, com o texto fixo de espera");
  assert.deepEqual(a.msgs.filter((m) => m.t === "n"), [{ t: "n", kind: "waiting", agent: "agy" }]);
  assert.ok(!a.msgs.some((m) => m.t === "a"), "sem cartão de aprovação");
  assert.ok(!pty.written.some((w) => w === "1" || w === "\x1b"), "nada digitado na aba");
  // O texto do msg (base64 de "SEGREDO") não vai para o painel.
  for (const m of a.msgs.filter((x) => x.t === "ag")) assert.ok(!/U0VHUkVETw|SEGREDO/.test(JSON.stringify(m)));
  a.ws.close();
});

test("agy: sequência inválida (sem app, estado desconhecido) não muda nada", async () => {
  const a = await openTab();
  const pty = ptys[ptys.length - 1]!;
  pty.emit("\x1b]7501;state=working\x07\x1b]7501;state=voando:app=antigravity\x07\x1b]7501;?\x07");
  await sleep(250);
  assert.equal(rowOf(a.msgs, a.id)?.state, undefined);
  a.ws.close();
});

test("GET /api/agents/history (item 14): exige o token, traz terminou e vencida, sem texto da IA", async () => {
  const get = (auth: string) => fetch(`http://${base}/api/agents/history`, { headers: { Authorization: auth } });
  assert.equal((await get("")).status, 401);
  assert.equal((await get(`Bearer ${NOTIFY_KEY}`)).status, 401, "chave dos hooks não abre");
  const a = await openTab();
  const b = await openTab();
  await notify({ kind: "stop", session: a.id, agent: "codex" });
  await (await postApproval({ session: b.id, tool: "Bash", detail: "segredo-do-historico" })).json(); // vence em 300 ms
  const res = await get(`Bearer ${TOKEN}`);
  assert.equal(res.status, 200);
  const text = await res.text();
  assert.ok(!text.includes("segredo-do-historico"));
  type Ev = { id: string; agent: string; kind: string; ago: number };
  const body = JSON.parse(text) as { agents: Row[]; events: Ev[] };
  const ofTab = (id: string) => body.events.filter((e) => e.id === id).map((e) => `${e.agent}|${e.kind}`);
  assert.deepEqual(ofTab(a.id), ["codex|done"]);
  assert.deepEqual(ofTab(b.id), ["claude|expired"]);
  assert.equal(body.agents.find((r) => r.id === b.id)?.state, "waiting");
  for (const e of body.events) assert.deepEqual(Object.keys(e).sort(), ["agent", "ago", "id", "kind"]);

  await fetch(`http://${base}/api/sessions/${a.id}`, { method: "DELETE", headers: { Authorization: `Bearer ${TOKEN}` } });
  const after = (await (await get(`Bearer ${TOKEN}`)).json()) as { events: Ev[] };
  assert.ok(!after.events.some((e) => e.id === a.id), "aba fechada sai do histórico");
  a.ws.close();
  b.ws.close();
});

test("histórico: Claude que terminou e avisou que está parado vai marcado como finished", async () => {
  const a = await openTab();
  await notify({ kind: "stop", session: a.id });
  await notify({ kind: "waiting", session: a.id });
  const res = await fetch(`http://${base}/api/agents/history`, { headers: { Authorization: `Bearer ${TOKEN}` } });
  const row = ((await res.json()) as { agents: (Row & { finished?: boolean })[] }).agents.find((r) => r.id === a.id);
  assert.equal(row?.state, "waiting");
  assert.equal(row?.finished, true);
  a.ws.close();
});
