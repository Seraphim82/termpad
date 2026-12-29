// @ts-check
/**
 * Cartão "Como você quer trabalhar?" (roteiro 2.6, item 9): lógica pura, testada no Node. A tela fica em
 * app.js.
 *
 * O computador só diz quais IAs tem; o nome e o comando saem desta lista fechada. Nada que venha do
 * servidor é digitado no terminal.
 */

/** @type {Readonly<Record<string, { name: string, command: string }>>} */
const AGENTS = Object.freeze({
  codex: { name: "Codex", command: "codex" },
  claude: { name: "Claude Code", command: "claude" },
  agy: { name: "Antigravity", command: "agy" },
  opencode: { name: "OpenCode", command: "opencode" },
});

/**
 * @typedef {{ id: string, name: string, detail: string, command: string | null }} StartItem
 *   `command` null = só o terminal.
 */

/** @param {unknown} v */
const text = (v) => (typeof v === "string" ? v.trim().slice(0, 60) : "");

/**
 * Linhas do cartão a partir da resposta do computador. Lista vazia = sem cartão (nenhuma IA instalada ou
 * resposta estranha): a aba abre como sempre.
 * @param {unknown} data
 * @returns {{ folder: string, items: StartItem[] }}
 */
export function startCard(data) {
  const d = /** @type {{ folder?: unknown, agents?: unknown } | null} */ (typeof data === "object" ? data : null);
  /** @type {StartItem[]} */
  const items = [];
  for (const a of Array.isArray(d?.agents) ? d.agents : []) {
    const id = a?.id;
    if (typeof id !== "string" || !Object.hasOwn(AGENTS, id) || items.some((i) => i.id === id)) continue;
    const model = text(a.model);
    const effort = text(a.effort);
    // Só um dos dois informado: o outro aparece como "padrão", para não parecer o que não é.
    const detail = model || effort ? `${model || "modelo padrão"} · ${effort || "esforço padrão"}` : "padrão";
    items.push({ id, name: AGENTS[id].name, detail, command: AGENTS[id].command });
  }
  if (items.length > 0) items.push({ id: "shell", name: "Só terminal", detail: "", command: null });
  return { folder: text(d?.folder), items };
}

/**
 * O que uma tecla faz com o cartão aberto. `pass`: a pessoa começou a digitar um comando; o cartão sai e a
 * tecla segue para o terminal, para nada do que ela escreve se perder.
 * @param {string} data o que o terminal ia mandar
 * @param {number} selected
 * @param {number} count
 * @returns {{ kind: "move", to: number } | { kind: "choose", index: number } | { kind: "shell" } | { kind: "ignore" } | { kind: "pass" }}
 */
export function startKey(data, selected, count) {
  // As setas mudam de forma quando o shell liga o "modo aplicação" (o zsh liga).
  if (data === "\x1b[A" || data === "\x1bOA") return { kind: "move", to: (selected - 1 + count) % count };
  if (data === "\x1b[B" || data === "\x1bOB") return { kind: "move", to: (selected + 1) % count };
  if (data === "\r") return { kind: "choose", index: selected };
  if (data === "\x1b") return { kind: "shell" };
  if (/^[0-9]$/.test(data)) {
    const index = Number(data) - 1;
    return index >= 0 && index < count ? { kind: "choose", index } : { kind: "ignore" };
  }
  return { kind: "pass" };
}
