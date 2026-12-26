// @ts-check
/**
 * Cartão "Enquanto você saiu" (TermPad 2.0, item 14): lógica pura, testada no Node. A tela fica em app.js.
 *
 * O Mac manda o estado atual de cada aba e o que terminou ou venceu, sempre com "há quanto tempo".
 * Aqui: ficar só com o tempo em que você esteve fora, juntar por aba, ordenar e escrever a linha.
 */
import { AGENT_LABELS, parseAgentRows } from "./agents.js?v=__VERSION__";

/**
 * @typedef {import("./agents.js").PanelAgent} PanelAgent
 * @typedef {{ id: string, name: string, agent: PanelAgent, state: "permission" | "waiting" | "done",
 *   at: number, expired: number, expiredAt: number | null }} AwayRow
 *   `at` = hora do estado, no relógio DESTE aparelho; `expired` = quantas aprovações venceram.
 */

/** Ausência menor que isto não mostra cartão (escolha do usuário: antes de 5 min é pouco andamento). */
export const MIN_AWAY_MS = 5 * 60_000;
const MAX_EVENTS = 200;
const ORDER = { permission: 0, waiting: 1, done: 2 };

/**
 * Hora de saída guardada no aparelho; vazia, estranha ou no futuro = nenhuma.
 * @param {string | null} raw @param {number} now
 */
export function parseMark(raw, now) {
  if (!raw || !/^\d{1,16}$/.test(raw)) return null;
  const n = Number(raw);
  return n > 0 && n <= now ? n : null;
}

/**
 * Hora a guardar ao sair: a de uma saída ainda não resumida, a do cartão que você não fechou, ou agora.
 * @param {number | null} pending @param {number | null} openCard @param {number} now
 */
export function leaveMark(pending, openCard, now) {
  return pending ?? openCard ?? now;
}

/**
 * Uma linha por aba com novidade entre `since` e `back`, a mais urgente primeiro.
 * @param {unknown} raw  resposta de GET /api/agents/history
 * @param {number} since quando você saiu @param {number} back quando voltou @param {number} now quando a resposta chegou
 * @returns {AwayRow[]}
 */
export function awayRows(raw, since, back, now) {
  if (!raw || typeof raw !== "object") return [];
  const data = /** @type {Record<string, unknown>} */ (raw);
  const inside = (/** @type {number} */ at) => at >= since && at <= back;

  /** @type {Map<string, { doneAt: number | null, expired: number, expiredAt: number | null, agent: PanelAgent }>} */
  const past = new Map();
  for (const e of Array.isArray(data.events) ? data.events.slice(-MAX_EVENTS) : []) {
    if (!e || typeof e !== "object" || typeof e.id !== "string") continue;
    if (typeof e.agent !== "string" || !Object.hasOwn(AGENT_LABELS, e.agent)) continue;
    if (e.kind !== "done" && e.kind !== "expired") continue;
    if (typeof e.ago !== "number" || !Number.isFinite(e.ago) || e.ago < 0) continue;
    const at = now - e.ago;
    if (!inside(at)) continue;
    const p = past.get(e.id) ?? { doneAt: null, expired: 0, expiredAt: null, agent: e.agent };
    p.agent = e.agent;
    if (e.kind === "done") p.doneAt = Math.max(p.doneAt ?? 0, at);
    else {
      p.expired++;
      p.expiredAt = Math.max(p.expiredAt ?? 0, at);
    }
    past.set(e.id, p);
  }

  // Terminou e só avisou que está parada: para você é "Terminou", não uma pergunta.
  const finished = new Set((Array.isArray(data.agents) ? data.agents : []).filter((r) => r?.finished === true).map((r) => r.id));

  /** @type {AwayRow[]} */ const out = [];
  for (const r of parseAgentRows(data.agents, now)) {
    const p = past.get(r.id);
    const expired = p?.expired ?? 0;
    const expiredAt = p?.expiredAt ?? null;
    const asks = r.state === "permission" || (r.state === "waiting" && !finished.has(r.id));
    if (asks && r.agent && r.since !== null && (inside(r.since) || expired > 0)) {
      out.push({ id: r.id, name: r.name, agent: r.agent, state: /** @type {"permission" | "waiting"} */ (r.state), at: r.since, expired, expiredAt });
    } else if (p && p.doneAt !== null) {
      out.push({ id: r.id, name: r.name, agent: p.agent, state: "done", at: p.doneAt, expired, expiredAt });
    } else if (p && expiredAt !== null) {
      // Venceu e a IA já seguiu (alguém respondeu no Mac): só a aprovação vencida é novidade.
      out.push({ id: r.id, name: r.name, agent: p.agent, state: "waiting", at: 0, expired, expiredAt });
    }
  }
  return out.sort((a, b) => rank(a) - rank(b) || (b.at || b.expiredAt || 0) - (a.at || a.expiredAt || 0));
}

/** Só aprovação vencida (at = 0) vem depois de quem espera e antes de quem terminou. @param {AwayRow} r */
function rank(r) {
  return r.at === 0 ? 1.5 : ORDER[r.state];
}

/** "14:32"; em outro dia, "25/12 14:32". @param {number} at @param {number} now */
export function formatClock(at, now) {
  const d = new Date(at);
  const two = (/** @type {number} */ n) => String(n).padStart(2, "0");
  const time = `${two(d.getHours())}:${two(d.getMinutes())}`;
  return d.toDateString() === new Date(now).toDateString() ? time : `${two(d.getDate())}/${two(d.getMonth() + 1)} ${time}`;
}

/** "Claude · Esperando você · desde 14:32 · 1 aprovação venceu (14:20)". @param {AwayRow} row @param {number} now */
export function awayDetail(row, now) {
  /** @type {string[]} */ const parts = [AGENT_LABELS[row.agent]];
  if (row.at > 0) {
    if (row.state === "done") parts.push(`Terminou · ${formatClock(row.at, now)}`);
    else parts.push(`${row.state === "permission" ? "Pedindo aprovação" : "Esperando você"} · desde ${formatClock(row.at, now)}`);
  }
  if (row.expiredAt !== null) {
    const what = row.expired === 1 ? "1 aprovação venceu" : `${row.expired} aprovações venceram`;
    parts.push(row.at > 0 ? `${what} (${formatClock(row.expiredAt, now)})` : `${what} · ${formatClock(row.expiredAt, now)}`);
  }
  return parts.join(" · ");
}
