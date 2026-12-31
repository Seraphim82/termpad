// @ts-check
/**
 * Blocos de comando (TermPad 2.0, item 7): lógica pura, testada no Node. A tela fica em app.js.
 *
 * O shell da sessão (zsh, bash ou PowerShell) manda OSC 133 com a chave da sessão:
 *   A;k=…            começa o prompt
 *   B;k=…            termina o prompt
 *   C;k=…;cmd=…      começa a saída (cmd com %XX no lugar de `%`, `;` e caracteres de controle)
 *   D;<código>;k=…;ms=…  o comando terminou
 * Marcador sem a chave certa é ignorado. Marcador só cria/atualiza card: nunca executa, copia,
 * digita nem abre nada.
 */
import { plainSymbols } from "./symbols.js?v=__VERSION__";

export const MAX_BLOCKS = 500;
export const MAX_CMD_CHARS = 2000;

const KEY_RE = /^[0-9a-f]{32}$/;

/** A chave que veio do Mac no { t: "s" }; qualquer outra coisa = blocos desligados. @param {unknown} raw */
export function blocksKey(raw) {
  return typeof raw === "string" && KEY_RE.test(raw) ? raw : null;
}

/** %XX → caractere de código XX (como o script codifica). `%` solto fica como está. @param {string} s */
export function decodeCmd(s) {
  return s.slice(0, MAX_CMD_CHARS * 3).replace(/%([0-9A-Fa-f]{2})/g, (_m, h) => String.fromCharCode(parseInt(h, 16))).slice(0, MAX_CMD_CHARS);
}

/** Para mostrar: caractere de controle vira �, quebra de linha vira espaço. @param {string} s */
export function displayCmd(s) {
  // eslint-disable-next-line no-control-regex
  return s.replace(/[\r\n\t]/g, " ").replace(/[\u0000-\u001f\u007f-\u009f]/g, "\uFFFD").trim();
}

/**
 * @typedef {{ kind: "A" | "B" | "C" | "D", cmd?: string, code?: number | null, ms?: number | null }} Mark
 */

/**
 * Lê um OSC 133 (o que vem depois de "133;"). null = não é dos nossos (sem chave, chave errada,
 * repetida, formato estranho).
 * @param {string} data @param {string | null} key
 * @returns {Mark | null}
 */
export function parseMark(data, key) {
  if (!key || typeof data !== "string" || data.length > MAX_CMD_CHARS * 3 + 200) return null;
  const parts = data.split(";");
  const kind = parts.shift();
  if (kind !== "A" && kind !== "B" && kind !== "C" && kind !== "D") return null;
  /** @type {string | undefined} */ let codeRaw;
  if (kind === "D" && parts.length > 0 && !parts[0].includes("=")) codeRaw = parts.shift();
  /** @type {Map<string, string>} */ const params = new Map();
  for (const p of parts) {
    const eq = p.indexOf("=");
    if (eq <= 0) return null;
    const name = p.slice(0, eq);
    if (params.has(name)) return null; // k= repetido: alguém tentando enganar
    params.set(name, p.slice(eq + 1));
  }
  if (params.get("k") !== key) return null;
  if (kind === "C") return { kind, cmd: decodeCmd(params.get("cmd") ?? "") };
  if (kind === "D") {
    const code = codeRaw !== undefined && /^\d{1,3}$/.test(codeRaw) && Number(codeRaw) <= 255 ? Number(codeRaw) : null;
    const msRaw = params.get("ms");
    const ms = msRaw !== undefined && /^\d{1,10}$/.test(msRaw) ? Number(msRaw) : null;
    return { kind, code, ms };
  }
  return { kind };
}

/**
 * @template R
 * @typedef {{ id: number, cmd: string, status: "running" | "done" | "unknown", code: number | null,
 *   ms: number | null, prompt: R | null, out: R | null, end: R | null }} Block
 */

/**
 * Guarda os blocos de uma aba. `ref` é do app (marcadores do xterm); o rastreador só devolve o que
 * o app deve descartar.
 * @template R
 * @param {number} [max]
 */
