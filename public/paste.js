// @ts-check
/**
 * Colagem segura (TermPad 2.0, item 1).
 *
 * Dor real: colar um script de várias linhas num terminal executava cada linha solta na hora.
 * Aqui fica só a lógica pura (testável no Node); a janela do editor fica em app.js.
 *
 * Regras:
 *  - Nada roda sozinho: texto com quebra de linha (ou caractere de controle) abre o editor, e só
 *    os botões "Inserir", "Executar" ou "Colar direto" mandam bytes para a aba.
 *  - App de tela cheia (vim, less, Codex…: buffer alternativo do terminal) recebe a colagem
 *    literal, sem editor e sem transformar o texto.
 *  - "Salvar como arquivo" grava os bytes originais (CRLF, tabs, emoji, aspas, heredoc).
 *  - Os avisos (controle/ESC, comandos destrutivos) são heurísticos: aviso, não garantia.
 */

/** Marcadores do "bracketed paste" (o shell recebe o texto como bloco, sem executar). */
export const PASTE_START = "\x1b[200~";
export const PASTE_END = "\x1b[201~";

/** Quebra de linha em qualquer formato (LF, CRLF ou CR solto). */
const LINE_BREAK = /\r\n|\r|\n/;

/**
 * Caracteres de controle que não são tab nem quebra de linha (inclui ESC e o C1, como o CSI \x9b),
 * e os de direção de texto invisíveis que disfarçam o que o comando faz ("Trojan Source").
 */
const CONTROL_CHARS = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u0080-\u009f‪-‮⁦-⁩]/g;

/**
 * Separador de linha/parágrafo do Unicode (U+2028/U+2029). O Notas do iPad usa no Shift+Enter;
 * parece quebra de linha, mas o shell não entende como tal (aparece como "<2028>").
 */
const UNICODE_SEPARATORS = /[\u2028\u2029]/g;

