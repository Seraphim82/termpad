// @ts-check
/**
 * Workspaces no app (item 8): pedido de salvar e plano de restauração. Módulo puro (sem DOM),
 * testado em test/workspaces-client.test.ts. Restaurar só abre abas novas nas pastas guardadas:
 * nunca fecha as abertas, nunca digita nem roda comando.
 */

/**
 * @typedef {{ name: string; dir: string | null }} WorkspaceTab
 * @typedef {{ name: string; tabs: WorkspaceTab[]; active: number; pairs: Array<[number, number]> }} Workspace
 */

/** Até 4 pares por workspace (igual ao Mac). */
export const MAX_WORKSPACE_PAIRS = 4;

/**
 * Pares válidos para `len` abas: índices inteiros, distintos, cada aba em no máximo um par, até 4.
 * Os inválidos são descartados (o resto vale).
 * @param {unknown} raw
 * @param {number} len
 * @returns {Array<[number, number]>}
 */
export function cleanPairs(raw, len) {
  if (!Array.isArray(raw)) return [];
  /** @type {Set<number>} */
  const used = new Set();
  /** @type {Array<[number, number]>} */
  const out = [];
  for (const p of raw) {
    if (out.length >= MAX_WORKSPACE_PAIRS) break;
    if (!Array.isArray(p) || p.length !== 2) continue;
    const [l, r] = p;
    const ok = (/** @type {unknown} */ n) => Number.isInteger(n) && /** @type {number} */ (n) >= 0 && /** @type {number} */ (n) < len;
    if (!ok(l) || !ok(r) || l === r || used.has(l) || used.has(r)) continue;
    used.add(l);
    used.add(r);
    out.push([l, r]);
  }
  return out;
}

/** Sem `max` do Mac (servidor antigo): o padrão dele. */
export const DEFAULT_MAX_SESSIONS = 20;

/**
 * Corpo do PUT /api/workspaces a partir das abas abertas.
 * @param {string} name
 * @param {Array<{ sessionId: string | null; name: string }>} tabs
 * @param {number} activeIndex
 * @param {Array<[number, number]>} pairs pares como índices das abas ([esquerda, direita])
 */
export function buildSaveRequest(name, tabs, activeIndex, pairs) {
  const limited = tabs.slice(0, 9);
  const active = activeIndex >= 0 && activeIndex < limited.length ? activeIndex : 0;
  return {
    name: name.trim(),
    tabs: limited.map((t) => ({ session: t.sessionId, name: t.name })),
    active,
    pairs: cleanPairs(pairs, limited.length),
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
    // Mac antigo (item 8) ainda manda `split`: vira um par com a ativa (a que vem antes à esquerda).
    const legacy = Number.isInteger(w.split) && w.split !== active ? [[Math.min(active, w.split), Math.max(active, w.split)]] : [];
    out.push({ name: w.name, tabs, active, pairs: cleanPairs(Array.isArray(w.pairs) ? w.pairs : legacy, tabs.length) });
  }
  return out;
}

/**
 * Plano de restauração: quantas abas cabem (o Mac limita o total) e quais ficam de fora.
 * A ativa entra primeiro, depois a parceira dela, depois os outros pares (as duas abas juntas),
 * depois as soltas, na ordem. Par com aba de fora não volta (a que entrou fica solta).
 * @param {Workspace} ws
 * @param {number} openTabs abas já abertas
 * @param {number} maxSessions
 * @returns {{ open: Array<WorkspaceTab & { index: number }>; skipped: number; activeIndex: number; pairs: Array<[number, number]> }}
 */
