// @ts-check
/**
 * Paleta de comandos (item 8): catálogo de itens e busca. Módulo puro (sem DOM), testado em
 * test/palette.test.ts. Nada aqui executa: o app só age quando o usuário escolhe um item com
 * Enter ou toque.
 */

export const MAX_PALETTE_RESULTS = 50;

/**
 * @typedef {"action" | "tab" | "snippet" | "workspace"} PaletteGroup
 * @typedef {{ id: string; group: PaletteGroup; label: string; hint: string }} PaletteItem
 */

/** Ações fixas. `id` = o que o app executa ao escolher. */
export const PALETTE_ACTIONS = Object.freeze([
  { id: "action:new-tab", group: "action", label: "Nova aba", hint: "Cmd+T · Ctrl+Shift+T" },
  { id: "action:close-tab", group: "action", label: "Fechar aba", hint: "Cmd+W · Ctrl+Shift+W" },
  { id: "action:split", group: "action", label: "Dividir tela", hint: "Cmd+\\ · Ctrl+Shift+\\" },
  { id: "action:find", group: "action", label: "Buscar no terminal", hint: "Cmd+F · Ctrl+Shift+F" },
  { id: "action:rename", group: "action", label: "Renomear aba", hint: "" },
  { id: "action:files", group: "action", label: "Arquivos do Mac", hint: "🗂" },
  { id: "action:git", group: "action", label: "Git", hint: "🔀" },
  { id: "action:ports", group: "action", label: "Portas abertas", hint: "🔌" },
  { id: "action:blocks", group: "action", label: "Blocos de comando", hint: "📦" },
  { id: "action:agents", group: "action", label: "Painel dos agentes", hint: "🤖" },
  { id: "action:reply", group: "action", label: "Responder à pergunta na tela", hint: "💬" },
  { id: "action:snippets", group: "action", label: "Comandos rápidos (snippets)", hint: "⚡" },
  { id: "action:upload", group: "action", label: "Enviar arquivo do iPad", hint: "📎" },
  { id: "action:download", group: "action", label: "Baixar arquivo do Mac", hint: "📥" },
  { id: "action:update-all", group: "action", label: "Atualizar tudo…", hint: "Ajuda · fecha as abas" },
  { id: "action:redeploy", group: "action", label: "Reinstalar o app do iPad…", hint: "pede confirmação" },
  { id: "action:theme", group: "action", label: "Escolher tema…", hint: "◐" },
  { id: "action:font-inc", group: "action", label: "Aumentar fonte", hint: "Cmd+=" },
  { id: "action:font-dec", group: "action", label: "Diminuir fonte", hint: "Cmd+-" },
].map((a) => Object.freeze(/** @type {PaletteItem} */ (a))));

/** Salvar workspace: logo depois das abas, à vista sem rolar (no iPad o teclado cobre o fim da lista). */
export const PALETTE_WS_SAVE = Object.freeze(
  /** @type {PaletteItem} */ ({ id: "action:ws-save", group: "workspace", label: "Salvar workspace…", hint: "abas, pastas e divisão" }),
);

/**
 * Monta a lista completa. Abas e snippets usam o índice no id (o app confere de novo ao executar).
 * @param {{
 *   tabs: Array<{ name: string; active: boolean }>;
 *   snippets: Array<{ label: string; cmd: string }>;
 *   workspaces: Array<{ name: string; tabs: unknown[] }>;
 *   functionKeys?: number;
 *   themes?: ReadonlyArray<{ id: string; label: string; active: boolean }>;
 * }} ctx
 * @returns {PaletteItem[]}
 */
