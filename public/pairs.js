// @ts-check
/**
 * Pares de abas divididas (item 8b). Módulo puro (sem DOM), testado em test/pairs-client.test.ts.
 *
 * A divisão da tela deixa de ser uma configuração única ("a aba secundária") e vira uma lista de
 * pares que ficam juntos: abrir qualquer aba de um par mostra as duas, cada uma sempre do mesmo
 * lado (o lado é decidido ao criar o par e não muda depois). Aba sem par ocupa a tela toda; os
 * outros pares continuam existindo em segundo plano. Cada par tem uma cor, usada na barra de abas.
 *
 * As funções devolvem listas novas (não alteram a recebida), para o app trocar a lista inteira.
 */

/**
 * @template T
 * @typedef {{ left: T; right: T; color: number }} Pair
 */

/**
 * Cores dos pares (R, G, B): na barra, texto nesta cor e fundo nela mesma, transparente.
 * Tons médios, legíveis no tema escuro e no claro.
 */
export const PAIR_COLORS = /** @type {const} */ ([
  [61, 156, 245], // azul
  [235, 140, 52], // laranja
  [176, 110, 240], // roxo
  [32, 178, 150], // verde-água
  [232, 84, 128], // rosa
  [196, 160, 30], // mostarda
]);

/** Até quantos pares (9 abas no workspace = 4 pares e uma solta). */
export const MAX_PAIRS = 4;

/**
 * Par de uma aba, ou null se ela está solta.
 * @template T
 * @param {ReadonlyArray<Pair<T>>} pairs
 * @param {T} tab
 * @returns {Pair<T> | null}
 */
export function pairOf(pairs, tab) {
  return pairs.find((p) => p.left === tab || p.right === tab) ?? null;
}

/**
 * A outra aba do par (null = solta).
 * @template T
 * @param {ReadonlyArray<Pair<T>>} pairs
 * @param {T} tab
 */
export function partnerOf(pairs, tab) {
  const p = pairOf(pairs, tab);
  if (!p) return null;
  return p.left === tab ? p.right : p.left;
}

/**
 * Abas sem par, na ordem da barra.
 * @template T
 * @param {ReadonlyArray<T>} tabs
 * @param {ReadonlyArray<Pair<T>>} pairs
 */
export function looseTabs(tabs, pairs) {
  return tabs.filter((t) => !pairOf(pairs, t));
}

/**
 * Parceira para uma aba solta: a aba solta mais próxima à direita na barra; se não houver, a mais
 * próxima à esquerda; se não houver nenhuma, null (o app abre uma aba nova).
 * @template T
 * @param {ReadonlyArray<T>} tabs
 * @param {ReadonlyArray<Pair<T>>} pairs
 * @param {T} tab
 * @returns {T | null}
 */
export function pickPartner(tabs, pairs, tab) {
  const idx = tabs.indexOf(tab);
  if (idx === -1 || pairOf(pairs, tab)) return null;
  for (let i = idx + 1; i < tabs.length; i++) {
    if (!pairOf(pairs, tabs[i])) return tabs[i];
  }
  for (let i = idx - 1; i >= 0; i--) {
    if (!pairOf(pairs, tabs[i])) return tabs[i];
  }
  return null;
}

/**
 * Cor livre para um par novo: a primeira que nenhum par usa (todas em uso = a menos usada).
 * @template T
 * @param {ReadonlyArray<Pair<T>>} pairs
 */
export function freeColor(pairs) {
  const counts = PAIR_COLORS.map((_, i) => pairs.filter((p) => p.color === i).length);
  const min = Math.min(...counts);
  return counts.indexOf(min);
}

/**
 * Junta duas abas soltas num par. A que vem antes na barra fica à esquerda, e o lado não muda
 * mais. Aba já em par, aba repetida, aba fora da lista ou limite de pares = lista sem mudança.
 * @template T
 * @param {ReadonlyArray<Pair<T>>} pairs
 * @param {ReadonlyArray<T>} tabs
 * @param {T} a
 * @param {T} b
 * @returns {Pair<T>[]}
 */
export function addPair(pairs, tabs, a, b) {
  const ia = tabs.indexOf(a);
  const ib = tabs.indexOf(b);
  if (a === b || ia === -1 || ib === -1 || pairOf(pairs, a) || pairOf(pairs, b) || pairs.length >= MAX_PAIRS) {
    return [...pairs];
  }
  const [left, right] = ia < ib ? [a, b] : [b, a];
  return [...pairs, { left, right, color: freeColor(pairs) }];
}

/**
 * Desfaz o par da aba (fechar a aba ou `Cmd+\` numa aba com par): a outra fica sozinha.
 * @template T
 * @param {ReadonlyArray<Pair<T>>} pairs
 * @param {T} tab
 * @returns {Pair<T>[]}
 */
export function removeTab(pairs, tab) {
  return pairs.filter((p) => p.left !== tab && p.right !== tab);
}