export function createBlockTracker(max = MAX_BLOCKS) {
  /** @type {Block<R>[]} */ let blocks = [];
  /** @type {R | null} */ let prompt = null;
  /** @type {Block<R> | null} */ let running = null;
  let nextId = 1;

  /** @param {Block<R>} b @returns {R[]} */
  const refsOf = (b) => /** @type {R[]} */ ([b.prompt, b.out, b.end].filter((r) => r != null));

  return {
    /** @returns {readonly Block<R>[]} */
    get blocks() {
      return blocks;
    },

    /**
     * @param {Mark} mark
     * @param {{ alt: boolean, ref: R | null }} ctx
     * @returns {{ changed: Block<R> | null, discard: R[] }}
     */
    handle(mark, ctx) {
      /** @type {R[]} */ const discard = [];
      const ref = ctx.ref;
      // Tela cheia (vim, Claude Code): modo clássico; marcador lá é de outro programa.
      if (ctx.alt) {
        if (ref != null) discard.push(ref);
        return { changed: null, discard };
      }
      /** @type {Block<R> | null} */ let changed = null;
      if (mark.kind === "A") {
        if (running) {
          // Prompt novo sem D (shell trocado, `exec`): o card fica sem código, sem inventar.
          running.status = "unknown";
          changed = running;
          running = null;
        }
        if (prompt != null) discard.push(prompt); // Enter vazio: o prompt anterior não virou bloco
        prompt = ref;
      } else if (mark.kind === "B") {
        if (ref != null) discard.push(ref);
      } else if (mark.kind === "C") {
        if (running) running.status = "unknown";
        /** @type {Block<R>} */
        const b = { id: nextId++, cmd: mark.cmd ?? "", status: "running", code: null, ms: null, prompt, out: ref, end: null };
        prompt = null;
        running = b;
        blocks.push(b);
        while (blocks.length > max) {
          const old = /** @type {Block<R>} */ (blocks.shift());
          discard.push(...refsOf(old));
        }
        changed = b;
      } else if (mark.kind === "D") {
        if (running) {
          running.status = "done";
          running.code = mark.code ?? null;
          running.ms = mark.ms ?? null;
          running.end = ref;
          changed = running;
          running = null;
        } else if (ref != null) {
          discard.push(ref); // D sem C (Enter vazio, Ctrl+C no prompt): não é bloco
        }
      }
      return { changed, discard };
    },

    /** Há um comando rodando agora? */
    get busy() {
      return running !== null;
    },

    /** Tela apagada (conexão nova, histórico de novo): tudo sai. @returns {R[]} */
    reset() {
      const all = blocks.flatMap(refsOf);
      if (prompt != null) all.push(prompt);
      blocks = [];
      prompt = null;
      running = null;
      return all;
    },
  };
}

/** "340 ms", "1,2 s", "2 min 05 s", "1 h 02 min". @param {number | null} ms */
export function formatDuration(ms) {
  if (ms == null || !Number.isFinite(ms) || ms < 0) return "";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 60_000) return `${(Math.floor(ms / 100) / 10).toFixed(1).replace(".", ",")} s`;
  const s = Math.floor(ms / 1000);
  if (s < 3600) return `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, "0")} s`;
  return `${Math.floor(s / 3600)} h ${String(Math.floor((s % 3600) / 60)).padStart(2, "0")} min`;
}

/** Segunda linha do card. @param {{ status: string, code: number | null, ms: number | null }} b */
export function blockSummary(b) {
  if (b.status === "running") return "rodando…";
  if (b.status === "unknown" || b.code == null) return "terminou sem código de saída";
  const d = formatDuration(b.ms);
  return `${b.code === 0 ? "✓" : "✗"} ${b.code}${d ? ` · ${d}` : ""}`;
}

/** Cor da faixa e do card. @param {{ status: string, code: number | null }} b */
export function blockTone(b) {
  if (b.status === "running") return "running";
  if (b.status === "unknown" || b.code == null) return "unknown";
  return b.code === 0 ? "ok" : "fail";
}

/**
 * Texto das linhas [start, end) da tela, juntando as linhas que o terminal quebrou.
 * @param {{ getLine(y: number): { isWrapped: boolean, translateToString(trim?: boolean): string } | undefined }} buffer
 * @param {number} start @param {number} end
 */
export function textBetween(buffer, start, end) {
  /** @type {string[]} */ const lines = [];
  for (let y = Math.max(0, start); y < end; y++) {
    const line = buffer.getLine(y);
    if (!line) break;
    const text = plainSymbols(line.translateToString(true));
    if (line.isWrapped && lines.length > 0) lines[lines.length - 1] += text;
    else lines.push(text);
  }
  return lines.map((l) => l.trimEnd()).join("\n").replace(/\n+$/, "");
}

/**
 * Como copiar: a API da área de transferência só existe em página segura (https), que é o padrão
 * do termpad (tailscale serve). No acesso HTTP sem TLS (fallback/rede local) ela não existe, e o
 * jeito é o campo temporário + execCommand("copy"), que precisa rodar ainda dentro do toque.
 * @param {{ secure: boolean, hasClipboardApi: boolean }} env
 * @returns {"api" | "fallback"}
 */
export function copyMethod(env) {
  return env.secure && env.hasClipboardApi ? "api" : "fallback";
}

/** Mensagem do painel quando não há blocos. @param {boolean} enabled */
export function emptyBlocksMessage(enabled) {
  return enabled
    ? "Nenhum comando ainda nesta aba."
    : "Os blocos de comando estão desligados. Para ligar: rode npm run blocks:setup no Mac e abra uma aba nova.";
}
