// @ts-check
/**
 * Navegador e editor de arquivos (TermPad 2.0, item 4): lógica pura, testada no Node.
 * A tela fica em app.js; aqui só decisões sem DOM.
 */

/**
 * `caminho:linha[:coluna]` na saída do terminal (erros de compilador, grep -n, testes).
 * O caminho precisa ter "/" ou extensão começando por letra: assim hora (12:30), IP:porta e
 * `localhost:3000` não viram link. Nada colado logo antes (evita pegar o meio de uma URL).
 */
const FILE_REF = /(?<![\w:/.~@%+-])((?:~\/|\.{1,2}\/|\/)?(?:[\w.@+-]+\/)*[\w@+-][\w.@+-]*)(?::(\d{1,7}))(?::(\d{1,5}))?/g;

/**
 * @param {string} line  texto de uma linha do terminal
 * @returns {{ start: number, end: number, text: string, path: string, line: number, col: number | null }[]}
 *   `start`/`end`: posições (fim exclusivo) dentro de `line`
 */
export function findFileRefs(line) {
  const out = [];
  // U+FE0E não ocupa coluna (symbols.js): fora, as posições batem com as da tela.
  const s = String(line ?? "").replaceAll("\ufe0e", "");
  for (const m of s.matchAll(FILE_REF)) {
    const path = m[1] ?? "";
    const lineNo = Number(m[2]);
    const leaf = path.split("/").pop() ?? "";
    const hasDir = path.includes("/");
    const hasExt = /\.[A-Za-z][A-Za-z0-9_-]*$/.test(leaf);
    if (!hasDir && !hasExt) continue;
    if (s.slice((m.index ?? 0) + m[0].length).startsWith("//")) continue; // "x:8080//" e afins
    if (/^\d+(\.\d+)*$/.test(path)) continue; // versão/IP
    if (!(lineNo >= 1)) continue;
    const start = m.index ?? 0;
    out.push({
      start,
      end: start + m[0].length,
      text: m[0],
      path,
      line: lineNo,
      col: m[3] ? Number(m[3]) : null,
    });
  }
  return out;
}

/**
 * Tipo de quebra de linha. "mixed" (CRLF junto com LF, ou CR sozinho) abre só para leitura:
 * o campo de texto do navegador troca tudo por LF e não teria como devolver cada linha igual.
 * @param {string} text
 * @returns {"lf" | "crlf" | "mixed" | "none"}
 */
export function detectEol(text) {
  const t = String(text ?? "");
  const crlf = /\r\n/.test(t);
  const lone = /\r(?!\n)|(?<!\r)\n/.test(t);
  const loneCr = /\r(?!\n)/.test(t);
  if (loneCr || (crlf && lone)) return "mixed";
  if (crlf) return "crlf";
  if (lone) return "lf";
  return "none";
}

/** Pasta de cima ("" = raiz). @param {string} path */
export function parentPath(path) {
  const parts = String(path ?? "").split("/").filter(Boolean);
  parts.pop();
  return parts.join("/");
}

/** @param {string} dir @param {string} name */
export function joinPath(dir, name) {
  const d = String(dir ?? "").replace(/\/+$/, "");
  return d ? `${d}/${name}` : String(name);
}

/** Caminho para mostrar na tela (a raiz aparece como "~"). @param {string} path */
export function displayPath(path) {
  const p = String(path ?? "");
  return p ? `~/${p}` : "~";
}

/** Caminho que vai para a API (sempre relativo à raiz, com "~/"). @param {string} path */
export function apiPath(path) {
  return displayPath(path);
}

