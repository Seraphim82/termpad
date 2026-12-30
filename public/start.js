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
 *   `command` null = não digita nada (só o terminal, ou "Novo projeto", que antes pergunta o nome).
 */

/** @param {unknown} v */
const text = (v) => (typeof v === "string" ? v.trim().slice(0, 60) : "");

/**
 * Linhas do cartão a partir da resposta do computador. Lista vazia = sem cartão (nenhuma IA instalada ou
 * resposta estranha): a aba abre como sempre.
 * @param {unknown} data
 * @returns {{ folder: string, idle: boolean, items: StartItem[] }}
 */
export function startCard(data) {
  const d = /** @type {{ folder?: unknown, agents?: unknown, idle?: unknown, project?: unknown } | null} */ (typeof data === "object" ? data : null);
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
  if (items.length > 0 && d?.project === true) items.push({ id: "project", name: "Novo projeto", detail: "a IA pergunta, você responde", command: null });
  if (items.length > 0) items.push({ id: "shell", name: "Só terminal", detail: "", command: null });
  return { folder: text(d?.folder), idle: d?.idle === true, items };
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

/**
 * Comando do "Novo projeto". A entrevista abre no modelo mais simples, para gastar pouco (decisão do
 * usuário); ao sair dela, a montagem abre sozinha no modelo de sempre, se o PROJETO.md tiver sido gravado.
 * O caminho vem do computador: só entra se for uma pasta dentro de `Projetos`, com nome simples, e entre aspas.
 * @param {unknown} path
 * @param {(p: string) => string} quote
 * @returns {string | null}
 */
export function projectCommand(path, quote) {
  if (typeof path === "string" && /^[a-zA-Z]:\\(?:[^\x00-\x1f\x7f]*\\)?Projetos\\[a-z0-9]+(?:-[a-z0-9]+)*$/.test(path)) {
    // Windows: o PowerShell 5.1 não tem `&&` nem `||`.
    const dir = quote(path);
    return `Set-Location -LiteralPath ${dir}; if ($?) { claude --model haiku "/novo-projeto"; if ($LASTEXITCODE -eq 0 -and (Test-Path -LiteralPath ${quote(`${path}\\PROJETO.md`)})) { claude "/montar-operacao" } }; if (!(Test-Path -LiteralPath ${dir})) { Set-Location -LiteralPath $HOME }`;
  }
  if (typeof path !== "string" || !/^\/[^\x00-\x1f\x7f]*\/Projetos\/[a-z0-9]+(?:-[a-z0-9]+)*$/.test(path)) return null;
  // Caminho inteiro no `test` e volta para a pasta pessoal no fim: a pessoa pode ter mandado o projeto para a
  // lixeira, e o shell continuaria dentro dele, agora na lixeira.
  const dir = quote(path);
  return `cd ${dir} && claude --model haiku "/novo-projeto" && test -f ${dir}/PROJETO.md && claude "/montar-operacao"; test -d ${dir} || cd`;
}

/** @param {number} status @param {unknown} error */
export function projectError(status, error) {
  if (error === "exists") return "Já existe um projeto com esse nome. Escolha outro.";
  if (error === "invalid_name") return "Use letras ou números, até 60 caracteres.";
  return status === 0 ? "Sem conexão. Tente de novo." : "Não consegui criar a pasta. Nada foi alterado.";
}

/**
 * Quantas linhas o terminal precisa subir para a pergunta caber abaixo do cursor.
 * @param {{ rows: number, cursorY: number, needed: number }} s
 * @returns {{ lines: number, free: number, scroll: number }} `lines` = altura que ela terá
 */
export function startRoom({ rows, cursorY, needed }) {
  const lines = Math.max(1, Math.min(needed, rows - 1));
  const free = Math.max(0, rows - 1 - cursorY);
  return { lines, free, scroll: Math.max(0, lines - free) };
}