export function planRestore(ws, openTabs, maxSessions) {
  const free = Math.max(0, maxSessions - openTabs);
  /** @type {number[]} */
  const order = [ws.active];
  const own = ws.pairs.find(([l, r]) => l === ws.active || r === ws.active);
  if (own) order.push(own[0] === ws.active ? own[1] : own[0]);
  for (const [l, r] of ws.pairs) {
    if (free - order.length >= 2 && !order.includes(l) && !order.includes(r)) order.push(l, r);
  }
  ws.tabs.forEach((_, i) => {
    if (!order.includes(i)) order.push(i);
  });
  const chosen = new Set(order.slice(0, free));
  const open = ws.tabs.map((t, index) => ({ ...t, index })).filter((t) => chosen.has(t.index));
  return {
    open,
    skipped: ws.tabs.length - open.length,
    activeIndex: chosen.has(ws.active) ? ws.active : -1,
    pairs: ws.pairs.filter(([l, r]) => chosen.has(l) && chosen.has(r)),
  };
}

/**
 * Nome a dar à aba restaurada. Nome automático do Mac ("zsh 3", "bash 3") não é imposto: o Mac dá o próximo
 * número livre, e a aba restaurada não repete o nome de uma aba que já está aberta. Nome escolhido
 * por você ("servidor", "api") volta igual.
 * @param {string} name nome guardado no workspace
 * @returns {string | null} null = deixar o nome que o Mac der
 */
export function restoredTabName(name) {
  return /^(zsh|bash|fish|sh|dash|ksh|PowerShell|shell) [1-9]\d{0,5}$/.test(name) ? null : name;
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

/**
 * Item 8b: o que dá para marcar ao salvar ("Salvar todos os pares?" → Não): cada par (as duas abas
 * juntas) e cada aba solta, entre as 9 primeiras, na ordem da barra.
 * @param {string[]} names nomes das abas abertas
 * @param {Array<[number, number]>} pairs pares como índices ([esquerda, direita])
 * @returns {Array<{ key: string; label: string; indices: number[] }>}
 */
export function saveUnits(names, pairs) {
  const count = Math.min(names.length, 9);
  const valid = cleanPairs(pairs, count);
  /** @type {Array<{ key: string; label: string; indices: number[] }>} */
  const out = [];
  /** @type {Set<number>} */
  const done = new Set();
  for (let i = 0; i < count; i++) {
    if (done.has(i)) continue;
    const p = valid.find(([l, r]) => l === i || r === i);
    if (p) {
      done.add(p[0]);
      done.add(p[1]);
      out.push({ key: `p:${p[0]}-${p[1]}`, label: `${names[p[0]]} + ${names[p[1]]}`, indices: [p[0], p[1]] });
    } else {
      done.add(i);
      out.push({ key: `t:${i}`, label: names[i], indices: [i] });
    }
  }
  return out;
}

/**
 * Só as abas marcadas, na ordem da barra, com os pares e a ativa renumerados.
 * `keys` null = tudo. A ativa que ficou de fora vira a primeira marcada. Nada marcado = null.
 * @template T
 * @param {T[]} tabs abas abertas (as 9 primeiras contam)
 * @param {number} activeIndex
 * @param {Array<[number, number]>} pairs
 * @param {Set<string> | null} keys
 * @returns {{ tabs: T[]; active: number; pairs: Array<[number, number]> } | null}
 */
export function selectForSave(tabs, activeIndex, pairs, keys) {
  const limited = tabs.slice(0, 9);
  const units = saveUnits(limited.map(() => ""), pairs);
  const chosen = new Set(units.filter((u) => keys === null || keys.has(u.key)).flatMap((u) => u.indices));
  if (chosen.size === 0) return null;
  const kept = limited.map((_, i) => i).filter((i) => chosen.has(i));
  const renumber = new Map(kept.map((old, i) => [old, i]));
  /** @type {Array<[number, number]>} */
  const outPairs = [];
  for (const [l, r] of cleanPairs(pairs, limited.length)) {
    const nl = renumber.get(l);
    const nr = renumber.get(r);
    if (nl !== undefined && nr !== undefined) outPairs.push([nl, nr]);
  }
  return { tabs: kept.map((i) => limited[i]), active: renumber.get(activeIndex) ?? 0, pairs: outPairs };
}
