// @ts-check
/**
 * Painel dos agentes (TermPad 2.0, item 9): lógica pura, testada no Node. A tela fica em app.js.
 *
 * O Mac manda, para cada aba, só o tipo do estado e qual IA (nada do que ela escreveu). Aqui:
 * validar, ordenar por urgência, rótulos, "há quanto tempo", o número do selo e o que já foi visto.
 */

/**
 * @typedef {"claude" | "codex" | "agy" | "gemini"} PanelAgent
 * @typedef {"permission" | "waiting" | "done" | "running"} AgentState
 * @typedef {{ id: string, name: string, agent: PanelAgent | null, state: AgentState | null,
 *   since: number | null, folder: string | null }} AgentRow
 *   `since` = quando entrou no estado, no relógio DESTE aparelho (calculado de `ago` ao receber).
 */

/** @type {Readonly<Record<PanelAgent, string>>} */
export const AGENT_LABELS = { claude: "Claude", codex: "Codex", agy: "agy", gemini: "Gemini" };

/** Ordem de urgência e rótulo de cada estado; sem estado vai por último. */
/** @type {Readonly<Record<AgentState, { label: string, order: number }>>} */
export const STATE_INFO = {
  permission: { label: "Pedindo aprovação", order: 0 },
  waiting: { label: "Esperando você", order: 1 },
  done: { label: "Terminou", order: 2 },
  running: { label: "Rodando", order: 3 },
};

const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MAX_NAME = 40;
const MAX_FOLDER = 255;

/**
 * Valida a lista vinda do Mac (`{ t: "ag", s }` ou `GET /api/agents`). Linha estranha é descartada;
 * campo estranho vira "sem estado". `now` = hora em que chegou (para transformar `ago` em `since`).
 * @param {unknown} raw @param {number} now
 * @returns {AgentRow[]}
 */
export function parseAgentRows(raw, now) {
  if (!Array.isArray(raw)) return [];
  /** @type {AgentRow[]} */ const out = [];
  const seen = new Set();
  for (const r of raw.slice(0, 100)) {
    if (!r || typeof r !== "object") continue;
    const o = /** @type {Record<string, unknown>} */ (r);
    if (typeof o.id !== "string" || !ID_RE.test(o.id) || seen.has(o.id)) continue;
    if (typeof o.name !== "string") continue;
    seen.add(o.id);
    const agent = typeof o.agent === "string" && o.agent in AGENT_LABELS ? /** @type {PanelAgent} */ (o.agent) : null;
    const state = typeof o.state === "string" && o.state in STATE_INFO ? /** @type {AgentState} */ (o.state) : null;
    const ago = typeof o.ago === "number" && Number.isFinite(o.ago) && o.ago >= 0 ? o.ago : 0;
    const folder = typeof o.folder === "string" && o.folder.length <= MAX_FOLDER ? o.folder : null;
    out.push({
      id: o.id,
      name: o.name.slice(0, MAX_NAME),
      agent: state && agent ? agent : null,
      state: state && agent ? state : null,
      since: state && agent ? now - ago : null,
      folder,
    });
  }
  return out;
}

/**
 * Mais urgente primeiro (aprovação, esperando, terminou, rodando, sem agente); no mesmo estado, a
 * mudança mais recente primeiro; sem estado, pelo nome. Não mexe na lista recebida.
 * @param {AgentRow[]} rows
 */
export function sortAgentRows(rows) {
  const order = (/** @type {AgentRow} */ r) => (r.state ? STATE_INFO[r.state].order : 9);
  return [...rows].sort((a, b) => order(a) - order(b) || (b.since ?? 0) - (a.since ?? 0) || a.name.localeCompare(b.name));
}

/** "agora", "há 45 s", "há 3 min", "há 2 h". @param {number} ms */
export function formatAgo(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 5) return "agora";
  if (s < 60) return `há ${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `há ${m} min`;
  return `há ${Math.floor(m / 60)} h`;
}

/**
 * Pede você? Aprovação e espera, sempre; "terminou" só se você ainda não viu a aba depois disso.
 * @param {AgentRow} row @param {Readonly<Record<string, number>>} seen  id → quando você viu a aba
 */
export function needsYou(row, seen) {
  if (row.state === "permission" || row.state === "waiting") return true;
  if (row.state === "done") return (seen[row.id] ?? 0) < (row.since ?? 0);
  return false;
}

/** Número do selo do botão 🤖. @param {AgentRow[]} rows @param {Readonly<Record<string, number>>} seen */
export function badgeCount(rows, seen) {
  return rows.filter((r) => needsYou(r, seen)).length;
}

/**
 * Linha de detalhe: "agy · Esperando você · há 2 min · pasta". Sem estado: "Sem agente".
 * @param {AgentRow} row @param {number} now
 */
export function rowDetail(row, now) {
  const parts = [];
  if (row.state && row.agent) {
    parts.push(AGENT_LABELS[row.agent], STATE_INFO[row.state].label, formatAgo(now - (row.since ?? now)));
  } else parts.push("Sem agente");
  if (row.folder) parts.push(row.folder);
  return parts.join(" · ");
}

/** Classe do ponto da aba na barra ("" = sem ponto de estado). @param {AgentState | null | undefined} state */
export function dotClass(state) {
  return state ? `agent-${state}` : "";
}

/**
 * Guarda "visto" só das abas que ainda existem (o arquivo não cresce para sempre).
 * @param {Readonly<Record<string, number>>} seen @param {Iterable<string>} liveIds
 * @returns {Record<string, number>}
 */
export function pruneSeen(seen, liveIds) {
  /** @type {Record<string, number>} */ const out = {};
  for (const id of liveIds) if (typeof seen[id] === "number") out[id] = seen[id];
  return out;
}

/** Lê o "visto" guardado no aparelho; qualquer coisa estranha = vazio. @param {string | null} raw */
export function parseSeen(raw) {
  try {
    const v = JSON.parse(raw ?? "");
    if (!v || typeof v !== "object" || Array.isArray(v)) return {};
    /** @type {Record<string, number>} */ const out = {};
    for (const [k, n] of Object.entries(v)) if (ID_RE.test(k) && typeof n === "number" && Number.isFinite(n)) out[k] = n;
    return out;
  } catch {
    return {};
  }
}