/** Marcadores de bracketed paste embutidos no texto (fechariam o bloco antes da hora). */
const EMBEDDED_MARKERS = /\x1b\[20[01]~/g;

/**
 * Comandos destrutivos óbvios. Heurística de propósito simples: pega o caso comum, não é
 * garantia de nada (o editor diz isso ao usuário).
 * @type {ReadonlyArray<{ label: string, re: RegExp }>}
 */
export const DESTRUCTIVE_PATTERNS = [
  { label: "rm recursivo/forçado (rm -r / -f)", re: /(^|[\s;&|(])rm\s+(-{1,2}[\w-]*\s+)*-{1,2}([a-zA-Z]*[rRf][a-zA-Z]*|recursive|force)\b/m },
  { label: "sudo (roda como administrador)", re: /(^|[\s;&|(])sudo\b/m },
  { label: "formatar disco (mkfs / diskutil erase)", re: /(^|[\s;&|(])(mkfs(\.\w+)?|diskutil\s+(erase\w*|zero\w*|partition\w*|secureErase))\b/im },
  { label: "dd gravando direto (dd of=)", re: /(^|[\s;&|(])dd\b[^\n]*\bof=/m },
  { label: "escrita direta em disco (> /dev/disk…)", re: />\s*\/dev\/(r?disk|sd[a-z]|nvme)/ },
  { label: "baixar e executar (curl/wget | sh)", re: /(^|[\s;&|(])(curl|wget)\b[^\n|]*\|\s*(sudo\s+)?(ba|z|da|k)?sh\b/m },
  { label: "git push forçado", re: /(^|[\s;&|(])git\s+push\b[^\n]*(\s--force(-with-lease)?\b|\s-f\b)/m },
  { label: "git reset --hard / git clean -f (apaga mudanças)", re: /(^|[\s;&|(])git\s+(reset\s+[^\n]*--hard\b|clean\s+-[a-zA-Z]*f)/m },
  { label: "permissão aberta (chmod 777)", re: /(^|[\s;&|(])chmod\s+(-[a-zA-Z]+\s+)*0?777\b/m },
  { label: "fork bomb", re: /:\s*\(\s*\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;\s*:/ },
];

/** @param {string} text */
function countLines(text) {
  if (!text) return 0;
  const parts = text.split(LINE_BREAK);
  // Quebra no fim não conta como linha a mais ("a\nb\n" = 2 linhas).
  if (parts.length > 1 && parts[parts.length - 1] === "") parts.pop();
  return parts.length;
}

/**
 * Descreve uma colagem: linhas, bytes e avisos.
 * @param {string} text
 * @returns {{ lines: number, bytes: number, hasLineBreak: boolean, controlChars: number, unicodeSeparators: number, embeddedMarkers: boolean, destructive: string[] }}
 */
export function analyzePaste(text) {
  const s = typeof text === "string" ? text : "";
  return {
    lines: countLines(s),
    bytes: new TextEncoder().encode(s).length,
    hasLineBreak: LINE_BREAK.test(s),
    controlChars: (s.match(CONTROL_CHARS) ?? []).length,
    unicodeSeparators: (s.match(UNICODE_SEPARATORS) ?? []).length,
    embeddedMarkers: new RegExp(EMBEDDED_MARKERS.source).test(s),
    destructive: DESTRUCTIVE_PATTERNS.filter((p) => p.re.test(s)).map((p) => p.label),
  };
}

/**
 * Textos dos avisos mostrados no editor (vazio = nada a avisar).
 * @param {ReturnType<typeof analyzePaste>} info
 * @returns {string[]}
 */
export function pasteWarnings(info) {
  /** @type {string[]} */
  const out = [];
  if (info.controlChars > 0) {
    out.push(
      `${info.controlChars} caractere(s) de controle invisível(is) (ESC ou similar): podem mexer no terminal.`,
    );
  }
  if (info.unicodeSeparators > 0) {
    out.push(
      `${info.unicodeSeparators} separador(es) de linha invisível(is) (comum em texto do Notas, Shift+Enter): ` +
        "parecem quebra de linha, mas o shell não entende e mostra <2028>. Troque por Enter no editor se for comando.",
    );
  }
  if (info.embeddedMarkers) {
    out.push("Marcador de colagem embutido no texto: será removido ao Inserir/Executar.");
  }
  for (const label of info.destructive) out.push(`Comando perigoso: ${label}.`);
  return out;
}

/**
 * O que fazer com uma colagem no terminal.
 *  - "literal": como sempre foi (uma linha simples, ou app de tela cheia).
 *  - "composer": abre o editor; nada é enviado antes de um botão.
 * @param {{ text: string, altBuffer: boolean }} p
 * @returns {"literal" | "composer" | "ignore"}
 */
export function pasteDecision({ text, altBuffer }) {
  if (typeof text !== "string" || text === "") return "ignore";
  if (altBuffer) return "literal";
  const info = analyzePaste(text);
  if (info.hasLineBreak || info.controlChars > 0 || info.unicodeSeparators > 0) return "composer";
  return "literal";
}

/** Tira quebras de linha do fim (o Enter, quando houver, é decisão do botão Executar). @param {string} text */
function trimTrailingBreaks(text) {
  return text.replace(/(\r\n|\r|\n)+$/, "");
}

/**
 * Bytes enviados à aba por "Inserir" (sem Enter), "Executar" (com Enter) ou "Colar direto".
 * Mesma conversão do xterm (quebra de linha → \r); aspas, tabs, emoji e heredoc intactos.
 * "Inserir" exige bracketed paste: sem ele, cada quebra de linha rodaria (retorna `null`).
 * @param {"insert" | "run" | "literal"} mode
 * @param {string} text
 * @param {boolean} bracketed  o programa da aba ligou o bracketed paste (zsh liga por padrão)
 * @returns {string | null}
 */
export function pastePayload(mode, text, bracketed) {
  const body = trimTrailingBreaks(String(text ?? "").replace(EMBEDDED_MARKERS, "")).replace(/\r?\n/g, "\r");
  if (mode === "insert") {
    if (!bracketed) return null;
    return body ? PASTE_START + body + PASTE_END : "";
  }
  if (mode === "literal") {
    // "Colar direto": como o xterm sempre colou (sem tirar o Enter do fim), mas sem marcador embutido.
    const raw = String(text ?? "").replace(EMBEDDED_MARKERS, "").replace(/\r?\n/g, "\r");
    if (!raw) return "";
    return bracketed ? PASTE_START + raw + PASTE_END : raw;
  }
  if (mode === "run") {
    if (!body) return "";
    return (bracketed ? PASTE_START + body + PASTE_END : body) + "\r";
  }
  return null;
}

/**
 * O campo de texto do navegador troca CRLF/CR por LF. Se o usuário não mexeu, vale o texto
 * original byte a byte; se mexeu num texto todo em CRLF, devolve o CRLF.
 * @param {string} original  o que veio da área de transferência
 * @param {string} edited    o valor atual do campo de texto
 */
export function composerText(original, edited) {
  const orig = String(original ?? "");
  const ed = String(edited ?? "");
  if (ed === orig.replace(/\r\n?/g, "\n")) return orig;
  const crlfOnly = /\r\n/.test(orig) && !/\r(?!\n)|(?<!\r)\n/.test(orig);
  return crlfOnly ? ed.replace(/\n/g, "\r\n") : ed;
}

/**
 * Nome sugerido para "Salvar como arquivo": extensão pelo shebang, data/hora local.
 * @param {string} text
 * @param {Date} [now]
 */
export function suggestPasteFilename(text, now = new Date()) {
  const first = String(text ?? "").split(LINE_BREAK, 1)[0] ?? "";
  let ext = ".txt";
  if (/^#!.*\bpython[\d.]*\b/.test(first)) ext = ".py";
  else if (/^#!.*\bnode\b/.test(first)) ext = ".js";
  else if (/^#!.*\b(ba|z|da|k)?sh\b/.test(first)) ext = ".sh";
  const p = (/** @type {number} */ n) => String(n).padStart(2, "0");
  const stamp = `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}`;
  return `colagem-${stamp}${ext}`;
}

/**
 * Bytes exatos (UTF-8) do que será salvo no Mac.
 * @param {string} text
 */
export function pasteFileBytes(text) {
  return new TextEncoder().encode(String(text ?? ""));
}

/**
 * Nome curto do Mac para o "Destino" do editor: IP fica inteiro (cortar no ponto mostraria só
 * "100"); nome (ex.: macbook.tail1234.ts.net) fica só com a primeira parte.
 * @param {string} hostname  location.hostname
 */
export function hostLabel(hostname) {
  const h = String(hostname ?? "").trim();
  if (!h) return "Mac";
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(h) || h.includes(":") || h.startsWith("[")) return h;
  return h.split(".")[0] || h;
}

/** Imagens que as IAs do terminal sabem ler. */
const IMAGE_EXT = Object.freeze({ "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp" });
export const MAX_PASTE_IMAGE_BYTES = 20 * 1024 * 1024;

/**
 * Colar imagem (item 15): há uma imagem e nenhum texto? Com os dois, vale o texto, como sempre foi.
 * @param {{ text: string, files: ArrayLike<{ type: string, size: number }> }} clip
 * @returns {{ kind: "none" } | { kind: "image", index: number } | { kind: "refused", reason: string }}
 */
export function pasteImageDecision({ text, files }) {
  const list = Array.from(files ?? []);
  if (text || !list.some((f) => f.type.startsWith("image/"))) return { kind: "none" };
  const index = list.findIndex((f) => Object.hasOwn(IMAGE_EXT, f.type));
  if (index === -1) return { kind: "refused", reason: "tipo de imagem não aceito (use PNG, JPEG, GIF ou WebP)" };
  if (/** @type {{ size: number }} */ (list[index]).size > MAX_PASTE_IMAGE_BYTES) return { kind: "refused", reason: "imagem muito grande (máximo 20 MB)" };
  return { kind: "image", index };
}

/** `colado-2026-12-26-171503.png`, na hora do iPad. @param {string} type @param {Date} [now] */
export function pastedImageName(type, now = new Date()) {
  const p = (/** @type {number} */ n) => String(n).padStart(2, "0");
  const day = `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
  const ext = Object.hasOwn(IMAGE_EXT, type) ? IMAGE_EXT[/** @type {keyof typeof IMAGE_EXT} */ (type)] : "png";
  return `colado-${day}-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}.${ext}`;
}