/**
 * Tira os pares com aba que não está mais aberta.
 * @template T
 * @param {ReadonlyArray<Pair<T>>} pairs
 * @param {ReadonlyArray<T>} tabs
 * @returns {Pair<T>[]}
 */
export function prunePairs(pairs, tabs) {
  return pairs.filter((p) => tabs.includes(p.left) && tabs.includes(p.right));
}

/**
 * O que a tela mostra com esta aba ativa: as duas do par (cada uma no seu lado) ou só ela.
 * @template T
 * @param {ReadonlyArray<Pair<T>>} pairs
 * @param {T | null} active
 * @returns {{ left: T; right: T } | null} null = tela toda para a ativa
 */
export function layoutFor(pairs, active) {
  if (active === null) return null;
  const p = pairOf(pairs, active);
  return p ? { left: p.left, right: p.right } : null;
}

/**
 * Pares como índices das abas (para salvar no workspace). Só entram pares com as duas abas
 * entre as `limit` primeiras.
 * @template T
 * @param {ReadonlyArray<Pair<T>>} pairs
 * @param {ReadonlyArray<T>} tabs
 * @param {number} [limit]
 * @returns {Array<[number, number]>}
 */
export function pairsToIndices(pairs, tabs, limit = tabs.length) {
  /** @type {Array<[number, number]>} */
  const out = [];
  for (const p of pairs) {
    const l = tabs.indexOf(p.left);
    const r = tabs.indexOf(p.right);
    if (l !== -1 && r !== -1 && l < limit && r < limit) out.push([l, r]);
  }
  return out;
}

/**
 * Pares a partir de índices (workspace restaurado). Índice inválido, aba repetida ou aba que
 * ficou de fora (`byIndex` sem ela) = par ignorado.
 * @template T
 * @param {ReadonlyArray<readonly [number, number]>} indices
 * @param {(i: number) => T | undefined} byIndex
 * @returns {Pair<T>[]}
 */
export function pairsFromIndices(indices, byIndex) {
  /** @type {Pair<T>[]} */
  const out = [];
  /** @type {Set<T>} */
  const used = new Set();
  for (const [l, r] of indices) {
    const left = byIndex(l);
    const right = byIndex(r);
    if (left === undefined || right === undefined || left === right || used.has(left) || used.has(right)) continue;
    if (out.length >= MAX_PAIRS) break;
    used.add(left);
    used.add(right);
    out.push({ left, right, color: freeColor(out) });
  }
  return out;
}

/**
 * Acrescenta pares prontos (workspace restaurado) mantendo o lado de cada aba como foi salvo.
 * Cada um ganha uma cor livre; par com aba que já tem par, ou acima do limite, fica de fora.
 * @template T
 * @param {ReadonlyArray<Pair<T>>} pairs
 * @param {ReadonlyArray<Pair<T>>} extra
 * @returns {Pair<T>[]}
 */
export function appendPairs(pairs, extra) {
  /** @type {Pair<T>[]} */
  const out = [...pairs];
  for (const p of extra) {
    if (out.length >= MAX_PAIRS || p.left === p.right || pairOf(out, p.left) || pairOf(out, p.right)) continue;
    out.push({ left: p.left, right: p.right, color: freeColor(out) });
  }
  return out;
}

/**
 * Pares para guardar no aparelho (localStorage), pelos ids das sessões do Mac: assim eles voltam
 * quando o app ou a página reabre. Aba ainda sem id não entra.
 * @template T
 * @param {ReadonlyArray<Pair<T>>} pairs
 * @param {(tab: T) => string | null} idOf
 * @returns {string}
 */
export function serializePairs(pairs, idOf) {
  /** @type {Array<[string, string, number]>} */
  const out = [];
  for (const p of pairs) {
    const l = idOf(p.left);
    const r = idOf(p.right);
    if (l && r) out.push([l, r, p.color]);
  }
  return JSON.stringify(out);
}

/**
 * Pares guardados de volta, para as abas que ainda existem. Texto ilegível, item malformado, aba
 * que não existe mais ou aba repetida = ignorado (nunca quebra a abertura do app).
 * @template T
 * @param {string | null} text
 * @param {(id: string) => T | undefined} byId
 * @returns {Pair<T>[]}
 */
export function restorePairs(text, byId) {
  if (!text) return [];
  /** @type {unknown} */
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return [];
  }
  if (!Array.isArray(data)) return [];
  /** @type {Pair<T>[]} */
  const out = [];
  for (const item of data) {
    if (out.length >= MAX_PAIRS) break;
    if (!Array.isArray(item) || item.length !== 3 || typeof item[0] !== "string" || typeof item[1] !== "string") continue;
    const left = byId(item[0]);
    const right = byId(item[1]);
    if (left === undefined || right === undefined || left === right || pairOf(out, left) || pairOf(out, right)) continue;
    const c = item[2];
    const color = Number.isInteger(c) && c >= 0 && c < PAIR_COLORS.length && !out.some((p) => p.color === c) ? c : freeColor(out);
    out.push({ left, right, color });
  }
  return out;
}
