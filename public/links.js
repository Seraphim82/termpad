// @ts-check
/**
 * Link inteiro (roteiro 2.6, item 6): lógica pura, testada no Node. A tela fica em app.js.
 *
 * Um link comprido ocupa várias linhas de dois jeitos:
 *  - o terminal quebrou (`wrapped`): é a mesma linha, com certeza;
 *  - o programa quebrou, com fim de linha de verdade, às vezes com recuo ou moldura: juntar é um
 *    palpite. Só entra quando a linha encheu a largura, e o resultado sai como `doubtful`.
 */

/** Segunda metade de um caractere largo: mantém uma posição do texto por coluna e não entra no link. */
const WIDE_TAIL = "\ufdd0";
/** Caractere que não coube numa posição só (o link que tiver um sai como duvidoso). */
const UNKNOWN = "\ufffd";

/** Fora de um link: espaço, aspas, sinais proibidos, molduras e caracteres invisíveis ou de direção. */
const RUN = /[^\s\x00-\x1f\x7f-\x9f"<>`{}|\\^\u00ab\u00bb\u200b-\u200f\u2018-\u201f\u202a-\u202e\u2060-\u2069\u2500-\u259f\ufeff]+/y;
const BAR = /[|│┃║┆┇┊┋╎╏▌▍▎▏▐▕]/;
/** Começo de link, ou só um pedaço de "https://" no fim da linha (o resto está na de baixo). */
const START = /https?:\/\/|(?<![A-Za-z0-9])(?:https?(?::\/?)?|htt?|h)(?=\s*(?:$|[|│┃║┆┇┊┋╎╏▌▍▎▏▐▕]))/gi;

/** Linhas que um link pode atravessar para cima da linha tocada. */
export const MAX_LINK_ROWS = 200;

/** @typedef {{ text: string, wrapped: boolean }} Row */
/** @typedef {{ row: number, col: number, text: string, hard: boolean }} Piece  `hard`: juntado por palpite à anterior */
/** @typedef {{ uri: string, start: { row: number, col: number }, end: { row: number, col: number }, doubtful: boolean }} FoundLink */

/** Parte da linha entre as barras da moldura (ou a linha toda). @param {string} text @param {number} col @param {number} cols */
function regionAt(text, col, cols) {
  let left = col;
  while (left > 0 && !BAR.test(text[left - 1] ?? "")) left--;
  let right = col;
  while (right < text.length && !BAR.test(text[right] ?? "")) right++;
  const framed = right < text.length;
  if (!framed) right = Math.max(cols, text.length);
  const inner = text.slice(left, right);
  return { left, right, framed, indent: inner.length - inner.trimStart().length, end: left + inner.trimEnd().length };
}

/**
 * O conteúdo encheu a largura? "yes": a da tela, ou a de uma moldura que acompanha a tela. "near": faltou só a
 * margem, ou a caixa é mais estreita que a tela (pode ter o tamanho do próprio texto): exige mais indício.
 * @param {ReturnType<typeof regionAt>} r @param {number} cols @returns {"yes" | "near" | "no"}
 */
function fullness(r, cols) {
  const slack = r.right - r.end;
  if (slack > Math.min(4, Math.max(1, r.indent))) return "no";
  if (r.framed) return cols - 1 - r.right <= Math.max(0, r.left - 1) + 2 ? "yes" : "near";
  return slack === 0 ? "yes" : "near";
}

/**
 * O começo da linha de baixo é o resto do link? "maybe": não junta, mas a pessoa precisa conferir.
 * @param {string} token até o primeiro espaço @param {boolean} more há mais texto na linha @param {boolean} full
 * @returns {"yes" | "maybe" | "no"}
 */
function continues(token, more, full) {
  if (!/[a-z0-9]/i.test(token)) {
    if (more) return /^[=_]{1,2}$/.test(token) ? "maybe" : "no";
    if (/^(?:={1,2}|\/)$/.test(token)) return "yes";
    if (/^(?=.)[_-]{0,2}={0,2}$/.test(token)) return full ? "yes" : "maybe"; // fim de código; em tabela, "-" é célula vazia
    // Pode ser o fim do link, um prompt ou um enfeite. Traços seguidos e linha comprida são separador.
    if (!/^-{3,}$/.test(token) && /^[-_=~&%+#$@!.,:;?*'/]{1,7}$/.test(token)) return "maybe";
    return "no"; // "---", "- item", ")", "•"
  }
  if (token.startsWith("'")) return "maybe"; // resto do link ou texto entre aspas
  // Palavra com acento: endereço quebrado costuma vir com %XX. Com sinal de endereço, avisa.
  if (/[^\x00-\x7f]/.test(token)) return /[/%&=?#]/.test(token) ? "maybe" : "no";
  if (/^[\w.-]+@[\w.-]+(?::\S*[$#%]$|$)/.test(token) && (more || /[$#%]$/.test(token))) return "no"; // prompt
  if (/^[\w./@+~-]+\.[a-z]\w*:\d+(?::\d+)?:?$/i.test(token)) return "no"; // arquivo:linha
  if (more && /^\d+[.)]$/.test(token)) return "no"; // item de lista
  if (/^[a-z]+[:;!?]+$/i.test(token)) return "no"; // "Atenção:", "pronto!"
  const word = token.replace(/[.,]+$/, "");
  if (/^[A-Z][a-z]+$/.test(word)) {
    if (more) return "no"; // começo de frase
    if (word.length >= 4) return "maybe";
  }
  const clue = /[%&=?#_]|^\/|:\/|[a-z][A-Z]|\d/.test(word) && !/^\d+(?:[.:,]\d+)*$/.test(word);
  return clue || (full && !more) ? "yes" : "maybe";
}

/**
 * Trecho de link a partir de `col`. O apóstrofo vale no endereço (`/O'Reilly`), menos quando fecha aspas simples:
 * as que abriram logo antes do link (`quoted`) ou as de uma lista (`'a','b'`).
 * @param {string} text @param {number} col @param {boolean} quoted
 */
function runAt(text, col, quoted) {
  RUN.lastIndex = col;
  const run = RUN.exec(text)?.[0] ?? "";
  const close = run.search(quoted ? /'/ : /'[,;:]/);
  return close < 0 ? run : run.slice(0, close);
}

/**
 * Termina num parâmetro ainda sem valor (`?redirect_uri=`)? Aí o "https://" de baixo é o endereço de retorno.
 * O "=" que completa um Base64 (`?token=YWJj==`) não conta. @param {Piece[]} pieces
 */
function awaitsValue(pieces) {
  return /[?&#][^?&#=]+=$/.test(pieces.map((p) => p.text).join(""));
}

/**
 * Segue o link a partir do começo dele, linha por linha.
 * @param {Row[]} rows @param {number} row @param {number} col @param {number} cols
 */
function follow(rows, row, col, cols) {
  const quoted = rows[row]?.text[col - 1] === "'";
  /** @type {Piece[]} */
  const pieces = [{ row, col, text: runAt(rows[row]?.text ?? "", col, quoted), hard: false }];
  let unsure = false;
  /** Recuo e fim das linhas já juntadas por palpite: as próximas têm de repetir os dois. */
  let indent = -1;
  let edge = -1;
  for (;;) {
    const last = /** @type {Piece} */ (pieces.at(-1));
    const text = rows[last.row]?.text ?? "";
    const stop = last.col + last.text.length;
    const next = rows[last.row + 1];
    if (!next || !last.text) break;
    if (next.wrapped) {
      // Linha que não chegou ao fim tinha um espaço ali (ou um caractere largo que desceu inteiro).
      if (stop < text.length || (stop < cols && !(stop === cols - 1 && next.text[1] === WIDE_TAIL))) break;
      const run = runAt(next.text, 0, quoted);
      if (!run) break;
      if (/^https?:\/\//i.test(run)) {
        if (!last.text.endsWith("/") && !awaitsValue(pieces)) break; // outro link
        if (last.text.endsWith("/")) unsure = true;
      }
      pieces.push({ row: last.row + 1, col: 0, text: run, hard: false });
      indent = edge = -1;
      continue;
    }
    const here = regionAt(text, last.col, cols);
    if (stop < here.end) break;
    const full = fullness(here, cols);
    if (full === "no" || (edge >= 0 && here.end !== edge)) break;
    // A linha de baixo precisa ter as mesmas barras nas mesmas colunas.
    if (here.left > 0 && next.text[here.left - 1] !== text[here.left - 1]) break;
    if (here.framed && next.text[here.right] !== text[here.right]) break;
    const below = regionAt(next.text, here.left, cols);
    if (below.left !== here.left || below.end <= below.left || (here.framed && below.right !== here.right)) break;
    if (indent >= 0 ? below.indent !== indent : below.indent > Math.max(8, last.col - here.left)) break;
    const at = below.left + below.indent;
    const token = runAt(next.text, at, quoted);
    if (!token) break;
    if (/^https?:\/\//i.test(token)) {
      if (!awaitsValue(pieces)) break; // outro link
    } else {
      const more = /[\p{L}\p{N}]/u.test(next.text.slice(at + token.length, below.end));
      const verdict = continues(token, more, full === "yes");
      if (verdict === "maybe") unsure = true;
      if (verdict !== "yes") break;
    }
    pieces.push({ row: last.row + 1, col: at, text: token, hard: true });
    indent = below.indent;
    edge = here.end;
  }
  // Parou num apóstrofo que pode não ser o fim: letra logo depois, ou aspas que não abriram junto do link.
  const last = /** @type {Piece} */ (pieces.at(-1));
  const after = (rows[last.row]?.text ?? "").slice(last.col + last.text.length);
  if (quoted ? /^'[a-z0-9]/i.test(after) : pieces.length > 1 && after.startsWith("'")) unsure = true;
  return { pieces, unsure };
}

/** Tamanho do link sem a pontuação do fim e sem parêntese ou colchete que não abriu (ou não fechou) nele. @param {string} s */
function linkLength(s) {
  /** @type {{ ch: string, i: number }[]} */
  const open = [];
  let end = s.length;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i] ?? "";
    if (ch === "(" || ch === "[") open.push({ ch, i });
    else if (ch === ")" || ch === "]") {
      if (open.at(-1)?.ch !== (ch === ")" ? "(" : "[")) {
        end = i;
        break;
      }
      open.pop();
    }
  }
  if (open[0]) end = open[0].i;
  // "!" depois de "?" ou "#" costuma ser parte do valor; no caminho, fim de frase.
  const query = s.search(/[?#]/);
  while (end > 0 && (/[:;,.?*']/.test(s[end - 1] ?? "") || (s[end - 1] === "!" && (query < 0 || query >= end - 2)))) end--;
  return end;
}

/** @param {ReturnType<typeof follow>} found @returns {{ link: FoundLink, pieces: Piece[] } | null} */
function build({ pieces, unsure }) {
  const raw = pieces.map((p) => p.text).join("");
  let left = linkLength(raw);
  // Em link quebrado, sinal tirado do fim (ou "!" mantido) tanto pode ser do endereço quanto da frase.
  const punctuated = pieces.length > 1 && (left < raw.length || raw.endsWith("!"));
  const uri = raw.slice(0, left).replaceAll(WIDE_TAIL, "");
  if (!parseHttp(uri)) return null;
  /** @type {Piece[]} */
  const used = [];
  for (const p of pieces) {
    if (left <= 0) break;
    used.push({ ...p, text: p.text.slice(0, left) });
    left -= p.text.length;
  }
  const first = /** @type {Piece} */ (used[0]);
  const last = /** @type {Piece} */ (used.at(-1));
  return {
    pieces: used,
    link: {
      uri,
      start: { row: first.row, col: first.col },
      end: { row: last.row, col: last.col + last.text.length },
      doubtful: unsure || punctuated || uri.includes(UNKNOWN) || used.some((p) => p.hard),
    },
  };
}

/**
 * Links que passam por uma linha, com as colunas (`to` exclusivo) que cada um ocupa nela.
 * @param {Row[]} rows @param {number} row @param {number} cols
 * @returns {{ link: FoundLink, from: number, to: number }[]}
 */
export function linksOnRow(rows, row, cols) {
  if (!rows[row]) return [];
  let top = row;
  while (top > 0 && row - top < MAX_LINK_ROWS && rows[top - 1]?.text.trim()) top--;
  /** @type {{ link: FoundLink, pieces: Piece[] }[]} */
  const found = [];
  // De cima para baixo: um "https://" no meio de um link que começou antes faz parte dele.
  for (let r = top; r <= row; r++) {
    for (const m of (rows[r]?.text ?? "").matchAll(START)) {
      const col = m.index;
      if (found.some((f) => f.pieces.some((p) => p.row === r && col >= p.col && col < p.col + p.text.length))) continue;
      const made = build(follow(rows, r, col, cols));
      if (made) found.push(made);
    }
  }
  return found.flatMap(({ link, pieces }) =>
    pieces.filter((p) => p.row === row).map((p) => ({ link, from: p.col, to: p.col + p.text.length })),
  );
}

/**
 * A página lê só `MAX_LINK_ROWS` linhas para baixo. Link que chega à última lida, com mais linhas depois, pode estar
 * cortado: vira dúvida, nunca um endereço pela metade apresentado como inteiro.
 * @param {FoundLink} link @param {number} lastRow @param {boolean} more @returns {FoundLink}
 */
export function doubtIfCut(link, lastRow, more) {
  return more && link.end.row >= lastRow ? { ...link, doubtful: true } : link;
}

/**
 * Link inteiro na posição tocada. `row` e `col` começam em 0; `end.col` é exclusivo.
 * `doubtful`: a junção é um palpite que a pessoa precisa conferir.
 * @param {Row[]} rows @param {number} row @param {number} col @param {number} cols
 * @returns {FoundLink | null}
 */
export function findLinkAt(rows, row, col, cols) {
  return linksOnRow(rows, row, cols).find((l) => col >= l.from && col < l.to)?.link ?? null;
}

/** @param {string} raw @returns {URL | null} */
function parseHttp(raw) {
  if (!/^https?:\/\/[^/]/i.test(raw)) return null;
  try {
    return new URL(raw);
  } catch {
    return null;
  }
}

/**
 * Login que volta para o próprio computador: o endereço, ou um endereço de retorno dentro dele, é local.
 * @param {string} uri @returns {boolean}
 */
export function isLocalLogin(uri) {
  return pointsHome(String(uri ?? ""), 0);
}

/** @param {string} raw @param {number} depth @returns {boolean} */
function pointsHome(raw, depth) {
  const u = parseHttp(raw);
  if (!u) return false;
  if (["localhost", "127.0.0.1", "[::1]"].includes(u.hostname.replace(/\.$/, ""))) return true;
  if (depth >= 4) return false;
  const values = [...u.searchParams.values(), ...new URLSearchParams(u.hash.replace(/^#[^?=&]*\?|^#/, "")).values()];
  return values.some((v) => pointsHome(v.trim(), depth + 1));
}

/**
 * Texto de uma linha do xterm com uma posição por coluna (sem espaços no fim), para a coluna tocada bater
 * mesmo com emoji ou letra larga antes do link.
 * @param {{ length: number, translateToString(trim: boolean): string, getCell(x: number): { getChars(): string, getWidth(): number } | undefined }} line
 */
export function rowText(line) {
  const plain = line.translateToString(true);
  if (/^[\x20-\x7e]*$/.test(plain)) return plain.trimEnd();
  let out = "";
  for (let x = 0; x < line.length; x++) {
    const cell = line.getCell(x);
    const width = cell?.getWidth() ?? 1;
    if (!cell || width === 0) continue; // segunda metade: já entrou com a primeira
    const ch = (cell.getChars() || " ").replace(/[\ufe0e\ufe0f]/g, "").normalize("NFC");
    if (width === 2) out += ch.length === 2 ? ch : (ch.length === 1 ? ch : UNKNOWN) + WIDE_TAIL;
    else out += ch.length === 1 ? ch : UNKNOWN;
  }
  return out.trimEnd();
}
