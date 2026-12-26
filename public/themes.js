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
 * @property {boolean} [glow] letras com brilho em volta, como letreiro (classe `neon-glow` no style.css)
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
  // Paletas públicas de cada tema. Trocas para ler melhor no iPad: cinza apagado mais claro (Nord,
  // Solarized), vermelho mais vivo (Nord, One Dark), vermelho e verde claros do próprio Gruvbox, azul
  // de verdade no Monokai e, no Solarized, cores "bright" repetindo as normais (as originais são cinzas).
  {
    id: "nord",
    label: "Nord",
    chromeBg: "#272c36",
    chromeBorder: "#3b4252",
    xterm: {
      background: "#2e3440",
      foreground: "#d8dee9",
      cursor: "#88c0d0",
      selectionBackground: "rgba(136, 192, 208, 0.28)",
      black: "#3b4252",
      red: "#e0566a",
      green: "#a3be8c",
      yellow: "#ebcb8b",
      blue: "#81a1c1",
      magenta: "#b48ead",
      cyan: "#88c0d0",
      white: "#e5e9f0",
      brightBlack: "#7b88a1",
      brightRed: "#e0566a",
      brightGreen: "#a3be8c",
      brightYellow: "#ebcb8b",
      brightBlue: "#81a1c1",
      brightMagenta: "#b48ead",
      brightCyan: "#8fbcbb",
      brightWhite: "#eceff4",
    },
  },
  {
    id: "gruvbox",
    label: "Gruvbox",
    chromeBg: "#1d2021",
    chromeBorder: "#3c3836",
    xterm: {
      background: "#282828",
      foreground: "#ebdbb2",
      cursor: "#fe8019",
      selectionBackground: "rgba(250, 189, 47, 0.25)",
      black: "#3c3836",
      red: "#fb4934",
      green: "#b8bb26",
      yellow: "#d79921",
      blue: "#83a598",
      magenta: "#d3869b",
      cyan: "#689d6a",
      white: "#a89984",
      brightBlack: "#928374",
      brightRed: "#fb4934",
      brightGreen: "#b8bb26",
      brightYellow: "#fabd2f",
      brightBlue: "#83a598",
      brightMagenta: "#d3869b",
      brightCyan: "#8ec07c",
      brightWhite: "#ebdbb2",
    },
  },
  {
    id: "onedark",
    label: "One Dark",
    chromeBg: "#1b1f24",
    chromeBorder: "#323844",
    xterm: {
      background: "#21252b",
      foreground: "#abb2bf",
      cursor: "#528bff",
      selectionBackground: "rgba(82, 139, 255, 0.3)",
      black: "#3a404b",
      red: "#e85d68",
      green: "#98c379",
      yellow: "#e5c07b",
      blue: "#61afef",
      magenta: "#c678dd",
      cyan: "#56b6c2",
      white: "#abb2bf",
      brightBlack: "#767676",
      brightRed: "#e85d68",
      brightGreen: "#98c379",
      brightYellow: "#e5c07b",
      brightBlue: "#61afef",
      brightMagenta: "#c678dd",
      brightCyan: "#56b6c2",
      brightWhite: "#dfe3ea",
    },
  },
  {
    id: "solarized",
    label: "Solarized Dark",
    chromeBg: "#00212b",
    chromeBorder: "#0b4452",
    xterm: {
      background: "#002b36",
      foreground: "#93a1a1",
      cursor: "#b58900",
      selectionBackground: "rgba(38, 139, 210, 0.35)",
      black: "#073642",
      red: "#dc322f",
      green: "#859900",
      yellow: "#b58900",
      blue: "#268bd2",
      magenta: "#d33682",
      cyan: "#2aa198",
      white: "#eee8d5",
      brightBlack: "#67808a",
      brightRed: "#dc322f",
      brightGreen: "#859900",
      brightYellow: "#b58900",
      brightBlue: "#268bd2",
      brightMagenta: "#6c71c4",
      brightCyan: "#2aa198",
      brightWhite: "#fdf6e3",
    },
  },
  {
    id: "rosepine",
    label: "Rosé Pine",
    chromeBg: "#12101b",
    chromeBorder: "#2a273f",
    xterm: {
      background: "#191724",
      foreground: "#e0def4",
      cursor: "#ebbcba",
      selectionBackground: "rgba(196, 167, 231, 0.28)",
      black: "#26233a",
      red: "#eb6f92",
      green: "#31748f",
      yellow: "#f6c177",
      blue: "#9ccfd8",
      magenta: "#c4a7e7",
      cyan: "#ebbcba",
      white: "#e0def4",
      brightBlack: "#6e6a86",
      brightRed: "#eb6f92",
      brightGreen: "#31748f",
      brightYellow: "#f6c177",
      brightBlue: "#9ccfd8",
      brightMagenta: "#c4a7e7",
      brightCyan: "#ebbcba",
      brightWhite: "#e0def4",
    },
  },
  {
    id: "monokai",
    label: "Monokai",
    chromeBg: "#1e1f1c",
    chromeBorder: "#3e3f37",
    xterm: {
      background: "#272822",
      foreground: "#fdfff1",
      cursor: "#fd971f",
      selectionBackground: "rgba(230, 219, 116, 0.25)",
      black: "#3e3f37",
      red: "#f92672",
      green: "#a6e22e",
      yellow: "#e6db74",
      blue: "#819aff",
      magenta: "#ae81ff",
      cyan: "#66d9ef",
      white: "#fdfff1",
      brightBlack: "#85877b",
      brightRed: "#f92672",
      brightGreen: "#a6e22e",
      brightYellow: "#e6db74",
      brightBlue: "#819aff",
      brightMagenta: "#ae81ff",
      brightCyan: "#66d9ef",
      brightWhite: "#ffffff",
    },
  },
  {
    id: "synthwave",
    label: "SynthWave '84",
    chromeBg: "#1b1a2b",
    chromeBorder: "#4a2a6b",
    xterm: {
      background: "#262335",
      foreground: "#ffffff",
      cursor: "#ff7edb",
      selectionBackground: "rgba(255, 126, 219, 0.28)",
      black: "#3b3654",
      red: "#fe4450",
      green: "#72f1b8",
      yellow: "#f3e70f",
      blue: "#03edf9",
      magenta: "#ff7edb",
      cyan: "#03edf9",
      white: "#ffffff",
      brightBlack: "#848bbd",
      brightRed: "#fe4450",
      brightGreen: "#72f1b8",
      brightYellow: "#fede5d",
      brightBlue: "#03edf9",
      brightMagenta: "#ff7edb",
      brightCyan: "#03edf9",
      brightWhite: "#ffffff",
    },
  },
  // Feitos para o termpad: neon em preto puro e a versão de brincadeira, com as letras brilhando.
  {
    id: "neon",
    label: "Neon",
    chromeBg: "#07070f",
    chromeBorder: "#4b1680",
    xterm: {
      background: "#000000",
      foreground: "#f0f0ff",
      cursor: "#ff2bd6",
      selectionBackground: "rgba(0, 240, 255, 0.3)",
      black: "#1a1a2e",
      red: "#ff3131",
      green: "#39ff14",
      yellow: "#faff00",
      blue: "#5b84ff",
      magenta: "#ff2bd6",
      cyan: "#00f0ff",
      white: "#e0e0ff",
      brightBlack: "#8080a6",
      brightRed: "#ff5c5c",
      brightGreen: "#7dff5c",
      brightYellow: "#fcff66",
      brightBlue: "#86a5ff",
      brightMagenta: "#ff70e4",
      brightCyan: "#7af7ff",
      brightWhite: "#ffffff",
    },
  },
  {
    id: "boate",
    label: "Neon Boate",
    glow: true,
    chromeBg: "#12001f",
    chromeBorder: "#ff2bd6",
    xterm: {
      background: "#0a0014",
      foreground: "#ffd6f7",
      cursor: "#00f0ff",
      selectionBackground: "rgba(255, 43, 214, 0.35)",
      black: "#2a0a3d",
      red: "#ff3b5c",
      green: "#39ff14",
      yellow: "#ffe600",
      blue: "#6a8dff",
      magenta: "#ff2bd6",
      cyan: "#00f0ff",
      white: "#ffe3fb",
      brightBlack: "#9a78b8",
      brightRed: "#ff6b85",
      brightGreen: "#8dff75",
      brightYellow: "#fff266",
      brightBlue: "#93adff",
      brightMagenta: "#ff7ae6",
      brightCyan: "#85f8ff",
      brightWhite: "#ffffff",
    },
  },
]);

/** Cores da amostra de cada tema na lista. @param {TermTheme} theme @returns {string[]} */
export function themeSwatch(theme) {
  const x = theme.xterm;
  // O OLED usa as cores padrão do xterm nas que não define.
  return [x.red ?? "#cd3131", x.yellow ?? "#e5e510", x.green ?? "#0dbc79", x.cyan ?? "#11a8cd", x.blue ?? "#2472c8", x.magenta ?? "#bc3fbc"];
}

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
