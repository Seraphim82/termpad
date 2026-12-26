// @ts-check
/**
 * Responder na aba a agentes sem integração (TermPad 2.0, item 2, fase D): lógica pura, testada no
 * Node. A tela fica em app.js.
 *
 * O termpad não sabe o que esses agentes perguntam. Quem lê a pergunta é você, no trecho da tela;
 * cada toque manda UMA tecla da lista, e só se a tela ainda for a que você está vendo.
 */
import { textBetween } from "./blocks.js?v=__VERSION__";

/**
 * Lista fechada. Enter é uma tecla à parte, nunca junto de outra: se o agente já tiver saído, a
 * letra aparece na linha de comando e você vê isso antes de confirmar.
 */
export const REPLY_KEYS = Object.freeze({
  y: "y",
  n: "n",
  1: "1",
  2: "2",
  3: "3",
  up: "\x1b[A",
  down: "\x1b[B",
  esc: "\x1b",
  enter: "\r",
});

/** Linhas do fim da tela mostradas no painel. */
export const REPLY_LINES = 14;
const MAX_CHARS = 4000;
/** A tela precisa ficar parada este tempo antes de aceitar um toque. */
export const REPLY_SETTLE_MS = 700;

/**
 * Fim da tela de agora (não do histórico que você rolou), sem as linhas vazias de baixo. Caracteres
 * invisíveis ou que invertem o texto aparecem como ⟨U+XXXX⟩.
 * @param {{ baseY: number, getLine(y: number): { isWrapped: boolean, translateToString(trim?: boolean): string } | undefined }} buffer
 * @param {number} rows
 */
export function replySnippet(buffer, rows) {
  const lines = textBetween(buffer, buffer.baseY, buffer.baseY + rows).split("\n").slice(-REPLY_LINES);
  while (lines.length > 0 && !lines[0].trim()) lines.shift();
  return lines
    .join("\n")
    .slice(-MAX_CHARS)
    .replace(/[\x00-\x09\x0b-\x1f\x7f-\x9f\u061c\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g, (c) =>
      `⟨U+${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")}⟩`);
}

/**
 * Por que o toque não pode ir agora ("" = pode).
 * @param {{ connected: boolean, approval: boolean, shown: string, current: string, quietSince: number, now: number }} s
 *   `shown` = trecho na tela do painel; `current` = trecho lido agora; `quietSince` = última mudança ou envio.
 * @returns {"" | "offline" | "approval" | "empty" | "changed" | "moving"}
 */
export function replyBlock(s) {
  if (!s.connected) return "offline";
  if (s.approval) return "approval";
  if (!s.current.trim()) return "empty";
  if (s.shown !== s.current) return "changed";
  if (s.now - s.quietSince < REPLY_SETTLE_MS) return "moving";
  return "";
}

/** @param {ReturnType<typeof replyBlock>} block */
export function replyNote(block) {
  return {
    "": "Cada toque envia uma tecla. O Enter confirma: veja antes o que está na linha.",
    offline: "Sem conexão com o Mac: nada é enviado.",
    approval: "Esta aba tem um pedido de aprovação: responda pelo cartão.",
    empty: "A tela desta aba está vazia.",
    changed: "A tela mudou: leia de novo antes de responder.",
    moving: "A tela está mudando: espere parar.",
  }[block];
}

/** A tecla do botão, ou null se não for da lista. @param {unknown} name */
export function replyKey(name) {
  return typeof name === "string" && Object.hasOwn(REPLY_KEYS, name)
    ? REPLY_KEYS[/** @type {keyof typeof REPLY_KEYS} */ (name)]
    : null;
}
