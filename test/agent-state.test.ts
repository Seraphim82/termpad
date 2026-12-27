/** Item 9: estado de cada aba no painel dos agentes (módulo puro). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { AGENT_STATES, AgentBoard, HISTORY_MAX, HISTORY_MAX_AGE_MS, HISTORY_MAX_PER_TAB, nextAgentStatus, type AgentStatus } from "../src/agent-state.ts";

const S = "11111111-2222-4333-8444-555555555555";
const T = "66666666-7777-4888-8999-aaaaaaaaaaaa";

test("lista fechada de estados", () => {
  assert.deepEqual([...AGENT_STATES], ["running", "permission", "waiting", "done"]);
});

test("avisos viram estados: start → rodando, stop → terminou, waiting → esperando, permission → aprovação", () => {
  assert.deepEqual(nextAgentStatus(null, { type: "start", agent: "claude" }, 10), { agent: "claude", state: "running", since: 10 });
  assert.deepEqual(nextAgentStatus(null, { type: "stop", agent: "codex" }, 11), { agent: "codex", state: "done", since: 11 });
  assert.deepEqual(nextAgentStatus(null, { type: "waiting", agent: "claude" }, 12), { agent: "claude", state: "waiting", since: 12 });
  assert.deepEqual(nextAgentStatus(null, { type: "permission", agent: "claude" }, 13), { agent: "claude", state: "permission", since: 13 });
});

test("mesmo estado e mesma IA: devolve o mesmo objeto (since não muda, ninguém é avisado)", () => {
  const prev: AgentStatus = { agent: "claude", state: "running", since: 5 };
  assert.equal(nextAgentStatus(prev, { type: "start", agent: "claude" }, 99), prev);
  // Outra IA na mesma aba (saiu do Claude, abriu o Codex): muda.
  assert.deepEqual(nextAgentStatus(prev, { type: "start", agent: "codex" }, 99), { agent: "codex", state: "running", since: 99 });
});

test("fim da aprovação: permitido/negado/cancelado → rodando; vencido → esperando; outro aberto → continua aprovação", () => {
  const perm: AgentStatus = { agent: "claude", state: "permission", since: 1 };
  for (const outcome of ["allow", "deny", "cancelled"] as const) {
    assert.equal(nextAgentStatus(perm, { type: "approval-done", agent: "claude", outcome, pendingLeft: 0 }, 2)?.state, "running", outcome);
  }
  assert.equal(nextAgentStatus(perm, { type: "approval-done", agent: "claude", outcome: "expired", pendingLeft: 0 }, 2)?.state, "waiting");
  assert.equal(nextAgentStatus(perm, { type: "approval-done", agent: "claude", outcome: "allow", pendingLeft: 1 }, 2), perm);
});

test("pedido cancelado depois de um terminou/esperando não ressuscita o rodando", () => {
  for (const state of ["done", "waiting"] as const) {
    const prev: AgentStatus = { agent: "claude", state, since: 1 };
    assert.equal(nextAgentStatus(prev, { type: "approval-done", agent: "claude", outcome: "cancelled", pendingLeft: 0 }, 2), prev);
  }
  assert.equal(nextAgentStatus(null, { type: "approval-done", agent: "agy", outcome: "cancelled", pendingLeft: 0 }, 2), null);
});

test("AgentBoard: aplica, avisa só quando muda, view com ago, remove ao fechar a aba", () => {
  let t = 1_000;
  let changes = 0;
  const board = new AgentBoard({ now: () => t, onChange: () => changes++ });
  assert.equal(board.apply(S, { type: "start", agent: "claude" }), true);
  assert.equal(board.apply(S, { type: "start", agent: "claude" }), false, "repetido não avisa");
  assert.equal(changes, 1);
  t = 4_000;
  assert.deepEqual(board.view(S), { agent: "claude", state: "running", ago: 3_000 });
  assert.equal(board.view(T), null);
  board.apply(T, { type: "permission", agent: "codex" });
  assert.equal(board.size, 2);
  assert.equal(board.remove(S), true);
  assert.equal(board.remove(S), false, "remover de novo não avisa");
  assert.equal(board.get(S), null);
  assert.equal(changes, 3);
});

test("AgentBoard: IA fora da lista fechada é ignorada; ago nunca negativo (relógio voltou)", () => {
  let t = 5_000;
  const board = new AgentBoard({ now: () => t });
  assert.equal(board.apply(S, { type: "start", agent: "aider" as never }), false);
  assert.equal(board.size, 0);
  board.apply(S, { type: "stop", agent: "claude" });
  t = 1_000;
  assert.equal(board.view(S)?.ago, 0);
});

test("agy entra no painel; idle tira o estado da aba (e avisa só se havia estado)", () => {
  let changes = 0;
  const board = new AgentBoard({ onChange: () => changes++ });
  assert.equal(board.apply(S, { type: "idle", agent: "agy" }), false, "idle sem estado: nada muda");
  assert.equal(changes, 0);
  assert.equal(board.apply(S, { type: "start", agent: "agy" }), true);
  assert.equal(board.get(S)?.agent, "agy");
  assert.equal(board.apply(S, { type: "idle", agent: "agy" }), true);
  assert.equal(board.get(S), null);
  assert.equal(changes, 2);
  assert.equal(nextAgentStatus({ agent: "agy", state: "done", since: 1 }, { type: "idle", agent: "agy" }, 2), null);
});

test("histórico (item 14): terminou e aprovação vencida, inclusive quando o estado não muda", () => {
  let t = 1_000;
  const board = new AgentBoard({ now: () => t });
  board.apply(S, { type: "stop", agent: "claude" });
  t = 2_000;
  assert.equal(board.apply(S, { type: "stop", agent: "claude" }), false, "dois terminou seguidos: estado igual");
  board.apply(T, { type: "permission", agent: "codex" });
  t = 3_000;
  board.apply(T, { type: "approval-done", agent: "codex", outcome: "expired", pendingLeft: 1 });
  assert.equal(board.get(T)?.state, "permission", "ainda há outro pedido aberto");
  for (const outcome of ["allow", "deny", "cancelled"] as const) {
    board.apply(T, { type: "approval-done", agent: "codex", outcome, pendingLeft: 0 });
  }
  board.apply(S, { type: "start", agent: "claude" });
  board.apply(S, { type: "waiting", agent: "claude" });
  t = 4_000;
  assert.deepEqual(board.history(), [
    { id: S, agent: "claude", kind: "done", ago: 3_000 },
    { id: S, agent: "claude", kind: "done", ago: 2_000 },
    { id: T, agent: "codex", kind: "expired", ago: 1_000 },
  ]);
});

test("histórico: fechar a aba apaga o dela; idle do agy não apaga; IA desconhecida não entra", () => {
  const board = new AgentBoard({ now: () => 1 });
  board.apply(S, { type: "stop", agent: "agy" });
  board.apply(S, { type: "idle", agent: "agy" });
  board.apply(T, { type: "stop", agent: "claude" });
  board.apply(T, { type: "stop", agent: "aider" as never });
  assert.deepEqual(board.history().map((e) => e.id), [S, T]);
  board.remove(S);
  assert.deepEqual(board.history().map((e) => e.id), [T]);
});

test("histórico: 20 por aba (as outras não perdem lugar), 200 no total e 24 h", () => {
  let t = 0;
  const board = new AgentBoard({ now: () => t });
  board.apply(T, { type: "stop", agent: "claude" });
  for (let i = 1; i <= 500; i++) {
    t = i;
    board.apply(S, { type: "stop", agent: "agy" });
  }
  const h = board.history();
  assert.equal(h.filter((e) => e.id === S).length, HISTORY_MAX_PER_TAB);
  assert.equal(h.filter((e) => e.id === T).length, 1, "a aba barulhenta não apagou a outra");
  assert.equal(h.at(-1)!.ago, 0, "ficam os mais novos");
  for (let i = 0; i < 300; i++) board.apply(`aba-${i}`, { type: "stop", agent: "claude" });
  assert.equal(board.history().length, HISTORY_MAX);
  t += HISTORY_MAX_AGE_MS + 1;
  assert.deepEqual(board.history(), []);
});

test("parada depois de terminar (aviso do Claude ~1 min depois) fica marcada; pergunta de verdade, não", () => {
  const board = new AgentBoard({ now: () => 1 });
  board.apply(S, { type: "stop", agent: "claude" });
  board.apply(S, { type: "waiting", agent: "claude" });
  assert.equal(board.get(S)?.state, "waiting", "o painel 🤖 segue igual");
  assert.equal(board.get(S)?.finished, true);
  board.apply(S, { type: "start", agent: "claude" });
  board.apply(S, { type: "waiting", agent: "claude" });
  assert.equal(board.get(S)?.finished, undefined, "pergunta no meio da tarefa");
  board.apply(T, { type: "stop", agent: "claude" });
  board.apply(T, { type: "waiting", agent: "codex" });
  assert.equal(board.get(T)?.finished, undefined, "outra IA na mesma aba");
});
