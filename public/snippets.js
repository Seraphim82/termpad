// @ts-check
/**
 * Comandos rápidos (snippets) personalizáveis para disparar com 1 toque no iPad.
 * Módulo puro (sem DOM) testado em test/snippets.test.ts.
 */

export const MAX_SNIPPETS = 20;
const MAX_LABEL_LEN = 30;
const MAX_CMD_LEN = 200;

/**
 * @typedef {{ label: string; cmd: string }} Snippet
 */

/**
 * Voltar à última conversa de cada IA de terminal (na pasta atual). Útil quando a conversa
 * começou no Mac: encerre lá e continue no iPad com 1 toque.
 * @type {readonly Snippet[]}
 */
export const RESUME_SNIPPETS = Object.freeze([
  { label: "claude continuar", cmd: "claude --continue\r" },
  { label: "agy continuar", cmd: "agy --continue\r" },
  { label: "codex continuar", cmd: "codex resume --last\r" },
]);

/** @type {readonly Snippet[]} */
export const DEFAULT_SNIPPETS = Object.freeze([
  { label: "claude", cmd: "claude\r" },
  ...RESUME_SNIPPETS,
  { label: "git status", cmd: "git status\r" },
  { label: "npm check", cmd: "npm run check\r" },
  { label: "ls -la", cmd: "ls -la\r" },
  { label: "clear", cmd: "clear\r" },
]);

/** Sanitiza um comando de snippet, removendo caracteres de controle e garantindo Enter (\r) no final. @param {string} raw */
export function normalizeSnippetCmd(raw) {
  const clean = raw.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, "").trim().slice(0, MAX_CMD_LEN);
  return clean ? `${clean}\r` : "";
}

/** @param {string} raw */
export function normalizeSnippetLabel(raw) {
  return raw.replace(/[\x00-\x1f\x7f]/g, "").trim().slice(0, MAX_LABEL_LEN);
}

/**
 * Lê snippets salvos no localStorage:
 * - null/undefined (nunca salvou) ou JSON corrompido → devolve cópia de DEFAULT_SNIPPETS.
 * - "[]" (usuário apagou todos os snippets) → respeita a lista vazia [].
 * @param {string | null | undefined} rawJson
 * @returns {Snippet[]}
 */
export function parseSnippets(rawJson) {
  if (rawJson === null || rawJson === undefined || rawJson === "") {
    return DEFAULT_SNIPPETS.map((s) => ({ ...s }));
  }
  try {
    const arr = JSON.parse(rawJson);
    if (!Array.isArray(arr)) return DEFAULT_SNIPPETS.map((s) => ({ ...s }));
    /** @type {Snippet[]} */
    const valid = [];
    for (const item of arr) {
      if (!item || typeof item !== "object") continue;
      const label = typeof item.label === "string" ? normalizeSnippetLabel(item.label) : "";
      const cmd = typeof item.cmd === "string" ? normalizeSnippetCmd(item.cmd) : "";
      if (label && cmd) valid.push({ label, cmd });
      if (valid.length >= MAX_SNIPPETS) break;
    }
    return valid;
  } catch {
    return DEFAULT_SNIPPETS.map((s) => ({ ...s }));
  }
}

/**
 * Adiciona um novo snippet respeitando limites e sanitização.
 * @param {Snippet[]} list
 * @param {string} rawLabel
 * @param {string} rawCmd
 * @returns {Snippet[]}
 */
export function addSnippet(list, rawLabel, rawCmd) {
  const cmd = normalizeSnippetCmd(rawCmd);
  if (!cmd) return list.slice();
  const label = normalizeSnippetLabel(rawLabel) || normalizeSnippetLabel(rawCmd.trim());
  if (!label || list.length >= MAX_SNIPPETS) return list.slice();
  return [...list, { label, cmd }];
}

/** @param {Snippet[]} list @param {number} index @returns {Snippet[]} */
export function removeSnippet(list, index) {
  if (!Number.isInteger(index) || index < 0 || index >= list.length) return list.slice();
  return list.filter((_, i) => i !== index);
}

/**
 * Acrescenta ao fim os `extras` cujo comando ainda não está na lista (sem duplicar,
 * sem passar de MAX_SNIPPETS e sem mexer nos que o usuário já tem).
 * @param {Snippet[]} list
 * @param {readonly Snippet[]} extras
 * @returns {Snippet[]}
 */
export function mergeMissingSnippets(list, extras) {
  const out = list.slice();
  const have = new Set(out.map((s) => s.cmd));
  for (const e of extras) {
    if (out.length >= MAX_SNIPPETS) break;
    if (have.has(e.cmd)) continue;
    out.push({ label: e.label, cmd: e.cmd });
    have.add(e.cmd);
  }
  return out;
}