export function buildPaletteItems(ctx) {
  /** @type {PaletteItem[]} */
  const items = [];
  ctx.tabs.forEach((t, i) => {
    items.push({ id: `tab:${i}`, group: "tab", label: `Ir para: ${t.name}`, hint: t.active ? "aba atual" : i < 9 ? `Cmd+${i + 1} · Alt+${i + 1}` : "" });
  });
  // Workspaces antes das ações: salvar e abrir ficam à vista sem rolar.
  for (const w of ctx.workspaces) {
    const n = w.tabs.length;
    items.push({ id: `ws-open:${w.name}`, group: "workspace", label: `Abrir workspace: ${w.name}`, hint: n === 1 ? "1 aba" : `${n} abas` });
  }
  items.push(PALETTE_WS_SAVE);
  items.push(...PALETTE_ACTIONS);
  for (const w of ctx.workspaces) {
    items.push({ id: `ws-delete:${w.name}`, group: "workspace", label: `Apagar workspace: ${w.name}`, hint: "pede confirmação" });
  }
  ctx.snippets.forEach((s, i) => {
    items.push({ id: `snippet:${i}`, group: "snippet", label: `Rodar: ${s.label}`, hint: s.cmd.trim() });
  });
  for (let i = 1; i <= (ctx.functionKeys ?? 0); i++) items.push({ id: `fkey:${i}`, group: "action", label: `Tecla F${i}`, hint: "" });
  // Por último: aparecem ao buscar "tema" ou o nome, sem empurrar o resto da lista.
  for (const t of ctx.themes ?? []) {
    items.push({ id: `theme:${t.id}`, group: "action", label: `Tema: ${t.label}`, hint: t.active ? "em uso" : "" });
  }
  return items;
}

/** Sem acento, minúsculo (busca "acao" acha "Ação"). @param {string} s */
export function foldText(s) {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

/**
 * Pontuação de `query` em `text` (maior = melhor; null = não combina). Ordem: começo do texto,
 * começo de palavra, trecho contínuo, letras na ordem (subsequência), com bônus para letras juntas.
 * @param {string} text
 * @param {string} query
 * @returns {number | null}
 */
export function scoreMatch(text, query) {
  const t = foldText(text);
  const q = foldText(query).replace(/\s+/g, " ").trim();
  if (!q) return 0;
  if (t.startsWith(q)) return 1000 - t.length;
  const words = t.split(/[^a-z0-9]+/).filter(Boolean);
  if (words.some((w) => w.startsWith(q))) return 800 - t.length;
  const at = t.indexOf(q);
  if (at !== -1) return 600 - at - t.length;
  // Cada palavra da busca no começo de alguma palavra do texto ("nov ab" → "Nova aba").
  const qWords = q.split(" ");
  if (qWords.length > 1 && qWords.every((qw) => words.some((w) => w.startsWith(qw)))) return 500 - t.length;
  // Letras na ordem.
  let ti = 0;
  let score = 0;
  let prev = -2;
  for (const ch of q.replace(/ /g, "")) {
    const found = t.indexOf(ch, ti);
    if (found === -1) return null;
    score += found === prev + 1 ? 5 : 1;
    prev = found;
    ti = found + 1;
  }
  return score - t.length / 10;
}

/**
 * Filtra e ordena. Busca vazia = ordem original. Busca olha rótulo e dica (dica vale menos).
 * Empate mantém a ordem original. No máximo `MAX_PALETTE_RESULTS`.
 * @param {PaletteItem[]} items
 * @param {string} query
 * @returns {PaletteItem[]}
 */
export function filterPalette(items, query) {
  if (!query.trim()) return items.slice(0, MAX_PALETTE_RESULTS);
  /** @type {Array<{ item: PaletteItem; score: number; i: number }>} */
  const scored = [];
  items.forEach((item, i) => {
    const byLabel = scoreMatch(item.label, query);
    const byHint = item.hint ? scoreMatch(item.hint, query) : null;
    const score = byLabel ?? (byHint === null ? null : byHint - 2000);
    if (score !== null) scored.push({ item, score, i });
  });
  scored.sort((a, b) => b.score - a.score || a.i - b.i);
  return scored.slice(0, MAX_PALETTE_RESULTS).map((s) => s.item);
}

/**
 * Próxima seleção com setas (dá a volta). Lista vazia = -1.
 * @param {number} current
 * @param {number} length
 * @param {1 | -1} delta
 */
export function moveSelection(current, length, delta) {
  if (length <= 0) return -1;
  if (current < 0) return delta === 1 ? 0 : length - 1;
  return (current + delta + length) % length;
}
