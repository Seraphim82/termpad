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
