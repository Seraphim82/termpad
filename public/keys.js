// @ts-check
/**
 * Lógica pura do cliente (sem DOM), testada em test/keys.test.ts.
 */

/** Sequências enviadas pelos botões da barra de teclas do iPad. */
export const KEYS = Object.freeze({
  esc: "\x1b",
  tab: "\t",
  shiftTab: "\x1b[Z", // Claude Code: alterna modo (plan/auto-accept)
  ctrlC: "\x03", // interrompe; 2x sai do Claude Code (um toque, sem depender do teclado)
  up: "\x1b[A",
  down: "\x1b[B",
  right: "\x1b[C",
  left: "\x1b[D",
});

/** F1 a F12, que o teclado do iPad não tem (item 17): sequências do xterm. */
export const FUNCTION_KEYS = Object.freeze(
  ["\x1bOP", "\x1bOQ", "\x1bOR", "\x1bOS", "\x1b[15~", "\x1b[17~", "\x1b[18~", "\x1b[19~", "\x1b[20~", "\x1b[21~", "\x1b[23~", "\x1b[24~"],
);

/**
 * Aplica Ctrl a uma tecla: "c" → "\x03" (Ctrl+C), "[" → Esc etc.
 * Se a tecla não tiver versão Ctrl, devolve como veio.
 * @param {string} data
 * @returns {string}
 */
export function applyCtrl(data) {
  if (!data || data.startsWith("\x1b")) return data; // setas etc. não levam Ctrl
  // O iPad pode entregar a letra junto com outras (texto segurado pela sugestão):
  // o Ctrl vale para a primeira, o resto segue normal.
  const [first, ...rest] = [...data];
  return ctrlOf(/** @type {string} */ (first)) + rest.join("");
}

/**
 * Ctrl+tecla vindo de um teclado físico (Magic Keyboard). O Safari do iPad nem sempre
 * entrega isso de um jeito que o xterm entenda (a letra pode vir vazia ou estranha),
 * então decidimos aqui, usando a letra OU a posição física da tecla (code "KeyC").
 * @param {{key: string, code?: string, ctrlKey: boolean, shiftKey?: boolean, altKey: boolean, metaKey: boolean}} e
 * @returns {string | null} o caractere de controle, ou null se não for Ctrl+letra
 */
export function ctrlFromKeyEvent(e) {
  if (!e.ctrlKey || e.shiftKey || e.altKey || e.metaKey) return null;
  const fromCode = /^Key([A-Z])$/.exec(e.code ?? "")?.[1];
  const letter = fromCode ?? (/^[a-zA-Z]$/.test(e.key) ? e.key : null);
  return letter ? ctrlOf(letter) : null;
}

/**
 * Atalhos de abas para teclado físico (Magic Keyboard) que não conflitam com o Safari:
 *  - Ctrl+Shift+T → nova aba
 *  - Ctrl+Shift+W → fechar aba ativa
 *  - Ctrl+Shift+[ / Ctrl+Shift+] → aba anterior / próxima
 *  - Ctrl+Shift+P → paleta de comandos (no app nativo: Cmd+Shift+P, pelo menu de teclas)
 *  - Alt+1..9 → ir direto para a aba 1..9
 *  - (No app nativo iPadOS) Cmd+1..9 → ir direto para a aba 1..9
 * @typedef {{ action: "new" | "close" | "prev" | "next" | "find" | "split" | "palette" } | { action: "goto"; index: number }} TabShortcut
 * @param {{key: string, code?: string, ctrlKey: boolean, shiftKey: boolean, altKey: boolean, metaKey: boolean}} e
 * @param {boolean} [allowMeta] true quando rodando dentro do app nativo iPadOS (WKWebView)
 * @returns {TabShortcut | null}
 */
export function tabShortcutFromKeyEvent(e, allowMeta = false) {
  if (e.metaKey) {
    if (!allowMeta || e.ctrlKey || e.altKey || e.shiftKey) return null;
    const code = e.code ?? "";
    const k = e.key.toLowerCase();
    if (code === "KeyF" || k === "f") return { action: "find" };
    if (code === "Backslash" || k === "\\") return { action: "split" };
    const fromCode = /^Digit([1-9])$/.exec(code)?.[1];
    const digit = fromCode ?? (/^[1-9]$/.test(e.key) ? e.key : null);
    return digit ? { action: "goto", index: Number(digit) - 1 } : null;
  }
  if (e.ctrlKey && e.shiftKey && !e.altKey) {
    const code = e.code ?? "";
    const k = e.key.toLowerCase();
    if (code === "KeyT" || k === "t") return { action: "new" };
    if (code === "KeyW" || k === "w") return { action: "close" };
    if (code === "KeyF" || k === "f") return { action: "find" };
    if (code === "Backslash" || k === "\\" || k === "|") return { action: "split" };
    if (code === "BracketLeft" || k === "[" || k === "{") return { action: "prev" };
    if (code === "BracketRight" || k === "]" || k === "}") return { action: "next" };
    if (code === "KeyP" || k === "p") return { action: "palette" };
  }
  if (e.altKey && !e.ctrlKey && !e.shiftKey) {
    const fromCode = /^Digit([1-9])$/.exec(e.code ?? "")?.[1];
    const digit = fromCode ?? (/^[1-9]$/.test(e.key) ? e.key : null);
    if (digit) return { action: "goto", index: Number(digit) - 1 };
  }
  return null;
}

/** @param {string} ch um caractere */
function ctrlOf(ch) {
  const code = ch.toUpperCase().charCodeAt(0);
  if (code >= 64 && code <= 95) return String.fromCharCode(code - 64); // @ A-Z [ \ ] ^ _
  if (ch === " ") return "\x00";
  if (ch === "?") return "\x7f";
  return ch;
}

/**
 * Lê o token do fragmento da URL (#t=...). O fragmento nunca vai para o servidor
 * nem para logs, e é mantido quando você "Adiciona à Tela de Início".
 * @param {string} hash ex.: "#t=abc"
 * @returns {string | null}
 */