/** @param {number} bytes */
export function formatSize(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1).replace(/\.0$/, "")} KB`;
  return `${(n / 1024 / 1024).toFixed(1).replace(/\.0$/, "")} MB`;
}

/**
 * Posição (em caracteres do campo de texto, já com LF) do começo da linha `line` (1 = primeira).
 * Linha além do fim vai para o fim.
 * @param {string} text @param {number} line
 */
export function lineOffset(text, line) {
  const t = String(text ?? "");
  let offset = 0;
  for (let i = 1; i < line; i++) {
    const next = t.indexOf("\n", offset);
    if (next === -1) return t.length;
    offset = next + 1;
  }
  return offset;
}

/** Linha (1 = primeira) de uma posição no campo de texto. @param {string} text @param {number} offset */
export function lineAt(text, offset) {
  const t = String(text ?? "").slice(0, Math.max(0, offset));
  let n = 1;
  for (const ch of t) if (ch === "\n") n++;
  return n;
}

/**
 * Mensagem para o usuário a partir da resposta da API (sem ecoar nada vindo do servidor além do código).
 * @param {number} status @param {string} [error]
 */
export function filesErrorMessage(status, error = "") {
  switch (error) {
    case "forbidden_path":
      return "Fora da pasta permitida ou protegido (chaves, tokens, .env). Nada foi aberto.";
    case "not_found":
      return "Arquivo ou pasta não encontrado.";
    case "not_text":
      return "Arquivo binário ou sem UTF-8: não abre como texto.";
    case "file_too_large":
      return "Arquivo grande demais para o editor (máximo 1 MB).";
    case "not_a_file":
      return "Isto é uma pasta, não um arquivo.";
    case "not_a_dir":
      return "Isto é um arquivo, não uma pasta.";
    case "invalid_path":
      return "Caminho inválido.";
    case "read_only_path":
      return "Dentro de .git o editor só lê.";
    case "changed":
      return "O arquivo mudou por fora desde que você abriu. Nada foi gravado.";
    case "no_backup":
      return "Não há versão anterior para desfazer (ou o arquivo mudou depois do último salvar).";
    case "files_disabled":
      return "Navegador de arquivos desligado no Mac (TERMPAD_FILES_DIR=off).";
    case "backup_unavailable":
    case "backup_failed":
      return "Não deu para guardar a versão anterior: por segurança nada foi gravado.";
    default:
      return status === 401 ? "Acesso recusado: conecte de novo." : `Falha (${status}). Nada foi gravado.`;
  }
}

/**
 * Aviso depois de salvar.
 * @param {string[]} warnings
 */
export function saveWarningMessage(warnings) {
  const w = Array.isArray(warnings) ? warnings : [];
  if (w.includes("concurrent_write")) {
    return "Outro programa gravou neste arquivo no mesmo instante. A gravação dele ficou guardada no backup (~/.termpad/backups).";
  }
  if (w.includes("changed_after")) return "Salvo, mas outro programa alterou o arquivo logo depois. Recarregue para ver.";
  return "";
}

/**
 * Texto do campo "Abrir caminho": `caminho`, `caminho:linha` ou `caminho:linha:coluna`.
 * Aceita o que se copia de uma resposta do Claude ou de um erro de compilador: tira aspas, crases,
 * parênteses em volta e o ":" que sobra no fim (`README.md:7:`). Nada com caractere de controle.
 * @param {string} raw
 * @returns {{ path: string, line: number | null, col: number | null } | null}
 */
export function parseOpenInput(raw) {
  let t = String(raw ?? "").trim();
  if (!t || t.length > 1024 || /[\x00-\x1f\x7f]/.test(t)) return null;
  for (let i = 0; i < 3; i++) {
    const m = /^(["'`(\[])([\s\S]*)(["'`)\]])$/.exec(t);
    if (!m) break;
    t = m[2].trim();
  }
  t = t.replace(/:+$/, "");
  const m = /^(.*?):(\d{1,7})(?::(\d{1,5}))?$/.exec(t);
  if (m && m[1]) {
    const line = Number(m[2]);
    return { path: m[1], line: line >= 1 ? line : null, col: line >= 1 && m[3] ? Number(m[3]) : null };
  }
  return t ? { path: t, line: null, col: null } : null;
}

/** Caminho relativo (procurado a partir da pasta atual da aba)? @param {string} path */
export function isRelativePath(path) {
  const p = String(path ?? "");
  return p !== "" && !p.startsWith("/") && p !== "~" && !p.startsWith("~/");
}

/**
 * Mensagem de erro ao abrir um caminho vindo da aba (link ou "Abrir caminho"). Para caminho relativo
 * não encontrado, diz de onde procurou: o link pode ser de antes de um `cd`.
 * @param {number} status @param {string} [error] @param {string} [path] @param {string} [base] pasta da aba (relativa à raiz)
 */
export function openErrorMessage(status, error = "", path = "", base = undefined) {
  if (error === "not_found" && typeof base === "string" && isRelativePath(path)) {
    return `Não encontrado a partir da pasta atual da aba (${displayPath(base)}). Se o link é de antes de um cd, use o caminho completo em "Abrir caminho".`;
  }
  return filesErrorMessage(status, error);
}
