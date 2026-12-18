// @ts-check
/**
 * Rolar o terminal arrastando o dedo (item 11). Módulo puro (sem DOM), testado em
 * test/touch-scroll.test.ts.
 *
 * O xterm.js 6 rola com roda e trackpad, mas não com o toque: arrastar o dedo na tela não fazia
 * nada. O app guarda o estado do arrasto aqui e, a cada movimento, recebe quantas linhas rolar
 * (negativo = para cima, para o histórico; positivo = para baixo).
 *
 * Até o dedo andar TOUCH_SCROLL_SLOP pixels não é rolagem (um toque para focar, ou para escolher
 * a metade do par, não pode mexer na tela). Sobras menores que uma linha ficam para o próximo
 * movimento, então um arrasto lento também rola.
 */

/** Pixels que o dedo precisa andar para o toque virar rolagem. */
export const TOUCH_SCROLL_SLOP = 8;

/** Mais linhas que isso num movimento só é ruído (salto de evento): corta. */
export const MAX_LINES_PER_MOVE = 200;

/**
 * @typedef {{ startY: number, lastY: number, acc: number, active: boolean }} TouchScrollState
 */

/** @param {number} y @returns {TouchScrollState | null} */
export function startTouchScroll(y) {
  if (!Number.isFinite(y)) return null;
  return { startY: y, lastY: y, acc: 0, active: false };
}

/**
 * @param {TouchScrollState} s @param {number} y posição atual do dedo
 * @param {number} cellHeight altura de uma linha do terminal em pixels
 * @returns {{ state: TouchScrollState, lines: number }}
 */
export function moveTouchScroll(s, y, cellHeight) {
  if (!Number.isFinite(y) || !Number.isFinite(cellHeight) || cellHeight <= 0) return { state: s, lines: 0 };
  if (!s.active) {
    if (Math.abs(y - s.startY) < TOUCH_SCROLL_SLOP) return { state: s, lines: 0 };
    // Começa a contar daqui: o trecho da folga não vira um salto.
    return { state: { ...s, active: true, lastY: y, acc: 0 }, lines: 0 };
  }
  // Dedo descendo (y maior) puxa o histórico: linhas negativas.
  const acc = s.acc + (s.lastY - y);
  let lines = Math.trunc(acc / cellHeight);
  const rest = acc - lines * cellHeight;
  lines = Math.max(-MAX_LINES_PER_MOVE, Math.min(MAX_LINES_PER_MOVE, lines));
  return { state: { ...s, lastY: y, acc: rest }, lines };
}

/**
 * Como rolar no terminal agora. "lines": histórico do próprio terminal (term.scrollLines).
 * "wheel": o programa pegou o mouse ou está na tela alternativa (Claude Code, less, vim);
 * o app manda o mesmo evento de roda do trackpad e o xterm faz o que já faz com ele.
 * @param {string} bufferType term.buffer.active.type @param {string} mouseTracking term.modes.mouseTrackingMode
 * @returns {"lines" | "wheel"}
 */
export function touchScrollMode(bufferType, mouseTracking) {
  return bufferType === "normal" && (mouseTracking === "none" || !mouseTracking) ? "lines" : "wheel";
}

// ------------------------------------------------------------ seleção com o dedo (item 11)
// Arrastar rola; segurar o dedo parado por LONG_PRESS_MS entra no modo seleção (marca a palavra
// sob o dedo), arrastar sem soltar estende e soltar copia, igual ao mouse.

/** Tempo segurando o dedo parado (dentro da folga) para começar a selecionar. */
export const LONG_PRESS_MS = 450;

/**
 * Célula do terminal sob o dedo, com a linha contada no buffer inteiro (histórico incluso).
 * @param {number} x @param {number} y posição do dedo (clientX/clientY)
 * @param {{ left: number, top: number, width: number, height: number }} rect área da tela do xterm
 * @param {number} cols @param {number} rows @param {number} viewportY primeira linha visível no buffer
 * @returns {{ col: number, row: number } | null}
 */
export function cellAt(x, y, rect, cols, rows, viewportY) {
  if (![x, y, rect.left, rect.top, rect.width, rect.height, viewportY].every(Number.isFinite)) return null;
  if (!(cols > 0 && rows > 0 && rect.width > 0 && rect.height > 0)) return null;
  const col = Math.min(cols - 1, Math.max(0, Math.floor(((x - rect.left) / rect.width) * cols)));
  const line = Math.min(rows - 1, Math.max(0, Math.floor(((y - rect.top) / rect.height) * rows)));
  return { col, row: Math.max(0, Math.floor(viewportY)) + line };
}

/**
 * Palavra em volta da coluna (sem espaço). Em cima de espaço, só aquela célula.
 * @param {string} text linha do buffer @param {number} col
 * @returns {{ start: number, end: number }} colunas inclusivas
 */
export function wordBounds(text, col) {
  const isWord = (/** @type {string | undefined} */ ch) => ch !== undefined && ch !== "" && !/\s/.test(ch);
  if (!isWord(text[col])) return { start: col, end: col };
  let start = col;
  let end = col;
  while (isWord(text[start - 1])) start--;
  while (isWord(text[end + 1])) end++;
  return { start, end };
}

/**
 * O que passar a `term.select(col, row, length)` para ir de `a` até `b` (qualquer ordem),
 * com as duas pontas incluídas e a palavra inicial inteira.
 * @param {{ start: { col: number, row: number }, end: { col: number, row: number } }} anchor palavra onde o toque começou
 * @param {{ col: number, row: number }} cur célula sob o dedo agora @param {number} cols
 * @returns {{ col: number, row: number, length: number }}
 */
export function selectionRange(anchor, cur, cols) {
  const idx = (/** @type {{ col: number, row: number }} */ c) => c.row * cols + c.col;
  const from = Math.min(idx(anchor.start), idx(cur));
  const to = Math.max(idx(anchor.end), idx(cur));
  return { col: from % cols, row: Math.floor(from / cols), length: to - from + 1 };
}
