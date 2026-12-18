/** Item 9: painel dos agentes no iPad — lógica pura (public/agents.js) e garantias da tela. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
// @ts-ignore: módulo JS do navegador, testado direto no Node.
import { AGENT_LABELS, badgeCount, dotClass, formatAgo, needsYou, parseAgentRows, parseSeen, pruneSeen, rowDetail, sortAgentRows, STATE_INFO } from "../public/agents.js";
// @ts-ignore: módulo JS do navegador.
import { PALETTE_ACTIONS } from "../public/palette.js";
import { ROUTES } from "../src/static.ts";
import { AGENT_STATES, PANEL_AGENTS } from "../src/agent-state.ts";

const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
const app = read("../public/app.js");
const html = read("../public/index.html");
const css = read("../public/style.css");

const A = "11111111-2222-4333-8444-555555555555";
const B = "22222222-2222-4333-8444-555555555555";
const C = "33333333-2222-4333-8444-555555555555";
const D = "44444444-2222-4333-8444-555555555555";
const E = "55555555-2222-4333-8444-555555555555";

test("estados e agentes do cliente = os do servidor (lista fechada dos dois lados)", () => {
  assert.deepEqual(Object.keys(STATE_INFO).sort(), [...AGENT_STATES].sort());
  assert.deepEqual(Object.keys(AGENT_LABELS).sort(), [...PANEL_AGENTS].sort());
});

test("parseAgentRows: ago vira since no relógio do iPad; linha estranha some; campo estranho = sem estado", () => {
  const rows = parseAgentRows(
    [
      { id: A, name: "api", agent: "claude", state: "done", ago: 3000 },
      { id: B, name: "web", agent: "hacker", state: "done", ago: 0 }, // IA desconhecida: sem estado
      { id: C, name: "x", agent: "codex", state: "dançando" }, // estado desconhecido: sem estado
      { id: "nao-e-uuid", name: "y" },
      { id: A, name: "duplicada" },
      { id: D, name: 42 },
      null,
      { id: E, name: "n".repeat(100), folder: "proj" },
    ],
    10_000,
  );
  assert.deepEqual(rows[0], { id: A, name: "api", agent: "claude", state: "done", since: 7000, folder: null });
  assert.deepEqual(rows[1], { id: B, name: "web", agent: null, state: null, since: null, folder: null });
  assert.equal(rows[2]!.state, null);
  assert.equal(rows.length, 4);
  assert.equal(rows[3]!.name.length, 40, "nome limitado");
  assert.equal(rows[3]!.folder, "proj");
  assert.deepEqual(parseAgentRows("lixo", 1), []);
  assert.deepEqual(parseAgentRows([{ id: A, name: "a", agent: "agy", state: "running", ago: -5 }], 100)[0]!.since, 100, "ago negativo = agora");
});

test("ordem: aprovação, esperando, terminou, rodando, sem agente; no mesmo estado, a mudança mais nova primeiro", () => {
  const r = (id: string, state: string | null, since: number, name = id) => ({ id, name, agent: state ? "claude" : null, state, since: state ? since : null, folder: null });
  const sorted = sortAgentRows([r(A, null, 0, "b"), r(B, "running", 5), r(C, "done", 1), r(D, "permission", 2), r(E, "done", 9)]);
  assert.deepEqual(sorted.map((x: any) => x.id), [D, E, C, B, A]);
});

test("formatAgo", () => {
  assert.equal(formatAgo(0), "agora");
  assert.equal(formatAgo(4_999), "agora");
  assert.equal(formatAgo(45_000), "há 45 s");
  assert.equal(formatAgo(3 * 60_000 + 10), "há 3 min");
  assert.equal(formatAgo(2 * 3_600_000), "há 2 h");
  assert.equal(formatAgo(-100), "agora");
});

test("selo: aprovação e espera sempre contam; terminou só até você ver a aba; rodando nunca", () => {
  const rows = [
    { id: A, name: "a", agent: "claude", state: "permission", since: 100, folder: null },
    { id: B, name: "b", agent: "agy", state: "waiting", since: 100, folder: null },
    { id: C, name: "c", agent: "codex", state: "done", since: 500, folder: null },
    { id: D, name: "d", agent: "claude", state: "running", since: 100, folder: null },
    { id: E, name: "e", agent: null, state: null, since: null, folder: null },
  ];
  assert.equal(badgeCount(rows, {}), 3);
  assert.equal(badgeCount(rows, { [C]: 600 }), 2, "viu depois de terminar: sai do selo");
  assert.equal(badgeCount(rows, { [C]: 400 }), 3, "viu antes de terminar: continua");
  assert.equal(needsYou(rows[0], { [A]: 999 }), true, "aprovação não some por ter visto");
});

test("rowDetail e dotClass", () => {
  const now = 100_000;
  assert.equal(rowDetail({ id: A, name: "a", agent: "agy", state: "waiting", since: now - 120_000, folder: "site" }, now), "agy · Esperando você · há 2 min · site");
  assert.equal(rowDetail({ id: A, name: "a", agent: null, state: null, since: null, folder: null }, now), "Sem agente");
  assert.equal(dotClass("permission"), "agent-permission");
  assert.equal(dotClass(null), "");
  for (const s of AGENT_STATES) assert.ok(css.includes(`.tab-dot.agent-${s}`), `cor do ponto para ${s}`);
});

test("visto: guardado só das abas que existem; arquivo estranho = vazio", () => {
  assert.deepEqual(pruneSeen({ [A]: 1, [B]: 2 }, [B, C]), { [B]: 2 });
  assert.deepEqual(parseSeen(JSON.stringify({ [A]: 5, lixo: 3, [B]: "x" })), { [A]: 5 });
  assert.deepEqual(parseSeen("{quebrado"), {});
  assert.deepEqual(parseSeen(null), {});
  assert.deepEqual(parseSeen("[1,2]"), {});
});

test("tela: botão 🤖 com selo, painel, paleta, rota estática e Esc fecha", () => {
  assert.match(html, /<button data-key="agents" id="agents-btn"[^>]*>🤖<span id="agents-badge" hidden><\/span><\/button>/);
  assert.match(html, /<section id="agents" hidden tabindex="-1" role="dialog"/);
  assert.ok(PALETTE_ACTIONS.some((a: any) => a.id === "action:agents" && a.label === "Painel dos agentes"));
  assert.match(app, /case "action:agents": openAgents\(\); break;/);
  assert.equal(ROUTES["/agents.js"]?.path.endsWith("public/agents.js"), true);
  assert.match(app, /else if \(msg\.t === "ag"\) \{\s*updateAgents\(msg\.s\);/);
});

test("painel nunca aprova nem digita nada e não usa innerHTML", () => {
  const start = app.indexOf("// === Painel dos agentes (item 9) ===");
  const end = app.indexOf("// === fim do painel dos agentes ===");
  assert.ok(start > 0 && end > start);
  const panel = app.slice(start, end);
  assert.ok(!panel.includes("innerHTML"), "só textContent");
  assert.ok(!/t:\s*"d"/.test(panel), "nunca manda decisão de aprovação");
  assert.ok(!/t:\s*"i"/.test(panel), "nunca digita na aba");
  assert.ok(!/\bsend\(/.test(panel), "nada vai para o terminal");
});

test("ponto do painel: a cor do estado não é coberta pelo cinza de 'sem estado'", () => {
  // Achado no teste no Chrome: `.agents-row .tab-dot { background }` vinha depois e apagava as cores.
  const rule = /\.agents-row \.tab-dot\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
  assert.ok(!/background/.test(rule), "a regra geral do ponto do painel não define cor");
  assert.match(css, /\.agents-row \.tab-dot:not\(\[class\*="agent-"\]\) \{ background: #333; \}/);
});
