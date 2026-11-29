// @ts-check
/**
 * Temas do terminal e controle de tamanho de fonte (lógica pura, testada em test/themes.test.ts).
 */

export const MIN_FONT_SIZE = 10;
export const MAX_FONT_SIZE = 28;
export const DEFAULT_FONT_SIZE = 14;

/**
 * @typedef {object} TermTheme
 * @property {string} id
 * @property {string} label
 * @property {string} chromeBg
 * @property {string} chromeBorder
 * @property {Record<string, string>} xterm
 */

/** @type {readonly TermTheme[]} */
export const THEMES = Object.freeze([
  {
    id: "oled",
    label: "OLED",
    chromeBg: "#0d0d0d",
    chromeBorder: "#1f1f1f",
    xterm: {
      background: "#000000",
      foreground: "#e6e6e6",
      cursor: "#3ddc84",
      selectionBackground: "rgba(61, 220, 132, 0.28)",
    },
  },
  {
    id: "tokyo",
    label: "Tokyo Night",
    chromeBg: "#16161e",
    chromeBorder: "#292e42",
    xterm: {
      background: "#1a1b26",
      foreground: "#c0caf5",
      cursor: "#7aa2f7",
      selectionBackground: "rgba(122, 162, 247, 0.3)",
      black: "#15161e",
      red: "#f7768e",
      green: "#9ece6a",
      yellow: "#e0af68",
      blue: "#7aa2f7",
      magenta: "#bb9af7",
      cyan: "#7dcfff",
      white: "#a9b1d6",
    },
  },
  {
    id: "catppuccin",
    label: "Catppuccin",
    chromeBg: "#181825",
    chromeBorder: "#313244",
    xterm: {
      background: "#1e1e2e",
      foreground: "#cdd6f4",
      cursor: "#f5e0dc",
      selectionBackground: "rgba(203, 166, 247, 0.28)",
      black: "#45475a",
      red: "#f38ba8",
      green: "#a6e3a1",
      yellow: "#f9e2af",
      blue: "#89b4fa",
      magenta: "#f5c2e7",
      cyan: "#94e2d5",
      white: "#bac2de",
    },
  },
  {
    id: "dracula",
    label: "Dracula",
    chromeBg: "#21222c",
    chromeBorder: "#44475a",
    xterm: {
      background: "#282a36",
      foreground: "#f8f8f2",
      cursor: "#50fa7b",
      selectionBackground: "rgba(68, 71, 90, 0.75)",
      black: "#21222c",
      red: "#ff5555",
      green: "#50fa7b",
      yellow: "#f1fa8c",
      blue: "#bd93f9",
      magenta: "#ff79c6",
      cyan: "#8be9fd",
      white: "#f8f8f2",
    },
  },
]);

/** @param {string | null | undefined} id @returns {TermTheme} */
export function resolveTheme(id) {
  return THEMES.find((t) => t.id === id) ?? THEMES[0];
}

/** @param {string | null | undefined} currentId @returns {TermTheme} */
export function nextTheme(currentId) {
  const idx = THEMES.findIndex((t) => t.id === currentId);
  return THEMES[(idx + 1 + THEMES.length) % THEMES.length];
}

/** @param {unknown} raw @returns {number} */
export function clampFontSize(raw) {
  const n = typeof raw === "string" ? Number(raw) : typeof raw === "number" ? raw : NaN;
  if (!Number.isFinite(n)) return DEFAULT_FONT_SIZE;
  return Math.max(MIN_FONT_SIZE, Math.min(MAX_FONT_SIZE, Math.round(n)));
}
