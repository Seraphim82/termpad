// @ts-check
/**
 * Símbolos que o iPadOS desenha como emoji (item 17). O terminal reserva 1 coluna para ⏺, ⏸, ✔…, mas o
 * emoji ocupa quase 2 e cobre a letra seguinte. Pelo Unicode eles são texto por padrão; o sinal
 * invisível U+FE0E pede isso ao sistema. Entra só na tela: ao copiar ou ler do terminal, sai de novo.
 */

const SYMBOL = "(?=\\p{Emoji})(?!\\p{Emoji_Presentation})[\\u2190-\\u3299]";
const HAS_SYMBOL = /[\u2190-\u3299]/;
/** Já seguido de U+FE0E/U+FE0F = quem escreveu escolheu a forma: não mexe. */
const BARE = new RegExp(`${SYMBOL}(?![\\ufe0e\\ufe0f])`, "gu");
const MARKED = new RegExp(`(${SYMBOL})\\ufe0e`, "gu");

/** Saída do Mac, pronta para desenhar. @param {string} data @returns {string} */
export function symbolsAsText(data) {
  return HAS_SYMBOL.test(data) ? data.replace(BARE, "$&\ufe0e") : data;
}

/** Texto lido da tela, sem o sinal. @param {string} text @returns {string} */
export function plainSymbols(text) {
  return text.includes("\ufe0e") ? text.replace(MARKED, "$1") : text;
}