export function tokenFromHash(hash) {
  const t = new URLSearchParams(hash.replace(/^#/, "")).get("t");
  return t && t.trim() ? t.trim() : null;
}

/**
 * Token novo chegou pelo #t= com a página já aberta (QR reescaneado no app nativo)?
 * Devolve o token novo, ou null se não há token ou é o mesmo que já está em uso.
 * @param {string} hash
 * @param {string | null} current
 * @returns {string | null}
 */
export function hashTokenChange(hash, current) {
  const t = tokenFromHash(hash);
  return t && t !== current ? t : null;
}

/**
 * Monta a URL do WebSocket.
 * @param {{protocol: string, host: string}} loc
 * `from` = última posição de saída recebida desta sessão (reconexão sem perda); só vai junto
 * com a sessão e se for um inteiro válido.
 * @param {{protocol: string, host: string}} loc
 * @param {{token: string, session: string | null, cols: number, rows: number, from?: number | null}} p
 * @returns {string}
 */
export function wsUrl(loc, p) {
  const scheme = loc.protocol === "https:" ? "wss:" : "ws:";
  const q = new URLSearchParams({ token: p.token, cols: String(p.cols), rows: String(p.rows) });
  if (p.session) {
    q.set("session", p.session);
    if (typeof p.from === "number" && Number.isSafeInteger(p.from) && p.from >= 0) q.set("from", String(p.from));
  }
  return `${scheme}//${loc.host}/ws?${q}`;
}

/**
 * Acrescenta a pasta onde a aba NOVA nasce (workspaces, item 8). Só vale sem sessão na URL:
 * reconectar numa sessão viva nunca leva `cwd`. O Mac confere a pasta dentro da raiz.
 * @param {string} url resultado de `wsUrl`
 * @param {string | null | undefined} cwd
 * @returns {string}
 */
export function withStartCwd(url, cwd) {
  if (typeof cwd !== "string" || !cwd) return url;
  const u = new URL(url);
  if (u.searchParams.has("session")) return url;
  u.searchParams.set("cwd", cwd);
  return u.toString();
}

/**
 * Prévias de tecla morta que o iOS mostra antes de confirmar o acento
 * (ex.: "˜" U+02DC antes do "~" de verdade). Nunca são o que você quis digitar.
 */
export const DEAD_KEY_PREVIEWS = new Set(["˜", "ˆ", "´", "¨", "ˇ"]);

/**
 * Espaço "inquebrável" (U+00A0). O iPad o envia ao confirmar uma tecla morta com espaço;
 * parece um espaço, mas o shell o trata como parte do nome ("cd ~/Desktop " falha).
 */
const NBSP = " ";

/** Caracteres que o teclado do iPad monta por composição (sujeitos a eco duplicado). */
function isComposedChar(/** @type {string} */ s) {
  return [...s].length === 1 && (`~^\`'"`.includes(s) || s.charCodeAt(0) > 127);
}

/** Janela em que um caractere repetido é eco, não digitação humana (ms). */
export const ECHO_WINDOW_MS = 40;

/** Quanto tempo um possível acento fica segurado esperando a letra (ms). */
export const DEAD_KEY_HOLD_MS = 800;

/**
 * Acento que o iPad "vaza" antes da letra pronta → marca Unicode que ele vira.
 * Ex.: ele envia "'" e logo depois "á" (que decomposto é "a" + U+0301).
 */
const ACCENT_MARKS = {
  "'": ["\u0301", "\u0327"], // agudo (á) e cedilha (ç: ' + c no teclado internacional)
  "`": ["\u0300"], // grave (à)
  "^": ["\u0302"], // circunflexo (â)
  "~": ["\u0303"], // til (ã)
  '"': ["\u0308"], // trema (ü)
};

/** "á" completa o acento "'"? (compara pela decomposição Unicode) */
function completesAccent(/** @type {string} */ accent, /** @type {string} */ next) {
  const marks = ACCENT_MARKS[/** @type {keyof typeof ACCENT_MARKS} */ (accent)];
  const decomposed = next.normalize("NFD");
  return !!marks && [...next].length === 1 && marks.some((m) => decomposed.includes(m));
}

/**
 * @typedef {object} InputFilter
 * @property {(data: string) => string} push  recebe o que o xterm enviou, devolve o que mandar ("" = nada)
 * @property {() => string} flush  libera o acento segurado (chamar após DEAD_KEY_HOLD_MS)
 * @property {() => boolean} hasPending  há um acento segurado?
 */

/**
 * Corrige a entrada do teclado do iPad em português (teclas mortas):
 *  1. remove a prévia ("˜~" → "~", "˜" sozinho → nada) e troca espaço inquebrável por espaço;
 *  2. descarta o eco: o mesmo caractere composto chegando de novo em < 40ms
 *     (o xterm envia no compositionend e de novo no evento input);
 *  3. segura um possível acento (' ` ^ ~ ") até a próxima tecla: se ela for a letra
 *     acentuada correspondente ("'" + "á"), o acento vazado é descartado; senão, vai junto.
 * Colagens (texto longo) passam intactas.
 * @param {() => number} [now] relógio em ms (injetável para testes)
 * @returns {InputFilter}
 */
export function createInputFilter(now = () => performance.now()) {
  let last = "";
  let lastAt = -Infinity;
  let pending = "";

  /** @param {string} data */
  function push(data) {
    if (data.length > 4) return flush() + data; // colagem ou sequência longa: não mexe
    const cleaned = [...data]
      .filter((c) => !DEAD_KEY_PREVIEWS.has(c))
      .map((c) => (c === NBSP ? " " : c))
      .join("");
    if (!cleaned) return "";
    const t = now();
    const isEcho = cleaned === last && isComposedChar(cleaned) && t - lastAt < ECHO_WINDOW_MS;
    last = cleaned;
    lastAt = t;
    if (isEcho) return "";

    if (pending && completesAccent(pending, cleaned)) {
      pending = "";
      return cleaned; // "'" + "á" → "á"
    }
    const out = flush();
    if (cleaned in ACCENT_MARKS) {
      pending = cleaned; // pode ser o vazamento de uma tecla morta: espera a próxima
      return out;
    }
    return out + cleaned;
  }

  function flush() {
    const out = pending;
    pending = "";
    return out;
  }

  return { push, flush, hasPending: () => pending !== "" };
}

/**
 * Escapa um caminho de arquivo para colar com segurança no zsh/bash.
 * @param {string} filePath
 * @returns {string}
 */
export function shellQuotePath(filePath) {
  // Caminho do Windows vai para o PowerShell: lá a aspa se escapa dobrando, e as aspas curvas também fecham o texto.
  if (/^(?:[a-zA-Z]:[\\/]|\\\\)/.test(filePath)) {
    return /^[a-zA-Z0-9_.\\/~:-]+$/.test(filePath) ? filePath : `'${filePath.replace(/['\u2018\u2019\u201a\u201b]/g, "$&$&")}'`;
  }
  if (/^[a-zA-Z0-9_./~:-]+$/.test(filePath)) return filePath;
  return `'${filePath.replaceAll("'", "'\\''")}'`;
}

/**
 * Permite abrir apenas URLs http/https (bloqueia javascript:, file:, data: etc.).
 * Também reescreve localhost / 127.0.0.1 para o host do Mac (ex.: 100.x.x.x),
 * permitindo abrir servidores dev do Mac direto no Safari do iPad!
 * @param {string} raw
 * @param {string} [macHostname]
 * @returns {string | null}
 */
export function resolveClickableUrl(raw, macHostname = "") {
  let u;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  if (
    macHostname &&
    macHostname !== "localhost" &&
    macHostname !== "127.0.0.1" &&
    macHostname !== "[::1]" &&
    (u.hostname === "localhost" || u.hostname === "127.0.0.1" || u.hostname === "[::1]" || u.hostname === "0.0.0.0")
  ) {
    u.hostname = macHostname;
  }
  return u.toString();
}

/**
 * Detector de fim de tarefa longa em uma aba: dispara `onNotify` quando uma rajada real
 * de saída (>= minBurstBytes) termina e fica silenciosa por `quietMs`, com `cooldownMs` anti-spam.
 * @param {{
 *   minBurstBytes?: number,
 *   quietMs?: number,
 *   cooldownMs?: number,
 *   onNotify: () => void,
 *   setTimer?: (fn: () => void, ms: number) => any,
 *   clearTimer?: (id: any) => void,
 *   now?: () => number,
 * }} opts
 */
export function createIdleNotifier(opts) {
  const minBurstBytes = opts.minBurstBytes ?? 200;
  const quietMs = opts.quietMs ?? 3000;
  const cooldownMs = opts.cooldownMs ?? 15_000;
  const setTimer = opts.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = opts.clearTimer ?? ((id) => clearTimeout(id));
  const now = opts.now ?? (() => Date.now());

  let burstBytes = 0;
  let lastNotifiedAt = -Infinity;
  /** @type {any} */ let timer = undefined;

  function reset() {
    if (timer !== undefined) clearTimer(timer);
    timer = undefined;
    burstBytes = 0;
  }

  /** @param {string} chunk */
  function onOutput(chunk) {
    if (!chunk) return;
    burstBytes += chunk.length;
    if (timer !== undefined) clearTimer(timer);
    if (burstBytes < minBurstBytes) return;
    timer = setTimer(() => {
      timer = undefined;
      burstBytes = 0;
      const t = now();
      if (t - lastNotifiedAt < cooldownMs) return;
      lastNotifiedAt = t;
      opts.onNotify();
    }, quietMs);
  }

  return { onOutput, reset };
}

/** Saída dos primeiros instantes depois de (re)conectar: histórico reenviado e prompt inicial. */
export const IDLE_WARMUP_MS = 3000;

/**
 * A saída desta aba entra no palpite de "tarefa concluída"? Só fora da tela (outra aba ou app em
 * segundo plano) e depois do aquecimento da conexão: reabrir o app ou restaurar um workspace
 * reenvia histórico e prompts em várias abas de uma vez, e isso não é tarefa nenhuma terminando.
 * @param {{ now: number; warmUntil: number; isActive: boolean; hidden: boolean }} p
 */
export function feedsIdleGuess(p) {
  if (p.isActive && !p.hidden) return false;
  return p.now >= p.warmUntil;
}

/**
 * Espera antes de tentar reconectar: 0.5s, 1s, 2s, 4s... até 10s.
 * @param {number} attempt começa em 0
 * @returns {number} milissegundos
 */
export function backoff(attempt) {
  return Math.min(10_000, 500 * 2 ** attempt);
}

/**
 * Liga um botão a uma ação disparada já no `pointerdown` (com `preventDefault`), como a barra de teclas.
 * Motivo: no iPad, o clique do trackpad/mouse num botão de formulário se perde. No `pointerdown` o campo
 * de texto perde o foco, o teclado e a área visível se reajustam, o botão se desloca e o `pointerup` cai
 * fora dele, então o navegador nunca entrega o `click` (o toque com o dedo é tolerante e funcionava).
 * O `click` continua valendo para Enter no campo, teclado e acessibilidade (esses chegam com
 * `detail === 0`). O `click` de ponteiro (`detail > 0`) que segue um `pointerdown` já tratado é ignorado,
 * para a ação nunca rodar duas vezes.
 * @param {EventTarget} el
 * @param {() => void} action
 */
export function onPress(el, action) {
  let pointerHandled = false;
  el.addEventListener("pointerdown", (ev) => {
    const button = /** @type {PointerEvent} */ (ev).button;
    if (typeof button === "number" && button !== 0) return; // só botão principal
    ev.preventDefault(); // mantém o foco/teclado onde está: nada se mexe sob o ponteiro
    pointerHandled = true;
    action();
  });
  el.addEventListener("click", (ev) => {
    ev.preventDefault(); // nunca deixa o formulário enviar sozinho (a ação já cuida disso)
    const fromPointer = /** @type {MouseEvent} */ (ev).detail > 0;
    const alreadyHandled = fromPointer && pointerHandled;
    pointerHandled = false;
    if (!alreadyHandled) action();
  });
}

/** Quanto o dedo pode andar e ainda ser um toque, em pixels. */
const TAP_SLOP = 10;

/**
 * Tecla da barra. Age no `pointerdown`, menos com o dedo numa barra que rola: ali só vale ao soltar, e
 * arrastar rola sem apertar nada (`pointercancel` = o navegador assumiu a rolagem).
 * O `preventDefault` no `pointerdown` mantém o foco e o teclado aberto nos dois casos.
 * @param {EventTarget} el @param {() => void} action @param {() => boolean} canScroll
 */
export function onBarPress(el, action, canScroll) {
  /** @type {{ id: number, x: number, y: number } | null} */
  let touch = null;
  el.addEventListener("pointerdown", (raw) => {
    const ev = /** @type {PointerEvent} */ (raw);
    ev.preventDefault();
    touch = null;
    if (ev.pointerType === "touch" && canScroll()) touch = { id: ev.pointerId, x: ev.clientX, y: ev.clientY };
    else action();
  });
  el.addEventListener("pointermove", (raw) => {
    const ev = /** @type {PointerEvent} */ (raw);
    if (touch && ev.pointerId === touch.id && Math.hypot(ev.clientX - touch.x, ev.clientY - touch.y) > TAP_SLOP) touch = null;
  });
  el.addEventListener("pointercancel", () => { touch = null; });
  el.addEventListener("pointerup", (raw) => {
    const ev = /** @type {PointerEvent} */ (raw);
    const start = touch;
    touch = null;
    if (start && ev.pointerId === start.id && Math.hypot(ev.clientX - start.x, ev.clientY - start.y) <= TAP_SLOP) action();
  });
}

const BAR = Object.freeze({ gap: 4, row: 36, min: 36, max: 48, system: 44, systemGap: 6, share: 0.4 });

/**
 * Arruma a barra pelas medidas que a janela informa, sem tamanhos fixos: o menor número de linhas em que
 * todas as teclas cabem inteiras. Os sistemas ficam ao lado, deitados ou, se isso poupar linhas, em pé.
 * A barra nunca passa de 40% da altura; se precisar de mais, `rows` é o que aparece e o resto rola.
 * @param {{ width: number, height: number, keys: number, systems: number }} size largura útil (sem as margens)
 * @returns {{ keyWidth: number, columns: number, rows: number, stacked: boolean, scrolls: boolean }}
 */
export function barLayout({ width, height, keys, systems }) {
  const { gap, row, min, max, system, systemGap, share } = BAR;
  const limit = Math.max(1, Math.floor((height * share + gap) / (row + gap)));
  /** @param {boolean} stacked */
  const plan = (stacked) => {
    const side = systems < 1 ? 0 : (stacked ? system : systems * system + (systems - 1) * systemGap) + systemGap;
    const area = Math.max(min, width - side);
    const most = Math.max(1, Math.floor((area + gap) / (min + gap)));
    const needed = Math.ceil(keys / Math.min(most, keys));
    const columns = Math.ceil(keys / needed);
    const keyWidth = Math.min(max, Math.floor(((area - (columns - 1) * gap) / columns) * 100) / 100);
    return { keyWidth, columns, rows: Math.min(needed, limit), stacked, scrolls: needed > limit, needed };
  };
  const flat = plan(false);
  const tall = plan(true);
  const best = systems > 1 && limit >= systems && Math.max(tall.needed, systems) < flat.needed ? tall : flat;
  const { needed: _, ...layout } = best;
  return layout;
}

/**
 * Teclas que respondem ao pedido de permissão do Claude Code: 1 = "Yes", Esc = cancelar/"No".
 * Sem "2 · Sempre" (não perguntar de novo): o roteiro proíbe botão de "permitir tudo"; quem
 * quiser isso escolhe no próprio terminal.
 */
export const APPROVAL_KEYS = Object.freeze({ yes: "1", esc: "\x1b" });

/**
 * Teclas padrão do Codex na tela de aprovação (a ordem das opções muda conforme o pedido,
 * então números não servem; os atalhos são fixos): y = "Yes", Esc = "No, and tell Codex what
 * to do differently". Sem "a" (não perguntar de novo), pelo mesmo motivo do Claude.
 */
export const CODEX_APPROVAL_KEYS = Object.freeze({ yes: "y", esc: "\x1b" });

/**
 * agy 1.6.0 (conferido num pedido real): 1 = "Yes, run command" (uma vez), Esc = cancelar. Sem
 * "2"/"3" ("sempre"), pelo mesmo motivo do Claude. Mesmas teclas de `ANSWER_KEYS` no servidor.
 */
export const AGY_APPROVAL_KEYS = Object.freeze({ yes: "1", esc: "\x1b" });

/**
 * Gemini CLI: só Esc (cancelar). A tecla de "permitir uma vez" não foi conferida, então o botão
 * "Sim" não aparece (`yes: ""`).
 */
export const GEMINI_APPROVAL_KEYS = Object.freeze({ yes: "", esc: "\x1b" });

/** IAs conhecidas (lista fechada; qualquer outra coisa = Claude). */
const AGENT_NAMES = Object.freeze({ claude: "Claude", codex: "Codex", agy: "agy", gemini: "Gemini" });

/**
 * Normaliza o nome da IA vindo do Mac.
 * @param {unknown} agent
 * @returns {"claude" | "codex" | "agy" | "gemini"}
 */
export function knownAgent(agent) {
  return agent === "codex" || agent === "agy" || agent === "gemini" ? agent : "claude";
}

/** Nome mostrado da IA. @param {unknown} agent */
export function agentName(agent) {
  return AGENT_NAMES[knownAgent(agent)];
}

/**
 * Teclas e rótulos dos botões de aprovação para a IA do aviso (desconhecida = Claude).
 * `yes: ""` = sem botão "Sim" (Gemini).
 * @param {unknown} agent
 * @returns {{ keys: Readonly<{ yes: string, esc: string }>, labels: { yes: string, esc: string } }}
 */
export function approvalButtons(agent) {
  const a = knownAgent(agent);
  if (a === "codex") return { keys: CODEX_APPROVAL_KEYS, labels: { yes: "y · Sim", esc: "Esc" } };
  if (a === "agy") return { keys: AGY_APPROVAL_KEYS, labels: { yes: "1 · Sim", esc: "Esc" } };
  if (a === "gemini") return { keys: GEMINI_APPROVAL_KEYS, labels: { yes: "", esc: "Esc" } };
  return { keys: APPROVAL_KEYS, labels: { yes: "1 · Sim", esc: "Esc" } };
}

/**
 * A entrada é uma tecla que VOCÊ apertou (letra, número, Enter, Esc, Ctrl+C, setas, colagem)?
 * Apps como o Claude Code consultam o terminal (ex.: ESC [ c) e ligam mouse e foco; o xterm
 * responde sozinho e isso chega aqui como "entrada" sem você ter respondido nada. Lista
 * positiva: qualquer outra sequência de escape não conta. Mesma regra de `src/approvals.ts`.
 * @param {string} data
 */
const KEY_SEQ = /^\x1b(?:\[[ABCD]|O[ABCD]|\[[1-6]~)/;
export function isUserKeystroke(data) {
  if (!data) return false;
  if (data === "\x1b") return true; // Esc sozinho
  // Varredura linear (não regex com quantificador aninhado, que travava com `\x1b[200~…\x1b[201~`
  // repetido — ReDoS, achado 31/12/2026). Mesma regra de `src/approvals.ts`.
  let i = 0;
  const n = data.length;
  while (i < n) {
    if (data[i] !== "\x1b") { i++; continue; }
    const rest = data.slice(i);
    const seq = KEY_SEQ.exec(rest);
    if (seq) { i += seq[0].length; continue; }
    if (rest.startsWith("\x1b[200~")) {
      const end = data.indexOf("\x1b[201~", i + 6);
      if (end < 0) return false;
      i = end + 6;
      continue;
    }
    return false;
  }
  return true;
}

/** Tamanho máximo do trecho do pedido mostrado no iPad (igual ao do servidor). */
export const MAX_APPROVAL_DETAIL = 2000;

/** Limites do mini-diff, iguais aos do servidor (src/approval-diff.ts). */
export const MAX_APPROVAL_DIFF_LINES = 200;
export const MAX_APPROVAL_DIFF_LINE_CHARS = 400;

/** Avisos que pedem dois toques em Permitir: a mudança não aparece inteira. */
const DIFF_CONFIRM = ["truncated", "protected", "unavailable", "partial"];

/**
 * Mini-diff de uma edição (item 13), só com campos conhecidos. null = pedido sem diff.
 * Diff ilegível = aviso "não deu para montar" (com dois toques), nunca silêncio.
 * @param {unknown} raw
 * @returns {{ lines: { kind: "add" | "del" | "ctx" | "hunk" | "file", no: string, text: string }[], summary: string, notes: string[], confirm: boolean } | null}
 */
export function approvalDiff(raw) {
  if (raw === undefined) return null;
  /** @type {Record<string, "add" | "del" | "ctx" | "hunk" | "file">} */
  const kinds = { "+": "add", "-": "del", " ": "ctx", "@": "hunk", f: "file" };
  const d = /** @type {Record<string, unknown>} */ (typeof raw === "object" && raw !== null ? raw : {});
  const count = (/** @type {unknown} */ v) => (typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : -1);
  const rows = Array.isArray(d.lines) ? d.lines : null;
  const codes = new Set(Array.isArray(d.notes) ? d.notes : []);
  const total = count(d.total);
  const valid =
    rows !== null &&
    Array.isArray(d.notes) &&
    total >= 0 &&
    count(d.add) >= 0 &&
    count(d.del) >= 0 &&
    rows.every((l) => Array.isArray(l) && typeof l[0] === "string" && Object.hasOwn(kinds, l[0]) && count(l[1]) >= 0 && typeof l[2] === "string");
  if (!valid) codes.clear(), codes.add("unavailable");
  const lines = (valid ? rows : []).slice(0, MAX_APPROVAL_DIFF_LINES).map((l) => ({
    kind: /** @type {"add"} */ (kinds[l[0]]),
    no: l[1] > 0 ? String(l[1]) : "",
    text: l[2].slice(0, MAX_APPROVAL_DIFF_LINE_CHARS),
  }));
  if (valid && (rows.length > lines.length || rows.some((l) => l[2].length > MAX_APPROVAL_DIFF_LINE_CHARS))) codes.add("truncated");
  const shown = lines.filter((l) => l.kind !== "hunk").length;
  const notes = [];
  if (codes.has("protected")) notes.push("Arquivo protegido: o conteúdo não aparece aqui. Confira no computador.");
  if (codes.has("unavailable")) notes.push("Não deu para montar o diff deste pedido.");
  if (codes.has("truncated")) {
    notes.push(shown < total ? `Diff cortado: mostrando ${shown} de ${total} linhas.` : "Diff cortado: há linhas longas demais para mostrar inteiras.");
  }
  if (codes.has("partial")) notes.push("Mostra só o texto novo; o que sai não aparece.");
  if (codes.has("binary")) notes.push("O arquivo atual não é texto ou é grande demais para comparar.");
  if (codes.has("fragment")) notes.push("Trecho não localizado no arquivo: mostra só o que o pedido trouxe.");
  if (codes.has("new")) notes.push("Arquivo novo.");
  if (codes.has("eol")) notes.push("Muda também as quebras de linha ou o fim do arquivo.");
  if (codes.has("dirty")) notes.push("Este arquivo já tem alteração sem commit.");
  if (codes.has("unchecked")) notes.push("Não deu para conferir se este arquivo já tem alteração sem commit.");
  if (valid && total === 0 && !codes.has("protected") && !codes.has("unavailable") && !codes.has("eol")) notes.push("Nenhuma linha muda.");
  return { lines, summary: valid && total > 0 ? `+${d.add} −${d.del}` : "", notes, confirm: DIFF_CONFIRM.some((c) => codes.has(c)) };
}

/** Quanto o primeiro toque em Permitir vale, e o intervalo mínimo (um toque duplo sem querer não aprova). */
export const APPROVAL_ARM_MS = 5000;
export const APPROVAL_ARM_MIN_MS = 500;

/**
 * O que um toque em Permitir faz quando o diff não aparece inteiro: "arm" = primeiro toque,
 * "wait" = rápido demais, "send" = confirma.
 * @param {boolean} confirm @param {number} armedAt 0 = não armado @param {number} now
 * @returns {"arm" | "wait" | "send"}
 */
export function allowStep(confirm, armedAt, now) {
  if (!confirm) return "send";
  if (!armedAt || now - armedAt > APPROVAL_ARM_MS) return "arm";
  return now - armedAt < APPROVAL_ARM_MIN_MS ? "wait" : "send";
}

/**
 * Cartão de um pedido de aprovação `{ t: "a" }` vindo do Mac: só campos conhecidos, com
 * limites. null = mensagem inválida (ignorada). O texto vai para a tela por textContent.
 * @param {unknown} msg
 * @param {string} tabName
 * `allow: false` = cartão sem "Permitir" (Gemini: o Mac só aceita Negar).
 * @returns {{ id: string, agent: "claude" | "codex" | "agy" | "gemini", title: string, tool: string, detail: string, ms: number, allow: boolean, diff?: NonNullable<ReturnType<typeof approvalDiff>> } | null}
 */
export function approvalCard(msg, tabName) {
  if (typeof msg !== "object" || msg === null) return null;
  const m = /** @type {Record<string, unknown>} */ (msg);
  if (typeof m.id !== "string" || !/^[0-9a-f]{32}$/.test(m.id)) return null;
  const agent = knownAgent(m.agent);
  const who = agentName(agent);
  const name = String(tabName || "aba").slice(0, 40);
  const tool = typeof m.tool === "string" && /^[A-Za-z0-9_.:-]{1,80}$/.test(m.tool) ? m.tool : "ferramenta";
  const detail = typeof m.detail === "string" ? m.detail.slice(0, MAX_APPROVAL_DETAIL) : "";
  const ms = typeof m.ms === "number" && Number.isFinite(m.ms) ? Math.min(Math.max(0, m.ms), 10 * 60_000) : 0;
  const diff = approvalDiff(m.diff);
  return { id: m.id, agent, title: `${who} pede aprovação · ${name}`, tool, detail, ms, allow: m.noAllow !== true, ...(diff ? { diff } : {}) };
}

/**
 * O que mostrar quando um pedido termina `{ t: "ad", r }`. null = nada (cancelado: a IA
 * desistiu ou você respondeu no terminal). `keys`: mostrar o aviso antigo com as teclas,
 * porque a pergunta foi para o terminal.
 * @param {unknown} r
 * @returns {{ text: string, keys: boolean } | null}
 */
export function approvalOutcome(r) {
  if (r === "allow") return { text: "Permitido uma vez", keys: false };
  if (r === "deny") return { text: "Negado", keys: false };
  if (r === "expired") return { text: "Tempo esgotado: a pergunta foi para o terminal", keys: true };
  if (r === "invalid") return { text: "Esse pedido já tinha terminado: nada foi aprovado", keys: false };
  return null;
}

/**
 * Texto do aviso da IA mostrado dentro do app (o nome da aba só aparece aqui, no iPad; o
 * push usa só textos fixos).
 * @param {string} kind "stop" | "error" | "permission" | "waiting"
 * @param {string} tabName
 * @param {unknown} [agent] "claude" (padrão) | "codex" | "agy" | "gemini"
 * @returns {{ text: string, approval: boolean, autoHideMs: number } | null}
 */
export function claudeNotice(kind, tabName, agent) {
  const name = String(tabName || "aba").slice(0, 40);
  const who = agentName(agent);
  if (kind === "permission") return { text: `${who} precisa da sua aprovação · ${name}`, approval: true, autoHideMs: 0 };
  if (kind === "waiting") return { text: `${who} está esperando você · ${name}`, approval: false, autoHideMs: 0 };
  if (kind === "error") return { text: `${who} parou com um erro · ${name}`, approval: false, autoHideMs: 0 };
  if (kind === "stop") return { text: `${who} terminou · ${name}`, approval: false, autoHideMs: 8000 };
  return null;
}

/** "Linux · Codex"; sistema desconhecido fica só com o nome. @param {string} system @param {string} who */
export function noticeTitle(system, who) {
  return system ? `${system} · ${who}` : who;
}

/**
 * Notificação local do app: mesmo formato do push (onde e quem no título), mais o nome da aba.
 * @param {string} system @param {string} kind @param {string} tabName @param {unknown} [agent]
 * @returns {{ title: string, body: string } | null}
 */
export function localNotice(system, kind, tabName, agent) {
  const n = claudeNotice(kind, tabName, agent);
  if (!n) return null;
  const who = agentName(agent);
  const said = n.text.slice(who.length + 1);
  return { title: noticeTitle(system, who), body: said.charAt(0).toUpperCase() + said.slice(1) };
}

/**
 * Como o 🔔 liga os avisos com o iPad bloqueado neste aparelho:
 *  - "webpush": termpad aberto pelo ícone da Tela de Início (PWA) com HTTPS — sem app extra;
 *  - "ntfy": app nativo (o iOS não entrega Web Push ao WKWebView; usa o app ntfy);
 *  - "install": Safari comum — precisa adicionar à Tela de Início primeiro;
 *  - "unsupported": sem HTTPS ou navegador sem Web Push.
 * @param {{ isNativeApp: boolean, standalone: boolean, secureContext: boolean, hasServiceWorker: boolean, hasPushManager: boolean }} env
 * @returns {"webpush" | "ntfy" | "install" | "unsupported"}
 */
export function pushMode(env) {
  if (env.isNativeApp) return "ntfy";
  if (!env.secureContext || !env.hasServiceWorker) return "unsupported";
  if (env.standalone && env.hasPushManager) return "webpush";
  if (!env.standalone) return "install";
  return "unsupported";
}

/**
 * O ntfy deste iPad já vai mostrar este aviso? Então o app não repete na notificação local.
 * Só quando o servidor disse que o aviso sai por push E este iPad confirmou ("Já assinei") o canal
 * que está ligado agora: canal desligado ou trocado = o app volta a avisar sozinho.
 * @param {unknown} pushed veio um `{ t: "np" }` logo antes do aviso
 * @param {{ ntfy?: { enabled?: boolean, topic?: string | null } } | null} config
 * @param {string | null} confirmedTopic
 */
export function ntfyCoversNotice(pushed, config, confirmedTopic) {
  const topic = config?.ntfy?.enabled ? config.ntfy.topic : null;
  return pushed === true && Boolean(topic) && topic === confirmedTopic;
}

/**
 * O ícone "TP Avisos" deste iPad já vai mostrar este aviso? Só quando o aviso sai por push E o ícone que a
 * pessoa confirmou ("Chegou neste iPad") está entre os ligados que o servidor mandou junto. Na dúvida, false.
 * @param {unknown} pushed veio um `{ t: "np" }` logo antes do aviso
 * @param {unknown} icons `i` desse `np` @param {string | null} here ícone confirmado neste iPad
 */
export function iconCoversNotice(pushed, icons, here) {
  return pushed === true && Boolean(here) && Array.isArray(icons) && icons.includes(here);
}

/**
 * Estado de cada canal para o painel do 🔔. "here" = ligado e confirmado neste iPad; "on" = ligado, sem saber
 * se é neste iPad; "off" = desligado. `toConfirm`: ícones ligados que podem ser deste iPad.
 * @param {{ icons?: unknown, ntfy?: { enabled?: boolean, topic?: string | null } } | null} config
 * @param {{ icon: string | null, topic: string | null }} here o que este iPad confirmou
 * @returns {{ icon: "here" | "on" | "off", ntfy: "here" | "on" | "off", toConfirm: string[] }}
 */
export function noticeChannels(config, here) {
  const list = Array.isArray(config?.icons) ? config.icons : [];
  /** @type {string[]} */
  const on = list.flatMap((/** @type {any} */ i) => (i?.on === true && typeof i.id === "string" ? [i.id] : []));
  const mine = Boolean(here.icon) && on.includes(/** @type {string} */ (here.icon));
  const topic = config?.ntfy?.enabled ? config.ntfy.topic : null;
  return {
    icon: mine ? "here" : on.length ? "on" : "off",
    ntfy: !topic ? "off" : topic === here.topic ? "here" : "on",
    toConfirm: mine ? [] : on,
  };
}

/**
 * Escolha própria do app nativo; não altera as boas-vindas do Safari/PWA.
 * Configuração desconhecida (erro, timeout ou 503) nunca conta como avisos desligados.
 * @param {{ isNativeApp: boolean, connected: boolean, configReady: boolean, seen: boolean,
 * busy: boolean, visible: boolean, ntfy: { enabled: boolean, topic: string | null } | null,
 * confirmedTopic: string | null }} s
 * @returns {"choose" | null}
 */
export function nativeNoticeStep(s) {
  if (!s.isNativeApp || !s.connected || !s.configReady || !s.ntfy || s.seen || s.busy || !s.visible) return null;
  if (s.ntfy.enabled && s.ntfy.topic && s.ntfy.topic === s.confirmedTopic) return null;
  return "choose";
}

/** Chave VAPID (base64url) em bytes, como o pushManager.subscribe espera. @param {string} s */
export function base64UrlToBytes(s) {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4);
  const bin = atob(b64);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

/**
 * Está dentro do app nativo do termpad (WKWebView)? Só ele registra a ponte `termpadNotify`.
 * Não dá para usar o user agent: o termpad aberto pelo ícone da Tela de Início (PWA) também
 * se identifica sem "Safari/", igual ao app nativo.
 * @param {any} globalObj
 */
export function hasNativeBridge(globalObj) {
  return Boolean(globalObj?.webkit?.messageHandlers?.termpadNotify);
}

/**
 * Código de pareamento de uso único do QR (#p=..., 3 minutos). Só aceita o formato gerado pelo
 * Mac (22 caracteres base64url); qualquer outra coisa é ignorada.
 * @param {string} hash ex.: "#p=abc..."
 * @returns {string | null}
 */
export function pairCodeFromHash(hash) {
  const p = new URLSearchParams(hash.replace(/^#/, "")).get("p");
  return p && /^[A-Za-z0-9_-]{22}$/.test(p) ? p : null;
}

/**
 * iPad ou iPhone? O iPad se apresenta como "Macintosh" no Safari; o que o separa do Mac de
 * verdade é a tela de toque.
 * @param {{ userAgent: string, maxTouchPoints: number }} nav
 */
export function isAppleTouchDevice(nav) {
  if (/iPad|iPhone|iPod/.test(nav.userAgent)) return true;
  return /Macintosh/.test(nav.userAgent) && nav.maxTouchPoints > 1;
}

/**
 * Qual tela de boas-vindas mostrar (no máximo uma, e só uma vez cada):
 *  - "install": Safari do iPad já conectado → ensina a pôr o termpad na Tela de Início;
 *  - "notify": aberto pelo ícone da Tela de Início → oferece ligar os avisos;
 *  - null: nada (app nativo, computador, sem acesso ainda, já visto ou avisos já ligados).
 * @param {{ connected: boolean, isNativeApp: boolean, standalone: boolean, appleTouch: boolean,
 *   pushMode: string, pushOn: boolean, seenInstall: boolean, seenNotify: boolean }} s
 * @returns {"install" | "notify" | null}
 */
export function welcomeStep(s) {
  if (!s.connected || s.isNativeApp) return null;
  if (s.standalone) return s.pushMode === "webpush" && !s.pushOn && !s.seenNotify ? "notify" : null;
  if (s.appleTouch && s.pushMode === "install" && !s.seenInstall) return "install";
  return null;
}

/**
 * O que a pessoa colou na tela de acesso: o código de uso único (sozinho ou no link do QR, #p=)
 * ou o token permanente (sozinho ou no link antigo, #t=). Código e token não se confundem:
 * o código tem 22 caracteres e o token gerado pelo Mac tem 32.
 * @param {string} raw
 * @returns {{ kind: "code", code: string } | { kind: "token", token: string } | null}
 */
export function parseAccessInput(raw) {
  const text = String(raw ?? "").trim();
  if (!text) return null;
  if (/^https?:\/\//i.test(text)) {
    // Link: só vale com #p= ou #t= válidos; um endereço sem código nunca vira "token".
    const hashAt = text.indexOf("#");
    if (hashAt < 0) return null;
    const hash = text.slice(hashAt);
    const code = pairCodeFromHash(hash);
    if (code) return { kind: "code", code };
    const t = tokenFromHash(hash);
    return t ? { kind: "token", token: t } : null;
  }
  if (/^[A-Za-z0-9_-]{22}$/.test(text)) return { kind: "code", code: text };
  if (/\s/.test(text)) return null;
  return { kind: "token", token: text };
}

/** Tempo que falta, como "2:59" (nunca negativo). @param {number} ms */
export function formatCountdown(ms) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

/**
 * Tamanho em que cada quadro da câmera é analisado: no máximo `max` px no lado maior, sem
 * esticar. Menor = leitura mais rápida e sem esquentar o iPad; o QR do terminal é grande.
 * @param {number} w @param {number} h @returns {{ w: number, h: number }}
 */
export function scanFrameSize(w, h, max = 640) {
  if (!(w > 0) || !(h > 0)) return { w: 0, h: 0 };
  const k = Math.min(1, max / Math.max(w, h));
  return { w: Math.round(w * k), h: Math.round(h * k) };
}

/**
 * O que a câmera leu vale como acesso? Só o link do termpad (#p= ou #t=) ou o código sozinho.
 * Qualquer outro QR (Wi-Fi, site, cardápio) é ignorado: nunca vira "token".
 * @param {string} text
 */
export function accessFromQr(text) {
  const access = parseAccessInput(text);
  if (!access) return null;
  if (access.kind === "code") return access;
  return /^https?:\/\//i.test(String(text).trim()) ? access : null;
}

/**
 * Recortes de cada quadro da câmera, um por quadro, em rodízio. O meio do quadro (onde a
 * moldura da tela manda apontar) é analisado com mais resolução do que o quadro inteiro:
 * um QR pequeno ou de longe passa a ter módulos grandes o bastante para o jsQR.
 *  - "centro": quadrado central do tamanho do lado menor (o que aparece na moldura);
 *  - "perto": 60% do centro (QR pequeno / iPad longe da tela);
 *  - "tudo": o quadro inteiro (QR fora do centro).
 * Cada recorte sai reduzido para no máximo `max` px no lado maior.
 * @param {number} w @param {number} h
 * @returns {Array<{ sx: number, sy: number, sw: number, sh: number, dw: number, dh: number }>}
 */
export function scanCrops(w, h, max = 720) {
  if (!(w > 0) || !(h > 0)) return [];
  const side = Math.min(w, h);
  const square = (k) => {
    const s = Math.round(side * k);
    const d = Math.min(s, max);
    return { sx: Math.round((w - s) / 2), sy: Math.round((h - s) / 2), sw: s, sh: s, dw: d, dh: d };
  };
  const whole = scanFrameSize(w, h, max);
  return [square(1), square(0.6), { sx: 0, sy: 0, sw: w, sh: h, dw: whole.w, dh: whole.h }];
}

/**
 * Copiar e colar do terminal no iPad com mouse/trackpad (Safari e ícone da Tela de Início).
 *
 * Problemas que isto resolve:
 *  - O xterm só copia quando o evento `copy` nasce dentro dele; o "Editar › Copiar" da barra de
 *    menus do iPad nasce no documento e se perdia.
 *  - O "Editar › Colar" fora do campo escondido do xterm também se perdia.
 *  - Selecionar e soltar o mouse não copiava nada: agora copia sozinho (como no Terminal do Mac
 *    com "copiar ao selecionar"), com o aviso "copiado".
 *
 * @param {{
 *   getTerm: () => ({ hasSelection(): boolean, getSelection(): string, paste(text: string): void, element?: { contains(n: unknown): boolean } } | null | undefined),
 *   writeText: (text: string) => Promise<void>,
 *   onCopied?: (text: string) => void,
 *   clean?: (text: string) => string,
 * }} opts
 */
export function createTerminalClipboard(opts) {
  /** O botão esquerdo desceu dentro do terminal ativo (um arrasto de seleção pode estar começando). */
  let armed = false;

  /** Campo de texto dos nossos formulários (busca, snippets, renomear…): fica com o padrão do Safari. */
  const isFormField = (/** @type {any} */ target) => {
    const tag = typeof target?.tagName === "string" ? target.tagName.toUpperCase() : "";
    if (tag !== "INPUT" && tag !== "TEXTAREA") return target?.isContentEditable === true;
    // O campo escondido do xterm é um TEXTAREA, mas é o próprio terminal.
    return !target?.classList?.contains?.("xterm-helper-textarea");
  };

  /** Seleção atual do terminal ativo ("" quando não há). */
  const selection = () => {
    const term = opts.getTerm();
    if (!term || !term.hasSelection()) return "";
    const text = term.getSelection();
    return opts.clean ? opts.clean(text) : text;
  };

  return {
    /** Chamar no `pointerdown` do documento (fase de captura). */
    pointerDown(/** @type {any} */ ev) {
      const term = opts.getTerm();
      armed =
        (typeof ev?.button !== "number" || ev.button === 0) &&
        Boolean(term?.element && ev?.target && term.element.contains(ev.target));
    },

    /**
     * Chamar no `mouseup` da janela (fase de bolha): roda depois do xterm fechar a seleção no
     * `mouseup` do documento. O `onSelectionChange` do xterm chega só no quadro seguinte, tarde
     * demais: a cópia ficava para o próximo clique (às vezes em outra aba).
     */
    async mouseUp(/** @type {any} */ ev) {
      if (typeof ev?.button === "number" && ev.button !== 0) return false;
      if (!armed) return false;
      armed = false;
      const text = selection();
      if (!text) return false;
      try {
        await opts.writeText(text);
      } catch {
        return false; // sem permissão de área de transferência: o "Editar › Copiar" ainda serve
      }
      opts.onCopied?.(text);
      return true;
    },

    /** Chamar no evento `copy` do documento (Cmd+C e "Editar › Copiar"). */
    copy(/** @type {any} */ ev) {
      if (ev?.defaultPrevented) return false; // o xterm já copiou
      if (isFormField(ev?.target)) return false;
      const text = selection();
      if (!text || !ev?.clipboardData) return false;
      ev.clipboardData.setData("text/plain", text);
      ev.preventDefault();
      opts.onCopied?.(text);
      return true;
    },

    /** Chamar no evento `paste` do documento (Cmd+V e "Editar › Colar"). */
    paste(/** @type {any} */ ev) {
      if (ev?.defaultPrevented) return false; // o xterm já colou
      if (isFormField(ev?.target)) return false;
      const term = opts.getTerm();
      if (!term) return false;
      if (term.element && ev?.target && term.element.contains(ev.target)) return false; // o xterm cuida
      const text = ev?.clipboardData?.getData("text/plain") ?? "";
      if (!text) return false;
      ev.preventDefault();
      term.paste(text);
      return true;
    },
  };
}

/**
 * Resposta automática do terminal a uma pergunta de programa (cor, tipo, posição do cursor, modos), nunca uma
 * tecla. Ao reenviar o histórico, as perguntas antigas são lidas de novo e não há mais ninguém esperando: a
 * resposta cairia na linha de comando como texto digitado.
 * @param {string} data
 */
export function isTerminalReply(data) {
  // eslint-disable-next-line no-control-regex
  return /^(?:\x1b\[[?>=]?[\d;]*(?:c|R|n|t|\$y)|\x1b\[\?[\d;]*u|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1bP[^\x1b]*\x1b\\)+$/.test(data);
}

/** Maior texto que um programa pode copiar de uma vez (o app nativo recusa acima disso). */
export const MAX_PROGRAM_COPY_CHARS = 200_000;

/**
 * Lê um OSC 52 (o que vem depois de "52;"): `<destinos>;<base64 em UTF-8>`. Só gravação: o pedido de
 * leitura (`?`) nunca é atendido, porque entregaria ao programa o que o usuário copiou.
 * null = nada a fazer (leitura, vazio, formato estranho, só a seleção primária do X11).
 * @param {unknown} data
 * @returns {{ text: string } | { tooBig: true } | null}
 */
export function parseProgramCopy(data) {
  if (typeof data !== "string") return null;
  const sep = data.indexOf(";");
  if (sep < 0 || sep > 12) return null;
  const targets = data.slice(0, sep);
  if (!/^[cpqs0-7]*$/.test(targets) || (targets !== "" && !/[cs]/.test(targets))) return null;
  // Um caractere ocupa no máximo 3 bytes por unidade UTF-16, e 3 bytes viram 4 letras de base64.
  if (data.length - sep - 1 > MAX_PROGRAM_COPY_CHARS * 4 + 4) return { tooBig: true };
  const b64 = data.slice(sep + 1);
  if (!b64 || !/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) return null;
  try {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
    if (!text) return null;
    return text.length > MAX_PROGRAM_COPY_CHARS ? { tooBig: true } : { text };
  } catch {
    return null;
  }
}

/**
 * Cópia feita pelo programa da aba (OSC 52). Sempre consome a sequência e nunca responde a ela.
 * `allowed` decide na hora: aba em segundo plano, página escondida e histórico reenviado não copiam.
 * @param {{ parser: { registerOscHandler(id: number, cb: (data: string) => boolean): unknown } }} term
 * @param {{ allowed: () => boolean, onCopy: (text: string) => void, onTooBig?: () => void }} opts
 */
export function bindProgramCopy(term, opts) {
  term.parser.registerOscHandler(52, (data) => {
    if (!opts.allowed()) return true;
    const copy = parseProgramCopy(data);
    if (copy && "text" in copy) opts.onCopy(copy.text);
    else if (copy) opts.onTooBig?.();
    return true;
  });
}

/**
 * Sem conexão, só texto legível pode virar rascunho. Não é fila de reenvio.
 * Marcadores de bracketed paste identificam a colagem, mas não fazem parte do texto.
 * @param {string} data
 * @param {boolean} composerOpen
 * @param {boolean} sameTab
 * @returns {{kind: 'discard'} | {kind: 'blocked'} | {kind: 'open' | 'append', text: string}}
 */
export function offlineInputDecision(data, composerOpen, sameTab) {
  const bracketed = data.startsWith('\x1b[200~') && data.endsWith('\x1b[201~');
  const text = bracketed ? data.slice(6, -6) : data;
  // ESC, C1 e controles não textuais incluem foco, mouse, respostas e atalhos.
  if (!text || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/u.test(text) || (!bracketed && /^[\t\r\n]+$/u.test(text))) {
    return { kind: 'discard' };
  }
  if (composerOpen && !sameTab) return { kind: 'blocked' };
  return { kind: composerOpen ? 'append' : 'open', text };
}
