// @ts-check
/**
 * Workspaces no app (item 8): pedido de salvar e plano de restauração. Módulo puro (sem DOM),
 * testado em test/workspaces-client.test.ts. Restaurar só abre abas novas nas pastas guardadas:
 * nunca fecha as abertas, nunca digita nem roda comando.
 */

/**
 * @typedef {{ name: string; dir: string | null }} WorkspaceTab
 * @typedef {{ name: string; tabs: WorkspaceTab[]; active: number; split: number | null }} Workspace
 */

/** Sem `max` do Mac (servidor antigo): o padrão dele. */
export const DEFAULT_MAX_SESSIONS = 20;

/**
 * Corpo do PUT /api/workspaces a partir das abas abertas.
 * @param {string} name
 * @param {Array<{ sessionId: string | null; name: string }>} tabs
 * @param {number} activeIndex
 * @param {number} splitIndex -1 = sem split
 */
export function buildSaveRequest(name, tabs, activeIndex, splitIndex) {
  const limited = tabs.slice(0, 9);
  const active = activeIndex >= 0 && activeIndex < limited.length ? activeIndex : 0;
  const split = splitIndex >= 0 && splitIndex < limited.length && splitIndex !== active ? splitIndex : null;
  return {
    name: name.trim(),
    tabs: limited.map((t) => ({ session: t.sessionId, name: t.name })),
    active,
    split,
  };
}

/**
 * Valida o que veio do Mac (defesa extra: o Mac já valida). Inválido = fora da lista.
 * @param {unknown} data
 * @returns {Workspace[]}
 */
export function parseWorkspaceList(data) {
  const list = /** @type {{ workspaces?: unknown } | null} */ (data)?.workspaces;
  if (!Array.isArray(list)) return [];
  /** @type {Workspace[]} */
  const out = [];
  for (const w of list) {
    if (!w || typeof w.name !== "string" || !w.name || !Array.isArray(w.tabs) || w.tabs.length === 0) continue;
    /** @type {WorkspaceTab[]} */
    const tabs = [];
    let ok = true;
    for (const t of w.tabs) {
      if (!t || typeof t.name !== "string" || !t.name || !(t.dir === null || typeof t.dir === "string")) {
        ok = false;
        break;
      }
      tabs.push({ name: t.name, dir: t.dir });
    }
    if (!ok) continue;
    const active = Number.isInteger(w.active) && w.active >= 0 && w.active < tabs.length ? w.active : 0;
    const split = Number.isInteger(w.split) && w.split >= 0 && w.split < tabs.length && w.split !== active ? w.split : null;
    out.push({ name: w.name, tabs, active, split });
  }
  return out;
}

/**
 * Plano de restauração: quantas abas cabem (o Mac limita o total) e quais ficam de fora.
 * A ativa entra primeiro, depois a do split, depois as outras na ordem.
 * @param {Workspace} ws
 * @param {number} openTabs abas já abertas
 * @param {number} maxSessions
 * @returns {{ open: Array<WorkspaceTab & { index: number }>; skipped: number; activeIndex: number; splitIndex: number | null }}
 */
export function planRestore(ws, openTabs, maxSessions) {
  const free = Math.max(0, maxSessions - openTabs);
  const order = [ws.active, ...(ws.split === null ? [] : [ws.split])];
  ws.tabs.forEach((_, i) => {
    if (!order.includes(i)) order.push(i);
  });
  const chosen = new Set(order.slice(0, free));
  const open = ws.tabs.map((t, index) => ({ ...t, index })).filter((t) => chosen.has(t.index));
  return {
    open,
    skipped: ws.tabs.length - open.length,
    activeIndex: chosen.has(ws.active) ? ws.active : -1,
    splitIndex: ws.split !== null && chosen.has(ws.split) ? ws.split : null,
  };
}

/**
 * Nome a dar à aba restaurada. Nome automático do Mac ("zsh 3") não é imposto: o Mac dá o próximo
 * número livre, e a aba restaurada não repete o nome de uma aba que já está aberta. Nome escolhido
 * por você ("servidor", "api") volta igual.
 * @param {string} name nome guardado no workspace
 * @returns {string | null} null = deixar o nome que o Mac der
 */
export function restoredTabName(name) {
  return /^zsh [1-9]\d{0,5}$/.test(name) ? null : name;
}

/**
 * Aviso no terminal quando o Mac recusou a pasta da aba (`cw: "refused"` no { t: "s" }).
 * @param {unknown} msg
 * @param {string | null} dir pasta pedida
 * @returns {string | null}
 */
export function refusedCwdNotice(msg, dir) {
  if (!msg || typeof msg !== "object" || /** @type {{ cw?: unknown }} */ (msg).cw !== "refused") return null;
  const shown = (dir ?? "").replace(/[\x00-\x1f\x7f]/g, "");
  return (
    `\x1b[33m[A pasta ${shown || "pedida"} não está disponível no Mac (fora da raiz de arquivos, ` +
    "protegida ou apagada). A aba abriu na pasta padrão.]\x1b[0m\r\n"
  );
}

/** Mensagem para os erros do Mac ao salvar/apagar. @param {number} status @param {string | undefined} error */
export function workspaceErrorMessage(status, error) {
  if (status === 409 && error === "too_many") return "Limite de 20 workspaces. Apague um antes de salvar outro.";
  if (status === 409 && error === "unreadable") return "O arquivo ~/.termpad/workspaces.json está ilegível no Mac; nada foi gravado por cima.";
  if (status === 404) return "Esse workspace não existe mais.";
  if (status === 400) return "Nome ou abas inválidos.";
  if (status === 503) return "Workspaces desligados neste Mac.";
  return "Não deu para falar com o Mac. Tente de novo.";
}
