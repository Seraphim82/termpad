/**
 * Ponta a ponta dos avisos do agy (OSC 7501 + hook opcional PreToolUse):
 * - reproduz todas as sequências reais gravadas do agy 1.6.4 num servidor de verdade com push falso;
 * - cobre tela aberta e bloqueada, histórico ("Enquanto você saiu"), painel 🤖 e deduplicação `np`;
 * - prova que os avisos do Claude Code, do Codex e do Gemini não mudaram.
 * Roda sem o binário do agy instalado e sem conta.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";
import WebSocket from "ws";
import { NOTIFY_TEST_TEXT } from "../src/notify.ts";
import { createServer } from "../src/server.ts";
import { WEBPUSH_TEST_TEXT } from "../src/webpush.ts";
import { FakePty } from "./helpers.ts";

const TOKEN = "token-de-teste-agy-e2e-1234567890ab";
const NOTIFY_KEY = "chave-de-aviso-agy-e2e-abcdef123456";

type Msg = { t: string; [k: string]: unknown };
type AgentRow = { id: string; name: string; agent?: string; state?: string; ago?: number };
type HistoryEvent = { id: string; agent: string; kind: string; ago: number };

const ptys: FakePty[] = [];
const pushes: string[] = [];
const srv = createServer({
  token: TOKEN,
  notifyKey: NOTIFY_KEY,
  approvalWaitMs: 600,
  push: async (kind, agent) => {
    pushes.push(`${agent}|${kind}`);
    return "sent";
  },
  spawn: (c, r) => {
    const p = new FakePty(c, r);
    ptys.push(p);
    return p;
  },
  sessionTtlMs: 60_000,
  scrollbackChars: 2_000,
});
await new Promise<void>((r) => srv.http.listen(0, "127.0.0.1", r));
const base = `127.0.0.1:${(srv.http.address() as AddressInfo).port}`;
after(() => srv.close());

const osc = (body: string) => `\x1b]7501;${body}:app=antigravity\x07`;

async function openTab(visible = false) {
  const ws = new WebSocket(`ws://${base}/ws?token=${TOKEN}`);
  const msgs: Msg[] = [];
  ws.on("message", (d) => msgs.push(JSON.parse(d.toString())));
  await new Promise<void>((res, rej) => {
    ws.on("open", () => res());
    ws.on("error", rej);
  });
  const waitFor = async (pred: (m: Msg[]) => boolean, label = "") => {
    for (let i = 0; i < 300 && !pred(msgs); i++) await sleep(10);
    assert.ok(pred(msgs), `timeout ${label}: ${JSON.stringify(msgs)}`);
  };
  await waitFor((m) => m.some((x) => x.t === "s"), "sessão");
  const id = msgs.find((m) => m.t === "s")!.id as string;
  const pty = ptys[ptys.length - 1]!;
  ws.send(JSON.stringify({ t: "v", visible }));
  await sleep(40);
  return { ws, msgs, id, pty, waitFor };
}

function post(path: string, body: unknown, auth = `Bearer ${NOTIFY_KEY}`) {
  return fetch(`http://${base}/api/${path}`, {
    method: "POST",
    headers: { Authorization: auth, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function getHistory() {
  const res = await fetch(`http://${base}/api/agents/history`, {
    headers: { Authorization: `Bearer ${TOKEN}` },
  });
  assert.equal(res.status, 200);
  return (await res.json()) as { agents: AgentRow[]; events: HistoryEvent[] };
}

test("revisão crítica 1: aprovação com hook negada no terminal (blocked:permission → idle) fecha o cartão e limpa o painel 🤖 (não fica preso em Rodando)", async () => {
  pushes.length = 0;
  const tab = await openTab(false);
  // Sequência gravada S5b_cmd_aprovacao_negada_esc: auth → idle → working → PreToolUse + blocked:permission → Esc no terminal → idle.
  for (const s of ["state=blocked:kind=auth", "state=idle", "state=working"]) tab.pty.emit(osc(s));
  await post("agent-prompt", { session: tab.id, agent: "agy", tool: "run_command", detail: "touch cmd-negado.txt" });
  tab.pty.emit(osc("state=blocked:kind=permission"));
  await tab.waitFor((m) => m.some((x) => x.t === "a"), "cartão aberto");
  const cardId = tab.msgs.find((m) => m.t === "a")!.id;
  assert.deepEqual(pushes, ["agy|permission"]);

  // Pessoa apertou Esc direto no terminal (SSH / computador): o agy vai para `state=idle` sem passar por `working` nem `done`.
  tab.pty.emit(osc("state=idle"));
  await tab.waitFor((m) => m.some((x) => x.t === "ad" && x.id === cardId && x.r === "cancelled"), "cartão cancelado");
  await sleep(200); // espera broadcast agrupado do painel (150 ms)

  const h = await getHistory();
  const row = h.agents.find((r) => r.id === tab.id);
  assert.equal(row?.state, undefined, "agy em idle não pode ficar como 'running' no painel 🤖");
  assert.equal(row?.agent, undefined);
  assert.deepEqual(pushes, ["agy|permission"], "negar permissão não gera falso aviso de término");
  assert.deepEqual(
    tab.msgs.filter((m) => m.t === "n"),
    [],
    "nenhum banner extra depois do cartão cancelado",
  );
  assert.deepEqual(
    tab.pty.written.filter((w) => w === "1" || w === "\x1b"),
    [],
    "servidor nada digita quando a resposta já foi dada no terminal",
  );
  tab.ws.close();
});

test("revisão crítica 2: `state=done` (ou `state=error`) repetido no mesmo turno (atualização de título/msg) conta 1 término só no histórico", async () => {
  pushes.length = 0;
  const tab = await openTab(false);
  // Sequência gravada S8d2_full_com_titulo / título assíncrono: working → working(title) → done(msg) → done(title+msg) → idle.
  tab.pty.emit(osc("state=blocked:kind=auth"));
  tab.pty.emit(osc("state=idle"));
  tab.pty.emit("\x1b]7501;state=working:id=t1:progress=25:app=antigravity\x07");
  tab.pty.emit("\x1b]7501;state=working:id=t1:progress=75:app=antigravity:title=RmlsYSBGSUZP\x07");
  tab.pty.emit("\x1b]7501;state=done:app=antigravity:msg=b2s=\x07");
  tab.pty.emit("\x1b]7501;state=done:app=antigravity:title=RmlsYSBGSUZP:msg=b2s=\x07");
  tab.pty.emit(osc("state=idle"));
  await tab.waitFor((m) => m.some((x) => x.t === "n" && x.kind === "stop"), "aviso de término");
  await sleep(80);

  assert.deepEqual(pushes, ["agy|stop"]);
  const h = await getHistory();
  const mine = h.events.filter((e) => e.id === tab.id);
  assert.equal(mine.length, 1, `um turno só não pode virar ${mine.length}× no 'Enquanto você saiu'`);
  assert.equal(mine[0]?.agent, "agy");
  assert.equal(mine[0]?.kind, "done");
  // Nenhum conteúdo de `title` ou `msg` vaza para o histórico, painel ou avisos.
  assert.ok(!/RmlsYSBGSUZP|Fila FIFO|b2s=/.test(JSON.stringify({ h, msgs: tab.msgs.filter((m) => m.t !== "o") })));
  tab.ws.close();
});

test("sequências reais do agy 1.6.4: pasta nova, aprovação permitida/negada pelo cartão, pergunta cancelada com Esc, subagente, background e fila", async () => {
  // 1) S1_pasta_nova_trust (tela aberta): "Trust this folder?" sem hook → só aviso 'esperando você' (sem cartão que digita).
  {
    pushes.length = 0;
    const tab = await openTab(true);
    for (const s of ["state=blocked:kind=auth", "state=blocked:kind=permission", "state=idle"]) tab.pty.emit(osc(s));
    await tab.waitFor((m) => m.some((x) => x.t === "n" && x.kind === "waiting" && x.agent === "agy"));
    assert.equal(tab.msgs.some((m) => m.t === "a"), false, "confiar na pasta nunca abre cartão");
    assert.deepEqual(pushes, ["agy|waiting"], "espera sempre avisa por push");
    tab.ws.close();
  }

  // 2) S5a_cmd_aprovacao_permitida (com hook, iPad bloqueado): cartão + push de aprovação → Permitir digita '1' → working → done avisa término.
  {
    pushes.length = 0;
    const tab = await openTab(false);
    for (const s of ["state=blocked:kind=auth", "state=idle", "state=working"]) tab.pty.emit(osc(s));
    await post("agent-prompt", { session: tab.id, agent: "agy", tool: "run_command", detail: "touch cmd-ok.txt" });
    tab.pty.emit(osc("state=blocked:kind=permission"));
    await tab.waitFor((m) => m.some((x) => x.t === "a"), "cartão S5a");
    const card = tab.msgs.find((m) => m.t === "a")!;
    tab.ws.send(JSON.stringify({ t: "d", id: card.id, decision: "allow" }));
    await tab.waitFor((m) => m.some((x) => x.t === "ad" && x.r === "allow"));
    assert.deepEqual(tab.pty.written.filter((w) => w === "1" || w === "\x1b"), ["1"]);
    for (const s of ["state=working", "state=done"]) tab.pty.emit(osc(s));
    await tab.waitFor((m) => m.some((x) => x.t === "n" && x.kind === "stop" && x.agent === "agy"));
    assert.deepEqual(pushes, ["agy|permission", "agy|stop"]);
    tab.ws.close();
  }

  // 3) S5b_cmd_aprovacao_negada_esc (com hook, negada pelo cartão no iPad): Negar digita Esc → agy vai a idle → sem falso término e painel limpo.
  {
    pushes.length = 0;
    const tab = await openTab(false);
    for (const s of ["state=blocked:kind=auth", "state=idle", "state=working"]) tab.pty.emit(osc(s));
    await post("agent-prompt", { session: tab.id, agent: "agy", tool: "run_command", detail: "touch cmd-negado.txt" });
    tab.pty.emit(osc("state=blocked:kind=permission"));
    await tab.waitFor((m) => m.some((x) => x.t === "a"), "cartão S5b");
    const card = tab.msgs.find((m) => m.t === "a")!;
    tab.ws.send(JSON.stringify({ t: "d", id: card.id, decision: "deny" }));
    await tab.waitFor((m) => m.some((x) => x.t === "ad" && x.r === "deny"));
    assert.deepEqual(tab.pty.written.filter((w) => w === "1" || w === "\x1b"), ["\x1b"]);
    tab.pty.emit(osc("state=idle"));
    await sleep(200);
    const h = await getHistory();
    assert.equal(h.agents.find((r) => r.id === tab.id)?.state, undefined);
    assert.deepEqual(pushes, ["agy|permission"]);
    tab.ws.close();
  }

  // 4) S6b_pergunta_cancelada_esc: Esc em ask_question devolve cancelamento ao modelo, que responde (working → done) → espera + término.
  {
    pushes.length = 0;
    const tab = await openTab(false);
    for (const s of ["state=blocked:kind=auth", "state=idle", "state=working", "state=blocked:kind=question", "state=working", "state=done"]) {
      tab.pty.emit(osc(s));
    }
    await tab.waitFor((m) => m.filter((x) => x.t === "n").length === 2);
    assert.deepEqual(pushes, ["agy|waiting", "agy|stop"]);
    tab.ws.close();
  }

  // 5) S7a / S7b / S7c (subagente, tarefa em segundo plano e fila durante working): working contínuo → um único aviso de término.
  {
    pushes.length = 0;
    const tab = await openTab(false);
    for (const s of ["state=blocked:kind=auth", "state=idle", "state=working", "state=working", "state=done"]) {
      tab.pty.emit(osc(s));
    }
    await tab.waitFor((m) => m.some((x) => x.t === "n" && x.kind === "stop"));
    assert.deepEqual(pushes, ["agy|stop"]);
    tab.ws.close();
  }
});

test("revisão crítica 3: página desliga o palpite 'Tarefa concluída' assim que o painel informa agy na aba, e textos incluem o agy", () => {
  const app = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
  const html = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
  // Quando o agy começa a primeira tarefa (ou é interrompido com Esc), { t: "ag" } já sabe que a aba tem agy, antes de qualquer { t: "n" }.
  const fnStart = app.indexOf("function updateAgents(");
  assert.ok(fnStart >= 0);
  assert.match(app.slice(fnStart, fnStart + 900), /claudeHooks\s*=\s*true/, "updateAgents silencia o palpite na aba do agy");
  // Textos do aviso de teste e do 🔔 mencionam o agy sem quebrar 'Claude ou o Codex'.
  assert.match(NOTIFY_TEST_TEXT.message, /agy/);
  assert.match(NOTIFY_TEST_TEXT.message, /Claude ou o Codex/);
  assert.match(WEBPUSH_TEST_TEXT, /agy/);
  assert.match(WEBPUSH_TEST_TEXT, /Claude ou o Codex/);
  assert.doesNotMatch(html, /Avisos do Claude no iPad/, "botão 🔔 não fala só do Claude");
  assert.match(app, /O agy já avisa quando termina ou espera sem precisar de hook/);
});

test("regressão: avisos e aprovações do Claude Code, do Codex e do Gemini continuam idênticos", async () => {
  pushes.length = 0;
  const tab = await openTab(false);

  // Claude Code: stop sem campo `agent` no WebSocket (compatibilidade histórica) e push `claude|stop`.
  const rClaude = await post("notify", { kind: "stop", session: tab.id });
  assert.equal(rClaude.status, 202);
  await tab.waitFor((m) => m.some((x) => x.t === "n" && x.kind === "stop" && !("agent" in x)));

  // Codex: waiting + approval (decide pelo hook HTTP).
  const rCodexWait = await post("notify", { kind: "waiting", session: tab.id, agent: "codex" });
  assert.equal(rCodexWait.status, 202);
  await tab.waitFor((m) => m.some((x) => x.t === "n" && x.kind === "waiting" && x.agent === "codex"));

  const approvalPromise = post("approval", { session: tab.id, agent: "codex", tool: "Bash", detail: "pwd" });
  await tab.waitFor((m) => m.some((x) => x.t === "a" && x.agent === "codex"));
  const codexCard = tab.msgs.find((m) => m.t === "a" && m.agent === "codex")!;
  tab.ws.send(JSON.stringify({ t: "d", id: codexCard.id, decision: "allow" }));
  assert.deepEqual(await (await approvalPromise).json(), { decision: "allow" });

  // Gemini CLI: prompt abre cartão sem Permitir (`noAllow: true`) e Negar digita Esc.
  const rGemini = await post("agent-prompt", { session: tab.id, agent: "gemini", tool: "shell", detail: "ls" });
  assert.deepEqual(await rGemini.json(), { shown: true });
  await tab.waitFor((m) => m.some((x) => x.t === "a" && x.agent === "gemini" && x.noAllow === true));
  const geminiCard = tab.msgs.find((m) => m.t === "a" && m.agent === "gemini")!;
  tab.ws.send(JSON.stringify({ t: "d", id: geminiCard.id, decision: "deny" }));
  await tab.waitFor((m) => m.some((x) => x.t === "ad" && x.id === geminiCard.id && x.r === "deny"));
  assert.deepEqual(tab.pty.written.filter((w) => w === "\x1b"), ["\x1b"]);

  assert.deepEqual(pushes, ["claude|stop", "codex|waiting", "codex|permission", "gemini|permission"]);
  tab.ws.close();
});
