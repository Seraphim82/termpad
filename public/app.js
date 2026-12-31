// @ts-check
/**
 * Cliente do termpad: múltiplas abas/sessões com xterm.js + WebSocket,
 * cuidando das manias do iPad (teclado virtual, Magic Keyboard, Safari em segundo plano).
 */
import { pageHasUnsaved } from "./systems.js?v=__VERSION__";
import {
  FUNCTION_KEYS,
  DEAD_KEY_HOLD_MS,
  KEYS,
  applyCtrl,
  backoff,
  createIdleNotifier,
  allowStep,
  APPROVAL_ARM_MS,
  approvalButtons,
  knownAgent,
  approvalCard,
  approvalOutcome,
  isUserKeystroke,
  offlineInputDecision,
  base64UrlToBytes,
  claudeNotice,
  barLayout,
  localNotice,
  onBarPress,
  noticeTitle,
  createInputFilter,
  bindProgramCopy,
  createTerminalClipboard,
  hasNativeBridge,
  isTerminalReply,
  iconCoversNotice,
  noticeChannels,
  ntfyCoversNotice,
  nativeNoticeStep,
  onPress,
  pairCodeFromHash,
  formatCountdown,
  isAppleTouchDevice,
  parseAccessInput,
  scanCrops,
  accessFromQr,
  welcomeStep,
  pushMode,
  ctrlFromKeyEvent,
  resolveClickableUrl,
  hashTokenChange,
  shellQuotePath,
  tabShortcutFromKeyEvent,
  tokenFromHash,
  wsUrl,
  withStartCwd,
  feedsIdleGuess,
  IDLE_WARMUP_MS,
} from "./keys.js?v=__VERSION__";
import { createUpdateAllUI } from "./update-all.js?v=__VERSION__";
import { REDEPLOY_GIVE_UP_MS, REDEPLOY_POLL_MS, REDEPLOY_PROMPT, redeployDone, redeployStartMessage } from "./redeploy.js?v=__VERSION__";
import { DEFAULT_FONT_SIZE, THEMES, clampFontSize, nextTheme, resolveTheme, themeSwatch } from "./themes.js?v=__VERSION__";
import { projectCommand, projectError, startCard, startKey, startRoom } from "./start.js?v=__VERSION__";
import { addSnippet, mergeMissingSnippets, parseSnippets, removeSnippet, RESUME_SNIPPETS } from "./snippets.js?v=__VERSION__";
import { describeConnection, lostSessionNotice, newPageVersion, outputSeq, reconnectMessage, resumeStart } from "./connection.js?v=__VERSION__";
import {
  analyzePaste,
  composerText,
  hostLabel,
  pasteDecision,
  pastedImageName,
  pasteImageDecision,
  pasteFileBytes,
  pastePayload,
  pasteWarnings,
  suggestPasteFilename,
} from "./paste.js?v=__VERSION__";
import {
  apiPath,
  detectEol,
  displayPath,
  filesErrorMessage,
  findFileRefs,
  formatSize,
  joinPath,
  lineAt,
  lineOffset,
  openErrorMessage,
  parentPath,
  parseOpenInput,
  saveWarningMessage,
} from "./files.js?v=__VERSION__";
import {
  branchSummary,
  canPush,
  commitLabel,
  diffStats,
  gitErrorMessage,
  groupEntries,
  acceptReviewed,
  parseDiff,
  pushLabel,
  reviewNotice,
  snapshotStaged,
  statusLabel,
  unreviewedPaths,
} from "./git.js?v=__VERSION__";
import { bindUsage } from "./usage.js?v=__VERSION__";
import { MAX_LINK_ROWS, doubtIfCut, isLocalLogin, linksOnRow, rowText } from "./links.js?v=__VERSION__";
import { groupPorts, portDetail, portLink, portsErrorMessage, shareNotice } from "./ports.js?v=__VERSION__";
import { createMarkSender, markDone, markError, markTitle, pendingMarks } from "./mark.js?v=__VERSION__";
import { awayDetail, awayRows, leaveMark, MIN_AWAY_MS, parseMark as parseAwayMark } from "./away.js?v=__VERSION__";
import { badgeCount, dotClass, needsYou, parseAgentRows, parseSeen, pruneSeen, rowDetail, sortAgentRows } from "./agents.js?v=__VERSION__";
import { AWAKE_IDLE_MS, AWAKE_TICK_MS, awakeMode, awakeNote, awakeReason, createScreenKeeper } from "./awake.js?v=__VERSION__";
import { replyBlock, replyKey, replyNote, replySnippet } from "./reply.js?v=__VERSION__";
import { plainSymbols, symbolsAsText } from "./symbols.js?v=__VERSION__";
import { buildPaletteItems, filterPalette, moveSelection } from "./palette.js?v=__VERSION__";
import { cellAt, LONG_PRESS_MS, moveTouchScroll, selectionRange, startTouchScroll, touchScrollMode, wordBounds } from "./touch-scroll.js?v=__VERSION__";
import { addPair, appendPairs, layoutFor, MAX_PAIRS, PAIR_COLORS, pairOf, pairsFromIndices, pairsToIndices, pickPartner, prunePairs, removeTab, restorePairs, serializePairs } from "./pairs.js?v=__VERSION__";
import {
  buildSaveRequest,
  DEFAULT_MAX_SESSIONS,
  parseWorkspaceList,
  planRestore,
  refusedCwdNotice,
  restoredTabName,
  saveUnits,
  selectForSave,
  workspaceErrorMessage,
} from "./workspaces.js?v=__VERSION__";
import {
  blocksKey,
  blockSummary,
  blockTone,
  createBlockTracker,
  displayCmd,
  copyMethod,
  emptyBlocksMessage,
  parseMark,
  textBetween,
} from "./blocks.js?v=__VERSION__";

/** @type {any} */ const g = globalThis;
/** App nativo do termpad (WKWebView com a ponte termpadNotify). O PWA NÃO é nativo. */
const isNativeApp = hasNativeBridge(g);
/** Sistema do computador conectado, para o título das notificações do app (o servidor preenche). */
const HOST_SYSTEM = "__HOST_MARK__";
/**
 * Cmd+1..9 trocam de aba no app nativo e no PWA da Tela de Início (que também se identifica sem
 * "Safari/"); no Safari comum o Cmd+número é do próprio navegador.
 */
const allowMetaShortcuts = isNativeApp || !/Safari\//.test(navigator.userAgent);
const STORE = {
  token: "termpad.token",
  activeSession: "termpad.session",
  /** Pares de abas divididas (item 8b), pelos ids das sessões: voltam ao reabrir o app. */
  pairs: "termpad.pairs",
  /** Painel dos agentes (item 9): quando você viu cada aba, para "terminou" sair do selo. */
  agentsSeen: "termpad.agents.seen",
  /** Enquanto você saiu (item 14): quando o app saiu da tela (vale também se o iPadOS o encerrar). */
  awaySince: "termpad.away.since",
  /** Tela ligada enquanto uma IA trabalha (item 18): "1" = ligado neste aparelho. */
  awake: "termpad.awake",
  theme: "termpad.theme",
  fontSize: "termpad.fontSize",
  snippets: "termpad.snippets",
  /** Já ofereceu os snippets de "continuar" das IAs (uma vez; se apagar, não voltam). */
  snippetsResume: "termpad.snippets.resume",
  /** Boas-vindas já vistas (uma vez cada): no Safari e no ícone da Tela de Início. */
  welcomeInstall: "termpad.welcome.install",
  welcomeNotify: "termpad.welcome.notify",
  ntfyHere: "termpad.ntfy.here", // canal do ntfy que ESTE iPad confirmou que assina
  iconHere: "termpad.avisos.here", // ícone "TP Avisos" que a pessoa confirmou neste iPad (id curto)
  nativeNotice: "termpad.native.notice", // localStorage: uma escolha por origem (também no WKWebView)
};
/** Código de uso único que este Safari deixou no #p= para o ícone da Tela de Início levar. */
const HANDOFF_KEY = "termpad.handoff";

/** localStorage pode falhar (aba privada); nunca deixe isso quebrar o terminal. */
const store = {
  /** @param {string} k */ get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  /** @param {string} k @param {string} v */ set: (k, v) => { try { localStorage.setItem(k, v); } catch {} },
  /** @param {string} k */ del: (k) => { try { localStorage.removeItem(k); } catch {} },
};

// Painel dos agentes (item 9): estado de cada aba do Mac e quando você viu cada uma. Aqui em cima
// porque a barra de abas (renderTabs) e activateTab usam desde a primeira aba.
/** @typedef {import("./agents.js").AgentRow} AgentRow */
/** @type {Map<string, AgentRow>} */ const agentsById = new Map();
/** @type {Record<string, number>} */ let agentsSeen = parseSeen(store.get(STORE.agentsSeen));

// Enquanto você saiu (item 14). `since`: saída ainda não resumida; `back`: quando você voltou.
/** @type {{ since: number | null, back: number, loading: boolean }} */
const away = { since: parseAwayMark(store.get(STORE.awaySince), Date.now()), back: Date.now(), loading: false };
/** @type {{ since: number, rows: import("./away.js").AwayRow[] } | null} */ let awayCard = null;

/** sessionStorage pode falhar (aba privada): nunca deixe isso quebrar o terminal. */
const sessionStore = {
  /** @param {string} k */ get: (k) => { try { return sessionStorage.getItem(k); } catch { return null; } },
  /** @param {string} k @param {string} v */ set: (k, v) => { try { sessionStorage.setItem(k, v); } catch {} },
  /** @param {string} k */ del: (k) => { try { sessionStorage.removeItem(k); } catch {} },
};

const termHost = /** @type {HTMLElement} */ (document.getElementById("term"));
const tabListEl = /** @type {HTMLElement} */ (document.getElementById("tab-list"));
const tabAddBtn = /** @type {HTMLButtonElement} */ (document.getElementById("tab-add"));
const searchBtn = /** @type {HTMLButtonElement} */ (document.getElementById("search-btn"));
const connEl = /** @type {HTMLButtonElement} */ (document.getElementById("conn"));
const connTextEl = /** @type {HTMLElement} */ (document.getElementById("conn-text"));
const splitBtn = /** @type {HTMLButtonElement} */ (document.getElementById("split-btn"));
const fontDecBtn = /** @type {HTMLButtonElement} */ (document.getElementById("font-dec"));
const fontIncBtn = /** @type {HTMLButtonElement} */ (document.getElementById("font-inc"));
const themeBtn = /** @type {HTMLButtonElement} */ (document.getElementById("theme-btn"));
const statusEl = /** @type {HTMLElement} */ (document.getElementById("status"));
const ctrlBtn = /** @type {HTMLElement} */ (document.querySelector('[data-key="ctrl"]'));

const searchBar = /** @type {HTMLFormElement} */ (document.getElementById("search-bar"));
const searchInput = /** @type {HTMLInputElement} */ (document.getElementById("search-input"));
const searchPrevBtn = /** @type {HTMLButtonElement} */ (document.getElementById("search-prev"));
const searchNextBtn = /** @type {HTMLButtonElement} */ (document.getElementById("search-next"));
const searchCloseBtn = /** @type {HTMLButtonElement} */ (document.getElementById("search-close"));

const loginForm = /** @type {HTMLFormElement} */ (document.getElementById("login"));
const tokenInput = /** @type {HTMLInputElement} */ (document.getElementById("token-input"));
const loginError = /** @type {HTMLElement} */ (document.getElementById("login-error"));

const renameForm = /** @type {HTMLFormElement} */ (document.getElementById("rename"));
const renameInput = /** @type {HTMLInputElement} */ (document.getElementById("rename-input"));
const renameCancelBtn = /** @type {HTMLButtonElement} */ (document.getElementById("rename-cancel"));
const downloadModal = /** @type {HTMLFormElement} */ (document.getElementById("download-modal"));
const downloadPathInput = /** @type {HTMLInputElement} */ (document.getElementById("download-path"));
const downloadCancelBtn = /** @type {HTMLButtonElement} */ (document.getElementById("download-cancel"));
const snippetsPanel = /** @type {HTMLElement} */ (document.getElementById("snippets-panel"));
const snippetsListEl = /** @type {HTMLElement} */ (document.getElementById("snippets-list"));
const snippetForm = /** @type {HTMLFormElement} */ (document.getElementById("snippet-form"));
const snippetLabelInput = /** @type {HTMLInputElement} */ (document.getElementById("snippet-label"));
const snippetCmdInput = /** @type {HTMLInputElement} */ (document.getElementById("snippet-cmd"));
const snippetsBtn = /** @type {HTMLElement} */ (document.querySelector('[data-key="snippets"]'));
const uploadInput = /** @type {HTMLInputElement} */ (document.getElementById("upload-input"));
/** Botões de confirmar dos formulários (agem no pointerdown: veja onPress em keys.js). */
const loginSubmitBtn = /** @type {HTMLButtonElement} */ (document.querySelector('#login button[type="submit"]'));
const renameSubmitBtn = /** @type {HTMLButtonElement} */ (document.querySelector('#rename button[type="submit"]'));
const downloadSubmitBtn = /** @type {HTMLButtonElement} */ (document.querySelector('#download-modal button[type="submit"]'));
const composerEl = /** @type {HTMLElement} */ (document.getElementById("composer"));
const composerDest = /** @type {HTMLElement} */ (document.getElementById("composer-dest"));
const composerWarnings = /** @type {HTMLUListElement} */ (document.getElementById("composer-warnings"));
const composerTextEl = /** @type {HTMLTextAreaElement} */ (document.getElementById("composer-text"));
const composerNote = /** @type {HTMLElement} */ (document.getElementById("composer-note"));
const composerInsertBtn = /** @type {HTMLButtonElement} */ (document.getElementById("composer-insert"));
const composerRunBtn = /** @type {HTMLButtonElement} */ (document.getElementById("composer-run"));
const composerFilename = /** @type {HTMLInputElement} */ (document.getElementById("composer-filename"));
const composerSaveBtn = /** @type {HTMLButtonElement} */ (document.getElementById("composer-save"));
const composerLiteralBtn = /** @type {HTMLButtonElement} */ (document.getElementById("composer-literal"));
const composerCancelBtn = /** @type {HTMLButtonElement} */ (document.getElementById("composer-cancel"));
const snippetSubmitBtn = /** @type {HTMLButtonElement} */ (document.querySelector('#snippet-form button[type="submit"]'));

const hashToken = tokenFromHash(location.hash);
/** Código de uso único do QR (#p=, vale 3 min): trocado pelo token em /api/pair ao abrir. */
const hashPairCode = hashToken ? null : pairCodeFromHash(location.hash);
let token = hashToken ?? store.get(STORE.token);
if (token) store.set(STORE.token, token);
// Remove #t= / #p= da barra de endereço na hora, evitando vazamento em prints/histórico.
if (hashToken || hashPairCode) {
  const params = new URLSearchParams(location.hash.slice(1));
  params.delete("t");
  params.delete("p");
  const cleanHash = params.toString() ? `#${params.toString()}` : "";
  try { history.replaceState(null, "", location.pathname + location.search + cleanHash); } catch {}
}

// O app nativo troca só o #t= ao escanear um QR com token novo: isso não recarrega a
// página, então adotamos o token aqui e recarregamos para todas as abas usarem o novo.
window.addEventListener("hashchange", () => {
  const fresh = hashTokenChange(location.hash, token);
  // Mesmo token: é o ⌘R de um app instalado antes da correção, que só troca a âncora e fica esperando a página recarregar.
  if (!fresh && !(isNativeApp && tokenFromHash(location.hash))) return;
  if (fresh) store.set(STORE.token, fresh);
  try { history.replaceState(null, "", location.pathname + location.search); } catch {}
  location.reload();
});

let ctrlArmed = false;
let currentTheme = resolveTheme(store.get(STORE.theme));
let currentFontSize = clampFontSize(store.get(STORE.fontSize));
let snippets = parseSnippets(store.get(STORE.snippets));
if (store.get(STORE.snippetsResume) !== "1") {
  // Quem já tinha a lista salva ganha os "continuar" uma única vez, sem perder nada.
  if (store.get(STORE.snippets)) {
    snippets = mergeMissingSnippets(snippets, RESUME_SNIPPETS);
    store.set(STORE.snippets, JSON.stringify(snippets));
  }
  store.set(STORE.snippetsResume, "1");
}

/** Renderiza os chips de comandos rápidos usando apenas DOM seguro (textContent). */
function renderSnippets() {
  snippetsListEl.replaceChildren();
  snippets.forEach((s, index) => {
    const chip = document.createElement("span");
    chip.className = "snippet-chip";

    const runBtn = document.createElement("button");
    runBtn.type = "button";
    runBtn.textContent = s.label;
    runBtn.title = s.cmd.trim();
    runBtn.addEventListener("pointerdown", (ev) => {
      ev.preventDefault();
      if (!activeTab) return;
      send(activeTab, { t: "i", d: s.cmd });
      snippetsPanel.hidden = true;
      snippetsBtn.classList.remove("on");
      relayout();
      activeTab.term.focus();
    });

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "snippet-del";
    delBtn.textContent = "×";
    delBtn.setAttribute("aria-label", `Remover ${s.label}`);
    onPress(delBtn, () => {
      snippets = removeSnippet(snippets, index);
      store.set(STORE.snippets, JSON.stringify(snippets));
      renderSnippets();
    });

    chip.append(runBtn, delBtn);
    snippetsListEl.append(chip);
  });
}

/** Aplica tema atual na interface e em todas as abas abertas. @param {import("./themes.js").TermTheme} theme @param {boolean} [announce] */
function applyTheme(theme, announce = false) {
  currentTheme = theme;
  store.set(STORE.theme, theme.id);
  const root = document.documentElement.style;
  root.setProperty("--term-bg", theme.xterm.background);
  root.setProperty("--chrome-bg", theme.chromeBg);
  root.setProperty("--chrome-border", theme.chromeBorder);
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) metaTheme.setAttribute("content", theme.xterm.background);
  document.body.classList.toggle("neon-glow", theme.glow === true);
  themeBtn.title = `Tema: ${theme.label}`;
  for (const t of tabs) {
    t.term.options.theme = theme.xterm;
  }
  if (announce) {
    setStatus(`tema: ${theme.label}`, true);
    setTimeout(syncStatus, 1400);
  }
}

/** Aplica tamanho de fonte em todas as abas abertas e recalcula colunas/linhas. @param {number} nextSize @param {boolean} [announce] */
function applyFontSize(nextSize, announce = false) {
  currentFontSize = clampFontSize(nextSize);
  store.set(STORE.fontSize, String(currentFontSize));
  for (const t of tabs) {
    t.term.options.fontSize = currentFontSize;
  }
  fitActiveTab();
  if (announce) {
    setStatus(`fonte: ${currentFontSize}px`, true);
    setTimeout(syncStatus, 1200);
  }
}

/**
 * `wait` = a aba ainda não conectou; `load` = perguntando ao computador; `ask` = cartão na tela.
 * @typedef {{ phase: "wait" | "load" | "ask", items: import("./start.js").StartItem[], selected: number, el: HTMLElement | null,
 *   again?: boolean, folder?: string, input?: HTMLInputElement | null, making?: boolean, watch?: { dispose(): void } }} StartState
 *   `again` = aba que já existia: só pergunta com o shell parado; `input` = pedindo o nome do projeto.
 */
/**
 * @typedef {object} Tab
 * @property {string | null} sessionId
 * @property {number | null} outSeq última posição de saída recebida (pede "continue daqui" ao reconectar)
 * @property {string} name
 * @property {boolean} unread
 * @property {boolean} exited
 * @property {boolean} closing
 * @property {string} statusText
 * @property {HTMLDivElement} pane
 * @property {any} term
 * @property {any} fit
 * @property {any} search
 * @property {WebSocket | null} ws
 * @property {number} attempt
 * @property {number} offlineSince quando deixou de falar com o Mac (0 = conectado)
 * @property {number | undefined} retryTimer
 * @property {ReturnType<typeof createInputFilter>} inputFilter
 * @property {ReturnType<typeof createIdleNotifier>} idleNotifier
 * @property {number | undefined} holdTimer
 * @property {boolean} [historyNext] o próximo "o" é histórico reenviado (`h`)
 * @property {number} [replaying] pedaços de histórico que o xterm ainda está lendo
 * @property {boolean} [pushNext] o próximo aviso desta aba também sai por push (`np`)
 * @property {unknown} [pushIcons] ícones "TP Avisos" ligados que vieram nesse `np`
 * @property {boolean} [claudeHooks] já recebeu aviso de verdade do Claude (desliga o "palpite" de fim de tarefa)
 * @property {ReturnType<typeof createBlockTracker<any>>} blocks blocos de comando da aba (item 7)
 * @property {string | null} blocksKey chave dos marcadores desta sessão (vem no { t: "s" })
 * @property {boolean} blocksSeen já chegou algum marcador válido (os blocos estão ligados no shell da sessão)
 * @property {string | null} startCwd pasta pedida para a aba nova (workspace); some no 1º { t: "s" }
 * @property {string | null} pendingName nome do workspace a dar à aba quando o Mac disser o id dela
 * @property {StartState | null} start cartão "Como você quer trabalhar?" (só aba nova; null = resolvido)
 * @property {boolean} [askOnShow] perguntar assim que a aba for mostrada (app aberto agora, ou página carregada escondida)
 * @property {boolean} [agentFresh] há uma IA aberta sem nenhum pedido: a tela de abertura não é tarefa terminada
 * @property {boolean} [askOnOpen] perguntar assim que a aba conectar (app aberto agora)
 * @property {number} idleWarmUntil até quando a saída não conta para o palpite de "tarefa concluída"
 */

/** @type {Tab[]} */
const tabs = [];
let systemSwitchFrozen = false;
let systemTransfers = 0;
let systemMutations = 0;
const composingFields = new Set();
document.addEventListener('compositionstart', event => composingFields.add(event.target), true);
document.addEventListener('compositionend', event => composingFields.delete(event.target), true);

function hasUnsavedPageState() {
  return pageHasUnsaved({
    fileDirty: filesDirty(),
    composerText: composerState ? composerTextEl.value : '',
    commitText: gitMessageEl.value,
    transfers: systemTransfers,
    busy: systemMutations > 0,
    draft: (!renameForm.hidden && renameInput.value !== renamingTab?.name) ||
      Boolean(snippetLabelInput.value || snippetCmdInput.value) ||
      tabs.some(tab => Boolean(tab.start?.input?.value)) || // nome de "Novo projeto" pela metade
      (!paletteEl.hidden && paletteMode?.kind === 'save' && Boolean(paletteInput.value)) ||
      (!downloadModal.hidden && Boolean(downloadPathInput.value)),
    composing: composingFields.size > 0,
    inputAtRisk: tabs.some(tab => tab.inputFilter.hasPending() || (tab.ws?.bufferedAmount ?? 0) > 0),
  });
}


/** @type {Tab | null} */
let activeTab = null;
/** Pares de abas divididas (item 8b): cada par fica junto, cada aba sempre do mesmo lado. @type {import("./pairs.js").Pair<Tab>[]} */
let pairs = [];
/** @type {Tab | null} */
let renamingTab = null;
/** @type {Tab | null} */
let lastTapTab = null;
let lastTapAt = 0;

/**
 * Modo diagnóstico: abra com #debug=1 na URL. Mostra na tela os eventos de teclado
 * que o iOS dispara e o que foi enviado ao Mac (para caçar bugs de teclas mortas).
 */
const debug = new URLSearchParams(location.hash.slice(1)).get("debug") === "1";
/** @type {(label: string, value?: unknown) => void} */
let debugLog = () => {};
if (debug) {
  const panel = document.createElement("pre");
  panel.id = "debug";
  document.body.append(panel);
  /** @type {string[]} */ const lines = [];
  debugLog = (label, value) => {
    lines.push(`${label} ${JSON.stringify(value) ?? ""}`);
    if (lines.length > 18) lines.shift();
    panel.textContent = lines.join("\n");
  };
}

/** @param {string} text @param {boolean} [visible] */
function setStatus(text, visible = true) {
  statusEl.textContent = text;
  statusEl.hidden = !visible;
}

// === Versão nova no servidor (roteiro 2.6) ===
const PAGE_VERSION = "__VERSION__";
const updateBar = /** @type {HTMLElement} */ (document.getElementById("update-bar"));
const updateText = /** @type {HTMLElement} */ (document.getElementById("update-text"));
/** Versão oferecida agora, e a que a pessoa dispensou no ×. @type {string | null} */
let offeredVersion = null;
/** @type {string | null} */
let dismissedVersion = null;
/** Do que a pessoa já foi avisada: cada motivo avisa uma vez só. @type {Set<"draft" | "tabs">} */
const reloadWarned = new Set();
const updateReload = /** @type {HTMLButtonElement} */ (document.getElementById("update-reload"));
const UNSAVED_WARNING = "Há algo não enviado ou não salvo nesta tela. Toque de novo para recarregar assim mesmo.";
/** Espera em andamento; trocada ou nula = a anterior foi cancelada. @type {{ typed: boolean } | null} */
let reloadWait = null;

/** @param {unknown} msg mensagem { t: "pv" } do servidor */
function offerReload(msg) {
  const version = newPageVersion(msg, PAGE_VERSION, dismissedVersion);
  // Outra aba reconectando: a linha já está certa, a não ser que esperasse por ela.
  if (version !== null && version === offeredVersion && !(reloadWarned.has("tabs") && tabsAway().length === 0)) return;
  offeredVersion = version;
  showUpdateBar(version !== null);
}

/** Abas que ainda não voltaram ao servidor. */
function tabsAway() {
  return tabs.filter((tab) => !tab.exited && !tab.closing && tab.ws?.readyState !== WebSocket.OPEN);
}

/** @param {boolean} visible */
function showUpdateBar(visible) {
  reloadWarned.clear();
  if (!visible) stopReloadWait(); // dispensou no × ou a versão voltou: nada recarrega depois
  updateText.textContent = visible ? "Há uma versão nova do TermPad." : "";
  if (updateBar.hidden === !visible) return;
  updateBar.hidden = !visible;
  relayout();
}

/** O servidor pode estar no meio de um reinício: recarregar antes de ele responder deixaria a tela quebrada. */
async function reloadWhenReady() {
  const wait = reloadWait = { typed: false };
  updateReload.disabled = true;
  updateReload.textContent = "Carregando…";
  const onInput = () => { wait.typed = true; };
  document.addEventListener("input", onInput, true);
  let ok = false;
  try {
    for (let i = 0; i < 30 && !ok; i++) {
      if (i > 0) await new Promise((r) => setTimeout(r, 500));
      if (reloadWait !== wait) return;
      ok = await fetch("/", { cache: "no-store", signal: AbortSignal.timeout(2000) }).then((r) => r.ok, () => false);
      if (reloadWait !== wait) return;
    }
  } finally {
    document.removeEventListener("input", onInput, true);
  }
  // O que foi escrito durante a espera ainda não teve aviso.
  if (ok && !(hasUnsavedPageState() && (wait.typed || !reloadWarned.has("draft")))) { location.reload(); return; }
  stopReloadWait();
  if (ok) reloadWarned.add("draft");
  updateText.textContent = ok ? UNSAVED_WARNING : "O TermPad ainda não respondeu. Espere um pouco e toque de novo.";
}

/** Cancela a espera (se houver) e devolve o botão. */
function stopReloadWait() {
  reloadWait = null;
  updateReload.disabled = false;
  updateReload.textContent = "Recarregar";
}

updateReload.addEventListener("click", () => {
  // Servidor reiniciado: a aba que ainda não voltou não existe lá, e a página recarregada não a acharia.
  const away = tabsAway();
  if (away.length > 0 && !reloadWarned.has("tabs")) {
    for (const tab of away) connectTab(tab);
    reloadWarned.add("tabs");
    updateText.textContent = "Ainda reconectando uma aba. Espere alguns segundos: tocar já recarrega sem ela.";
    return;
  }
  if (hasUnsavedPageState() && !reloadWarned.has("draft")) {
    reloadWarned.add("draft");
    updateText.textContent = UNSAVED_WARNING;
    return;
  }
  void reloadWhenReady();
});
document.getElementById("update-close")?.addEventListener("click", () => {
  dismissedVersion = offeredVersion;
  offeredVersion = null;
  showUpdateBar(false);
  activeTab?.term.focus();
});

/** Atualiza a barra de status com base na aba ativa. */
function syncStatus() {
  if (!activeTab || !activeTab.statusText) setStatus("", false);
  else setStatus(activeTab.statusText, true);
}

/** Atualiza a luz de conexão com o Mac (aba ativa + internet do iPad). Só usa textContent. */
function syncConnIndicator() {
  const c = describeConnection({
    readyState: activeTab?.ws ? activeTab.ws.readyState : null,
    browserOnline: navigator.onLine !== false,
  });
  connEl.className = c.state;
  connEl.title = c.title;
  connEl.setAttribute("aria-label", `Conexão com o Mac: ${c.text}`);
  connTextEl.textContent = c.text;
  syncAwake(); // conexão caiu ou voltou
}

/** @param {Tab} tab @param {string} text */
function setTabStatus(tab, text) {
  tab.statusText = text;
  if (tab === activeTab) syncStatus();
  syncConnIndicator();
}

/** @param {boolean} on */
function setCtrl(on) {
  ctrlArmed = on;
  ctrlBtn.classList.toggle("on", on);
}

/** @param {Tab} tab @param {object} msg */
function send(tab, msg) {
  if (tab.ws?.readyState === WebSocket.OPEN) tab.ws.send(JSON.stringify(msg));
}

/** Envia teclas ao Mac, aplicando o Ctrl da barra se estiver armado. @param {Tab} tab @param {string} data */
function sendInput(tab, data) {
  if (!data || systemSwitchFrozen) return;
  if (tab.start && startInput(tab, data)) return;
  if (tab.ws?.readyState !== WebSocket.OPEN) {
    const recovery = offlineInputDecision(data, composerState !== null, composerState?.tab === tab);
    if (recovery.kind === 'discard') return;
    if (recovery.kind === 'blocked') {
      const note = "Sem conexão: já há uma colagem de outra aba aberta. O rascunho foi mantido.";
      composerNote.textContent = note;
      setStatus(note, true);
      return;
    }
    if (recovery.kind === 'append') composerTextEl.value += recovery.text;
    else openComposer(tab, recovery.text);
    composerNote.textContent = "Sem conexão: texto guardado aqui, sem envio automático. Copie ou envie depois de reconectar.";
    return;
  }
  // Respondeu direto no terminal: o aviso perde o sentido. Mouse, foco e respostas automáticas
  // do terminal às consultas do app não são resposta sua.
  if (noticeTab === tab && isUserKeystroke(data)) hideNotice();
  if (ctrlArmed) {
    data = applyCtrl(data);
    setCtrl(false);
  }
  send(tab, { t: "i", d: data });
}

/** @param {string} path @param {RequestInit} [init] */
async function apiFetch(path, init = {}) {
  const headers = new Headers(init.headers);
  if (token) headers.set("Authorization", `Bearer ${token}`);
  const mutation = !['GET', 'HEAD'].includes((init.method ?? 'GET').toUpperCase());
  if (mutation) systemMutations++;
  try { return await fetch(path, { ...init, headers }); }
  finally { if (mutation) systemMutations--; }
}

/** Mostra a tela de token (no lugar de prompt(), que trava a página). @param {boolean} rejected */
function askToken(rejected, message = "Token recusado.") {
  for (const t of tabs) clearTimeout(t.retryTimer);
  setStatus("", false);
  loginError.textContent = message;
  loginError.hidden = !rejected;
  loginForm.hidden = false;
  tokenInput.focus();
}

/**
 * Pergunta ao Mac se o token vale. O WebSocket não informa o motivo da recusa,
 * então sem isso não daria para separar "token errado" de "Mac desligado".
 * @param {string} t
 * @returns {Promise<"ok" | "denied" | "offline">}
 */
async function checkToken(t) {
  try {
    const res = await fetch("/auth", { method: "POST", headers: { Authorization: `Bearer ${t}` } });
    return res.status === 204 ? "ok" : res.status === 401 ? "denied" : "offline";
  } catch {
    return "offline";
  }
}

// ---- Avisos das IAs (hooks → servidor → esta aba) ----
const noticeEl = /** @type {HTMLElement} */ (document.getElementById("notice"));
const noticeTextEl = /** @type {HTMLButtonElement} */ (document.getElementById("notice-text"));
const noticeCloseBtn = /** @type {HTMLButtonElement} */ (document.getElementById("notice-close"));
/** @type {Tab | null} */
let noticeTab = null;
/** Qual IA mandou o aviso na tela (decide as teclas dos botões de aprovação). @type {"claude" | "codex" | "agy" | "gemini"} */
let noticeAgent = "claude";
/** @type {number | undefined} */
let noticeTimer;

function hideNotice() {
  clearTimeout(noticeTimer);
  noticeEl.hidden = true;
  noticeEl.className = "";
  noticeTab = null;
}

/**
 * Mostra o aviso da IA no topo e, se o app não estiver olhando para essa
 * aba, notificação local. `quiet`: o ntfy ou o TP Avisos deste iPad já mostra este aviso, então sem notificação local.
 * @param {Tab} tab @param {boolean} quiet @param {string} kind @param {unknown} [agent]
 */
function showClaudeNotice(tab, quiet, kind, agent) {
  const who = knownAgent(agent); // lista fechada: qualquer outra coisa = Claude
  const n = claudeNotice(kind, tab.name, who);
  if (!n) return;
  tab.claudeHooks = true;
  clearTimeout(noticeTimer);
  noticeTab = tab;
  noticeAgent = who;
  const { labels } = approvalButtons(who);
  for (const btn of noticeEl.querySelectorAll("[data-answer]")) {
    const a = /** @type {HTMLElement} */ (btn).dataset.answer;
    if (a === "yes" || a === "esc") {
      btn.textContent = labels[a];
      /** @type {HTMLElement} */ (btn).hidden = !labels[a]; // Gemini: sem "Sim"
    }
  }
  noticeEl.className = kind === "permission" ? "permission" : "";
  noticeTextEl.textContent = n.text;
  noticeEl.hidden = false;
  if (n.autoHideMs > 0) noticeTimer = window.setTimeout(hideNotice, n.autoHideMs);
  if (!quiet && (tab !== activeTab || document.hidden)) {
    try {
      g.webkit?.messageHandlers?.termpadNotify?.postMessage(localNotice(HOST_SYSTEM, kind, tab.name, who));
    } catch {}
  }
  if (tab !== activeTab && !tab.unread) {
    tab.unread = true;
    renderTabs();
  }
}

onPress(noticeTextEl, () => {
  const tab = noticeTab;
  if (tab && tabs.includes(tab)) activateTab(tab);
  if (!noticeEl.classList.contains("permission")) hideNotice();
});
onPress(noticeCloseBtn, hideNotice);
for (const btn of noticeEl.querySelectorAll("[data-answer]")) {
  onPress(btn, () => {
    const tab = noticeTab;
    const { keys } = approvalButtons(noticeAgent); // teclas da IA que pediu (Claude 1/2, Codex y/a)
    const answer = /** @type {keyof typeof keys} */ (/** @type {HTMLElement} */ (btn).dataset.answer);
    hideNotice();
    if (!tab || !tabs.includes(tab) || tab.closing || !(answer in keys) || !keys[answer]) return;
    activateTab(tab); // a resposta vai para a aba que pediu, e você vê o resultado
    send(tab, { t: "i", d: keys[answer] });
  });
}

// ---- Aprovar ou negar pelo iPad (item 2): o hook do Claude/Codex espera a decisão ----
const approvalEl = /** @type {HTMLElement} */ (document.getElementById("approval"));
const approvalTitleEl = /** @type {HTMLElement} */ (document.getElementById("approval-title"));
const approvalTimerEl = /** @type {HTMLElement} */ (document.getElementById("approval-timer"));
const approvalToolEl = /** @type {HTMLElement} */ (document.getElementById("approval-tool"));
const approvalDetailEl = /** @type {HTMLElement} */ (document.getElementById("approval-detail"));
const approvalNotesEl = /** @type {HTMLElement} */ (document.getElementById("approval-notes"));
const approvalDiffEl = /** @type {HTMLElement} */ (document.getElementById("approval-diff"));
const approvalMoreEl = /** @type {HTMLElement} */ (document.getElementById("approval-more"));
const approvalAllowBtn = /** @type {HTMLButtonElement} */ (document.getElementById("approval-allow"));
const approvalDenyBtn = /** @type {HTMLButtonElement} */ (document.getElementById("approval-deny"));
const approvalOpenBtn = /** @type {HTMLButtonElement} */ (document.getElementById("approval-open"));
/**
 * Pedidos esperando decisão, do mais antigo para o mais novo. `sent`: já respondeu, esperando
 * o Mac confirmar (evita toque duplo).
 * @type {{ tab: Tab, card: NonNullable<ReturnType<typeof approvalCard>>, deadline: number, sent: boolean }[]}
 */
let approvals = [];
/** @type {number | undefined} */
let approvalTicker;
/** Pedido cujo diff está desenhado (redesenhar perderia a rolagem). */
let approvalDiffId = "";
/** Primeiro toque em Permitir (0 = não armado) e de qual pedido. */
let approvalArmedAt = 0;
let approvalArmedId = "";
/** @type {number | undefined} */
let approvalArmTimer;

/** Linhas e avisos do mini-diff (item 13). Só textContent. @param {typeof approvals[number]["card"]} card */
function renderApprovalDiff(card) {
  if (approvalDiffId === card.id) return;
  approvalDiffId = card.id;
  const frag = document.createDocumentFragment();
  for (const l of card.diff?.lines ?? []) {
    const row = document.createElement("div");
    row.className = `ap-line ap-${l.kind}`;
    const no = document.createElement("span");
    no.className = "ap-no";
    no.textContent = l.no;
    const sign = document.createElement("span");
    sign.className = "ap-sign";
    sign.textContent = l.kind === "add" ? "+" : l.kind === "del" ? "−" : l.kind === "hunk" ? "⋯" : "";
    const text = document.createElement("span");
    text.className = "ap-text";
    text.textContent = l.text;
    row.append(no, sign, text);
    frag.append(row);
  }
  approvalDiffEl.replaceChildren(frag);
  approvalDiffEl.hidden = !card.diff || card.diff.lines.length === 0;
  approvalDiffEl.scrollTop = 0;
  const notes = document.createDocumentFragment();
  for (const n of card.diff?.notes ?? []) {
    const p = document.createElement("div");
    p.textContent = n;
    notes.append(p);
  }
  approvalNotesEl.replaceChildren(notes);
  approvalNotesEl.classList.toggle("warn", Boolean(card.diff?.confirm));
  approvalNotesEl.hidden = !card.diff || card.diff.notes.length === 0;
}

function disarmApproval() {
  clearTimeout(approvalArmTimer);
  approvalArmedAt = 0;
  approvalArmedId = "";
}

function renderApproval() {
  approvals = approvals.filter((a) => tabs.includes(a.tab) && !a.tab.closing);
  const cur = approvals[0];
  if (!cur) {
    approvalEl.hidden = true;
    syncApprovalSpace();
    clearInterval(approvalTicker);
    approvalTicker = undefined;
    disarmApproval();
    approvalDiffId = "";
    approvalDiffEl.replaceChildren(); // o conteúdo do arquivo não fica na página depois de respondido
    approvalNotesEl.replaceChildren();
    return;
  }
  if (approvalArmedId !== cur.card.id) disarmApproval();
  approvalTitleEl.textContent = cur.card.title;
  approvalToolEl.textContent = cur.card.diff?.summary ? `${cur.card.tool} · ${cur.card.diff.summary}` : cur.card.tool;
  approvalDetailEl.textContent = cur.card.detail;
  renderApprovalDiff(cur.card);
  approvalMoreEl.hidden = approvals.length < 2;
  approvalMoreEl.textContent = approvals.length > 1 ? `+${approvals.length - 1} pedido(s) na fila` : "";
  approvalAllowBtn.hidden = !cur.card.allow; // Gemini: só Negar e Abrir aba
  approvalAllowBtn.textContent = approvalArmedAt ? "Toque de novo para permitir" : "Permitir uma vez";
  approvalAllowBtn.classList.toggle("armed", approvalArmedAt > 0);
  approvalAllowBtn.disabled = cur.sent;
  approvalDenyBtn.disabled = cur.sent;
  tickApproval();
  approvalEl.hidden = false;
  syncApprovalSpace();
  if (approvalTicker === undefined) approvalTicker = window.setInterval(tickApproval, 1000);
}

/**
 * Item 11: o cartão fica por cima de tudo (z-index 40). Com ele na tela, os painéis de tela cheia
 * (agentes, arquivos, git, portas, blocos, colagem, paleta) descem o conteúdo para baixo dele
 * (`body.approval-open` + `--approval-bottom`), senão o cartão esconde o topo do painel.
 */
function syncApprovalSpace() {
  const open = !approvalEl.hidden;
  document.body.classList.toggle("approval-open", open);
  if (open) {
    const bottom = Math.ceil(approvalEl.getBoundingClientRect().bottom);
    document.documentElement.style.setProperty("--approval-bottom", `${bottom}px`);
  } else {
    document.documentElement.style.removeProperty("--approval-bottom");
  }
}
// O cartão muda de altura (fila, texto longo, girar o iPad): acompanha.
if (typeof ResizeObserver === "function") new ResizeObserver(() => syncApprovalSpace()).observe(approvalEl);
window.addEventListener("resize", () => syncApprovalSpace());

function tickApproval() {
  const cur = approvals[0];
  if (!cur) return;
  const left = cur.deadline - Date.now();
  approvalTimerEl.textContent = formatCountdown(left);
  // Prazo do Mac é o que vale; aqui só não deixa tocar depois do fim.
  if (left <= 0) {
    approvalAllowBtn.disabled = true;
    approvalDenyBtn.disabled = true;
  }
}

/** Pedido `{ t: "a" }` chegou (na hora ou ao reconectar). @param {Tab} tab @param {unknown} msg */
function showApproval(tab, msg) {
  const card = approvalCard(msg, tab.name);
  if (!card) return;
  tab.claudeHooks = true;
  const existing = approvals.find((a) => a.card.id === card.id);
  if (existing) {
    existing.deadline = Date.now() + card.ms;
    existing.sent = false;
  } else {
    approvals.push({ tab, card, deadline: Date.now() + card.ms, sent: false });
  }
  if (noticeTab === tab && noticeEl.classList.contains("permission")) hideNotice();
  renderApproval();
  if (!pushShows(tab) && (tab !== activeTab || document.hidden)) {
    // Notificação local só com o texto fixo: o comando fica dentro do app.
    try {
      g.webkit?.messageHandlers?.termpadNotify?.postMessage(localNotice(HOST_SYSTEM, "permission", tab.name, card.agent));
    } catch {}
  }
  if (tab !== activeTab && !tab.unread) {
    tab.unread = true;
    renderTabs();
  }
}

/** O pedido terminou `{ t: "ad" }` (decidido aqui, em outro aparelho, expirou...). @param {Tab} tab @param {unknown} id @param {unknown} r */
function finishApproval(tab, id, r) {
  const item = approvals.find((a) => a.card.id === id);
  approvals = approvals.filter((a) => a.card.id !== id);
  renderApproval();
  const out = approvalOutcome(r);
  if (!out) return;
  if (out.keys) showClaudeNotice(tab, false, "permission", item?.card.agent);
  else if (item || r === "invalid") flashStatus(out.text, 3000);
}

/** @param {"allow" | "deny"} decision */
function answerApproval(decision) {
  const cur = approvals[0];
  if (!cur || cur.sent || cur.deadline <= Date.now()) return;
  if (decision === "allow" && !cur.card.allow) return;
  if (cur.tab.ws?.readyState !== WebSocket.OPEN) {
    flashStatus("Sem conexão com o Mac: nada foi enviado", 3000);
    return;
  }
  if (decision === "allow") {
    // Mudança que não aparece inteira (cortada, protegida, sem diff): dois toques.
    const step = allowStep(Boolean(cur.card.diff?.confirm), approvalArmedId === cur.card.id ? approvalArmedAt : 0, Date.now());
    if (step === "wait") return;
    if (step === "arm") {
      disarmApproval();
      approvalArmedAt = Date.now();
      approvalArmedId = cur.card.id;
      approvalArmTimer = window.setTimeout(() => {
        disarmApproval();
        renderApproval();
      }, APPROVAL_ARM_MS);
      renderApproval();
      return;
    }
  }
  disarmApproval();
  cur.sent = true;
  send(cur.tab, { t: "d", id: cur.card.id, decision });
  renderApproval();
}

onPress(approvalAllowBtn, () => answerApproval("allow"));
onPress(approvalDenyBtn, () => answerApproval("deny"));
onPress(approvalOpenBtn, () => {
  const cur = approvals[0];
  if (cur && tabs.includes(cur.tab)) activateTab(cur.tab);
});

/** Envia notificação local nativa (iPadOS) quando uma aba termina uma tarefa longa. @param {Tab} tab */
function notifyTaskFinished(tab) {
  if (tab === activeTab && !document.hidden) return;
  const title = `${noticeTitle(HOST_SYSTEM, "termpad")} · ${tab.name}`;
  const body = "Tarefa concluída — aguardando você.";
  try {
    g.webkit?.messageHandlers?.termpadNotify?.postMessage({ title, body });
  } catch {}
}

/**
 * Conexão nova, Mac antigo ou buraco na saída: o histórico vem inteiro, então a tela é apagada
 * (evita duplicar) e a posição recomeça com o que chegar.
 * @param {Tab} tab
 */
function resetScreen(tab) {
  tab.term.reset();
  tab.outSeq = null;
}

/** Blocos de comando da aba voltam a zero (a tela foi apagada). @param {Tab} tab */
function resetBlocks(tab) {
  for (const ref of tab.blocks.reset()) ref.dispose?.();
}

/** @param {Tab} tab */
function connectTab(tab) {
  clearTimeout(tab.retryTimer);
  if (tab.closing) return;
  if (!token) return askToken(false);
  if (tab.ws && tab.ws.readyState <= WebSocket.OPEN) return;

  if (tab === activeTab) {
    try { tab.fit.fit(); } catch {}
  }
  const cols = tab.term.cols || 80;
  const rows = tab.term.rows || 24;
  tab.exited = false;
  setTabStatus(tab, "conectando…");

  // Pede só o que falta desde a última saída recebida. A posição só vale para a sessão dela.
  const requestedId = tab.sessionId;
  const from = requestedId ? tab.outSeq : null;
  const sock = new WebSocket(withStartCwd(wsUrl(location, { token, session: requestedId, cols, rows, from }), tab.startCwd));
  tab.ws = sock;
  syncConnIndicator();
  let opened = false;
  tab.historyNext = false; // a conexão anterior pode ter caído entre o `h` e o histórico

  sock.onopen = () => {
    void updateAllUI.checkResult();
    if (tab.ws !== sock) return;
    opened = true;
    tab.attempt = 0;
    tab.offlineSince = 0;
    setTabStatus(tab, "");
    // A tela só é apagada (ou não) quando o Mac disser, no { t: "s" }, se dá para continuar.
    // Conectou em segundo plano (ex.: reconexão)? O Mac precisa saber para mandar o push.
    if (document.visibilityState !== "visible") send(tab, { t: "v", visible: false });
    if (isNativeApp) {
      if (!pushConfigReady) void refreshPush();
      scheduleNativeNotice();
    }
  };

  sock.onmessage = (ev) => {
    if (tab.ws !== sock) return;
    const msg = JSON.parse(ev.data);
    if (msg.t === "o") {
      tab.outSeq = outputSeq(msg);
      if (tab.historyNext) {
        tab.historyNext = false;
        tab.replaying = (tab.replaying ?? 0) + 1;
        tab.term.write(symbolsAsText(msg.d), () => { tab.replaying = (tab.replaying ?? 1) - 1; });
      } else tab.term.write(symbolsAsText(msg.d));
      if (feedsIdleGuess({ now: Date.now(), warmUntil: tab.idleWarmUntil, isActive: tab === activeTab, hidden: document.hidden })) {
        tab.idleNotifier.onOutput(msg.d);
      }
      if (tab !== activeTab && !tab.unread) {
        tab.unread = true;
        renderTabs();
      }
    } else if (msg.t === "f") {
      tab.agentFresh = msg.on === true;
    } else if (msg.t === "q") {
      askAgain(tab); // saiu de uma IA
    } else if (msg.t === "pv") {
      offerReload(msg);
    } else if (msg.t === "h") {
      tab.historyNext = true;
    } else if (msg.t === "s") {
      const start = resumeStart(msg, requestedId);
      if (start.reset) resetScreen(tab);
      tab.sessionId = msg.id;
      if (typeof msg.name === "string" && msg.name) tab.name = msg.name;
      const lost = lostSessionNotice(msg);
      if (lost) tab.term.write(lost);
      if (start.notice) tab.term.write(start.notice);
      // Blocos: chave desta sessão; tela apagada = blocos do zero (o histórico que vem os recria).
      tab.blocksKey = blocksKey(msg.bk);
      if (start.reset) resetBlocks(tab);
      tab.agentFresh = false; // se ainda valer, o servidor diz logo em seguida
      // Histórico reenviado e prompt inicial não são "tarefa concluída" (várias abas reconectando juntas).
      tab.idleWarmUntil = Date.now() + IDLE_WARMUP_MS;
      tab.idleNotifier.reset();
      // Workspace: a pasta só vale no nascimento; se o Mac recusou, avisa (a aba está na padrão).
      if (tab.startCwd !== null) {
        const refused = refusedCwdNotice(msg, tab.startCwd);
        if (refused) tab.term.write(refused);
        tab.startCwd = null;
      }
      if (tab.start?.phase === "wait") void loadStart(tab);
      if (tab.askOnOpen) {
        tab.askOnOpen = false;
        if (lost && !tab.start && tab === activeTab && !document.hidden) {
          // O servidor reiniciou e esta aba ganhou um shell novo: pergunta como numa aba nova, sem esperar o prompt.
          tab.start = { phase: "wait", items: [], selected: 0, el: null };
          void loadStart(tab);
        } else askOnce(tab);
      }
      if (tab.pendingName) {
        const wanted = tab.pendingName;
        tab.pendingName = null;
        tab.name = wanted;
        void renameSession(tab, wanted);
      }
      // (Re)conectou: os pedidos ainda abertos no Mac chegam logo em seguida; os velhos saem.
      if (approvals.some((a) => a.tab === tab)) {
        approvals = approvals.filter((a) => a.tab !== tab);
        renderApproval();
      }
      if (tab === activeTab) store.set(STORE.activeSession, msg.id);
      // Aba nova de um par só ganha id agora: guarda o par de novo para ele voltar ao reabrir.
      if (pairOf(pairs, tab)) savePairs();
      renderTabs();
    } else if (msg.t === "ag") {
      updateAgents(msg.s);
      void checkAway(); // conexão de volta: tenta o resumo que a rede ainda não deixou buscar
      usage.refresh();
    } else if (msg.t === "n") {
      const quiet = pushShows(tab);
      tab.pushNext = false;
      showClaudeNotice(tab, quiet, msg.kind, msg.agent);
    } else if (msg.t === "np") {
      tab.pushNext = true; // o próximo aviso desta aba também sai por push
      tab.pushIcons = msg.i;
    } else if (msg.t === "a") {
      showApproval(tab, msg);
      tab.pushNext = false;
    } else if (msg.t === "ad") {
      finishApproval(tab, msg.id, msg.r);
    } else if (msg.t === "x") {
      tab.exited = true;
      endStart(tab);
      tab.sessionId = null;
      tab.outSeq = null;
      if (tab === activeTab) store.del(STORE.activeSession);
      tab.term.write(`\r\n\x1b[90m[shell encerrado (${msg.code}). Toque para abrir outro.]\x1b[0m\r\n`);
      setTabStatus(tab, "");
    }
  };

  sock.onclose = async () => {
    if (tab.ws !== sock) return;
    tab.ws = null;
    if (tab.closing || tab.exited) return;
    // Nem chegou a abrir: só pede outro token se o Mac disser que este não vale.
    // Mac desligado/reiniciando NÃO apaga o token; seguimos tentando.
    if (!opened && token && (await checkToken(token)) === "denied") {
      store.del(STORE.token);
      token = null;
      return askToken(true);
    }
    const wait = backoff(tab.attempt++);
    if (!tab.offlineSince) tab.offlineSince = Date.now();
    setTabStatus(tab, reconnectMessage({ waitMs: wait, offlineForMs: Date.now() - tab.offlineSince }));
    tab.retryTimer = window.setTimeout(() => connectTab(tab), wait);
  };
}

/** @param {Tab} tab */
function bindDebugEvents(tab) {
  if (!debug) return;
  const ta = tab.term.textarea;
  ta?.addEventListener("keydown", (/** @type {KeyboardEvent} */ e) =>
    debugLog("keydown", [e.key, e.code, e.keyCode, e.ctrlKey ? "ctrl" : "", e.isComposing]), true);
  for (const type of ["compositionstart", "compositionupdate", "compositionend"]) {
    ta?.addEventListener(type, (/** @type {Event} */ e) =>
      debugLog(type, /** @type {CompositionEvent} */ (e).data), true);
  }
  ta?.addEventListener("input", (/** @type {Event} */ e) => {
    const ie = /** @type {InputEvent} */ (e);
    debugLog("input", [ie.inputType, ie.data]);
  }, true);
}

/** @param {import("./keys.js").TabShortcut} shortcut */
function runTabShortcut(shortcut) {
  if (shortcut.action === "new") {
    createTab(null, null, true);
  } else if (shortcut.action === "close") {
    if (activeTab) void closeTab(activeTab);
  } else if (shortcut.action === "prev" && tabs.length > 1 && activeTab) {
    const idx = tabs.indexOf(activeTab);
    activateTab(tabs[(idx - 1 + tabs.length) % tabs.length]);
  } else if (shortcut.action === "next" && tabs.length > 1 && activeTab) {
    const idx = tabs.indexOf(activeTab);
    activateTab(tabs[(idx + 1) % tabs.length]);
  } else if (shortcut.action === "goto") {
    const target = tabs[shortcut.index];
    if (target) activateTab(target);
  } else if (shortcut.action === "find") {
    openSearch();
  } else if (shortcut.action === "split") {
    toggleSplit();
  } else if (shortcut.action === "palette") {
    openPalette();
  }
}

/** Guarda os pares no aparelho (só ids de sessão e cor; nada de conteúdo). */
function savePairs() {
  store.set(STORE.pairs, serializePairs(pairs, (t) => t.sessionId));
}

/** Abas na tela agora: a ativa e, se ela tem par, a outra do par. */
function visibleTabs() {
  const layout = layoutFor(pairs, activeTab);
  return layout ? [layout.left, layout.right] : activeTab ? [activeTab] : [];
}

/**
 * Mostra o par da aba ativa lado a lado (cada aba sempre no seu lado) ou só a ativa na tela toda.
 * Os outros pares continuam guardados e voltam como estavam.
 */
function syncSplitPanes() {
  pairs = prunePairs(pairs, tabs);
  savePairs();
  const layout = layoutFor(pairs, activeTab);
  for (const t of tabs) {
    t.pane.classList.toggle("split-left", layout?.left === t);
    t.pane.classList.toggle("split-right", layout?.right === t);
  }
  termHost.classList.toggle("split", Boolean(layout));
  splitBtn.classList.toggle("on", Boolean(layout));
}

let lastSplitToggleAt = 0;

/**
 * `Cmd+\` / botão ◫ (com trava anti-duplo disparo de 150ms). Aba com par: desfaz o par (cada uma
 * fica sozinha). Aba solta: faz par com a aba solta mais próxima; sem nenhuma, abre uma aba nova.
 */
function toggleSplit() {
  const now = performance.now();
  if (now - lastSplitToggleAt < 150) return;
  lastSplitToggleAt = now;
  if (!activeTab) return;
  const current = activeTab;
  if (pairOf(pairs, current)) {
    pairs = removeTab(pairs, current);
  } else {
    if (pairs.length >= MAX_PAIRS) {
      flashStatus(`Limite de ${MAX_PAIRS} pares. Desfaça um par antes de dividir outra aba.`);
      return;
    }
    const partner = pickPartner(tabs, pairs, current) ?? createTab(null, null, false);
    pairs = addPair(pairs, tabs, current, partner);
  }
  syncSplitPanes();
  renderTabs();
  fitActiveTab();
  current.term.focus();
}

/** Abre a barra de busca no histórico do terminal ativo. */
function openSearch() {
  searchBar.hidden = false;
  searchInput.focus();
  searchInput.select();
  relayout();
}

/** Fecha a barra de busca e devolve o foco ao terminal ativo. */
function closeSearch() {
  if (searchBar.hidden) return;
  searchBar.hidden = true;
  activeTab?.search?.clearDecorations?.();
  relayout();
  activeTab?.term.focus();
}

/** @param {"next" | "prev"} direction */
function runSearch(direction) {
  const q = searchInput.value;
  if (!q || !activeTab?.search) return;
  if (direction === "prev") activeTab.search.findPrevious(q);
  else activeTab.search.findNext(q);
}

/**
 * Cria uma nova aba com sua própria instância de Terminal + WebSocket.
 * @param {string | null} sessionId
 * @param {string | null} name
 * @param {boolean} activate
 * @param {{ cwd?: string | null; rename?: string | null }} [extra] aba de workspace: pasta e nome
 * @returns {Tab}
 */
function createTab(sessionId = null, name = null, activate = true, extra = {}) {
  const pane = document.createElement("div");
  pane.className = "pane";
  termHost.append(pane);

  const term = new g.Terminal({
    cursorBlink: true,
    fontFamily: "Menlo, 'SF Mono', monospace",
    fontSize: currentFontSize,
    scrollback: 10_000,
    theme: currentTheme.xterm,
    // Necessário para registerDecoration (faixa dos blocos de comando, item 7). Só libera APIs
    // experimentais para o código do próprio app; não muda como a saída do Mac é tratada.
    allowProposedApi: true,
    // O xterm trata o iPad como Mac: com o Claude/Codex "pegando" o mouse, a seleção só é forçada
    // com Option+arrastar, e isso vinha desligado (não havia jeito de selecionar).
    macOptionClickForcesSelection: true,
    // Link que o programa marcou (OSC 8): o endereço já vem inteiro. Abre direto só se for o texto à vista.
    linkHandler: {
      activate: (/** @type {MouseEvent} */ ev, /** @type {string} */ uri, /** @type {any} */ range) => {
        const shown = term.buffer.active.getLine(range.start.y - 1)?.translateToString(false, range.start.x - 1, range.end.x);
        activateLink(term, ev, uri, { panel: shown !== uri, doubtful: false });
      },
    },
  });
  const fit = new g.FitAddon.FitAddon();
  term.loadAddon(fit);
  const search = g.SearchAddon?.SearchAddon ? new g.SearchAddon.SearchAddon() : null;
  if (search) term.loadAddon(search);
  // Link quebrado em várias linhas: vem antes do addon, que fica com os que cabem numa linha.
  term.registerLinkProvider({
    provideLinks(/** @type {number} */ y, /** @type {(links: any[] | undefined) => void} */ callback) {
      const links = wrappedLinks(term, y - 1);
      callback(
        links.length === 0
          ? undefined
          : links.map(({ link, from, to, panel }) => ({
              // Só o pedaço desta linha: a faixa inteira pegaria a moldura e o recuo das outras.
              range: { start: { x: from + 1, y }, end: { x: to, y } },
              text: link.uri,
              activate: (/** @type {MouseEvent} */ ev) => activateLink(term, ev, link.uri, { panel, doubtful: link.doubtful }),
            })),
      );
    },
  });
  if (g.WebLinksAddon?.WebLinksAddon) {
    term.loadAddon(
      new g.WebLinksAddon.WebLinksAddon((/** @type {MouseEvent} */ ev, /** @type {string} */ uri) => activateLink(term, ev, uri)),
    );
  }
  // `arquivo:linha` na saída abre no editor (o servidor só abre dentro da raiz permitida).
  term.registerLinkProvider({
    provideLinks(/** @type {number} */ y, /** @type {(links: any[] | undefined) => void} */ callback) {
      const line = term.buffer.active.getLine(y - 1);
      const refs = line ? findFileRefs(line.translateToString(true)) : [];
      if (refs.length === 0) {
        callback(undefined);
        return;
      }
      callback(
        refs.map((r) => ({
          range: { start: { x: r.start + 1, y }, end: { x: r.end, y } },
          text: r.text,
          activate: () => openFileRef(tab, r),
        })),
      );
    },
  });
  term.open(pane);

  /** @type {Tab} */
  const tab = {
    sessionId,
    outSeq: null, // terminal novo, vazio: não tem nada para continuar
    name: name ?? `zsh ${tabs.length + 1}`,
    unread: false,
    exited: false,
    closing: false,
    statusText: "",
    pane,
    term,
    fit,
    search,
    ws: null,
    attempt: 0,
    offlineSince: 0,
    retryTimer: undefined,
    inputFilter: createInputFilter(),
    idleNotifier: createIdleNotifier({
      // Com os hooks do Claude instalados o aviso real chega pelo servidor; o palpite fica quieto.
      onNotify: () => {
        if (!tab.claudeHooks && !tab.agentFresh) notifyTaskFinished(tab);
      },
    }),
    holdTimer: undefined,
    blocks: createBlockTracker(),
    blocksKey: null,
    blocksSeen: false,
    startCwd: sessionId ? null : extra.cwd ?? null,
    // Só aba nova de verdade pergunta: nem sessão que volta, nem aba de workspace (essa traz `cwd`).
    start: sessionId || "cwd" in extra ? null : { phase: "wait", items: [], selected: 0, el: null },
    pendingName: extra.rename ?? null,
    idleWarmUntil: 0,
  };

  // Blocos de comando: OSC 133 só desenha cards; nunca executa, digita nem copia nada sozinho.
  term.parser.registerOscHandler(133, (/** @type {string} */ data) => {
    onBlockMark(tab, data);
    return true;
  });

  // Programa que seleciona e copia sozinho (OSC 52, ex.: Claude Code pegando o mouse). Só a aba ativa e
  // na tela; o histórico reenviado ao reconectar não traz de volta uma cópia antiga.
  bindProgramCopy(term, {
    allowed: () => tab === activeTab && !document.hidden && Date.now() >= tab.idleWarmUntil,
    onCopy: (text) => void copyFromProgram(text),
    onTooBig: () => flashStatus("o programa tentou copiar um texto grande demais", 2500),
  });

  // Tocar na outra metade do par passa o foco para ela (as duas continuam nos mesmos lados).
  pane.addEventListener("pointerdown", () => {
    if (tab !== activeTab && visibleTabs().includes(tab)) activateTab(tab);
  });

  // Item 11: arrastar um dedo rola o terminal (o xterm 6 só rola com roda e trackpad).
  // Terminal normal: o histórico (scrollLines). Programa com o mouse ou na tela alternativa: o
  // mesmo evento de roda do trackpad, que o xterm já entrega ao programa. Nunca digita nada.
  // Segurar o dedo parado (LONG_PRESS_MS) seleciona: marca a palavra, arrastar estende, soltar copia.
  /** @type {import("./touch-scroll.js").TouchScrollState | null} */
  let touchScroll = null;
  /** @type {number | undefined} */
  let longPressTimer;
  /** @type {{ start: { col: number, row: number }, end: { col: number, row: number } } | null} */
  let touchAnchor = null;
  const screenEl = () => /** @type {HTMLElement | null} */ (pane.querySelector(".xterm-screen"));
  /** @param {number} x @param {number} y */
  const touchCell = (x, y) => {
    const screen = screenEl();
    if (!screen) return null;
    return cellAt(x, y, screen.getBoundingClientRect(), term.cols, term.rows, term.buffer.active.viewportY);
  };
  const cancelLongPress = () => {
    clearTimeout(longPressTimer);
    longPressTimer = undefined;
  };
  pane.addEventListener(
    "touchstart",
    (ev) => {
      cancelLongPress();
      touchAnchor = null;
      hideTouchCopy(); // nova seleção ou outro toque: o botão da anterior some
      touchScroll = ev.touches.length === 1 ? startTouchScroll(ev.touches[0].clientY) : null;
      debugLog("touchstart", [ev.touches.length, /** @type {Element} */ (ev.target)?.className?.toString().slice(0, 30)]);
      if (!touchScroll) return;
      const { clientX: x, clientY: y } = ev.touches[0];
      longPressTimer = window.setTimeout(() => {
        longPressTimer = undefined;
        if (!touchScroll || touchScroll.active) return; // já virou rolagem
        const c = touchCell(x, y);
        if (!c) return;
        const text = plainSymbols(term.buffer.active.getLine(c.row)?.translateToString(true) ?? "");
        const w = wordBounds(text, c.col);
        touchAnchor = { start: { col: w.start, row: c.row }, end: { col: w.end, row: c.row } };
        term.select(w.start, c.row, w.end - w.start + 1);
        debugLog("touchselect", [c.col, c.row, w.end - w.start + 1]);
      }, LONG_PRESS_MS);
    },
    { passive: true },
  );
  pane.addEventListener(
    "touchmove",
    (ev) => {
      if (!touchScroll || ev.touches.length !== 1) {
        cancelLongPress();
        touchScroll = null;
        touchAnchor = null;
        return;
      }
      const t = ev.touches[0];
      if (touchAnchor) {
        ev.preventDefault(); // selecionando: nem rola nem a página balança
        const c = touchCell(t.clientX, t.clientY);
        if (c) {
          const r = selectionRange(touchAnchor, c, term.cols);
          term.select(r.col, r.row, r.length);
        }
        return;
      }
      const screen = screenEl();
      const cell = screen && term.rows > 0 ? screen.clientHeight / term.rows : 0;
      const { state, lines } = moveTouchScroll(touchScroll, t.clientY, cell);
      touchScroll = state;
      if (lines) debugLog("touchscroll", [Math.round(cell), lines, touchScrollMode(term.buffer.active.type, term.modes.mouseTrackingMode), term.buffer.active.viewportY, ev.defaultPrevented]);
      if (!state.active) return;
      cancelLongPress(); // o dedo andou: é rolagem, não seleção
      ev.preventDefault(); // a página não balança nem seleciona enquanto rola
      if (!lines) return;
      if (touchScrollMode(term.buffer.active.type, term.modes.mouseTrackingMode) === "lines") {
        term.scrollLines(lines);
      } else if (screen) {
        screen.dispatchEvent(
          new WheelEvent("wheel", { deltaY: lines * cell, deltaMode: 0, clientX: t.clientX, clientY: t.clientY, bubbles: true, cancelable: true }),
        );
      }
    },
    { passive: false },
  );
  const endTouchScroll = () => {
    cancelLongPress();
    const selecting = touchAnchor !== null;
    touchScroll = null;
    touchAnchor = null;
    // Soltar o dedo depois de selecionar copia (o touchend conta como toque para a área de transferência).
    if (selecting && term.hasSelection()) void copyTouchSelection(term.getSelection());
  };
  pane.addEventListener("touchend", endTouchScroll);
  pane.addEventListener("touchcancel", () => {
    cancelLongPress();
    touchScroll = null;
    touchAnchor = null;
  });

  bindDebugEvents(tab);

  // Atalhos de abas e Ctrl+letra do teclado físico (Magic Keyboard).
  term.attachCustomKeyEventHandler((/** @type {KeyboardEvent} */ e) => {
    if (e.type !== "keydown") return true;
    const tabShortcut = tabShortcutFromKeyEvent(e, allowMetaShortcuts);
    if (tabShortcut) {
      e.preventDefault();
      e.stopPropagation();
      runTabShortcut(tabShortcut);
      return false;
    }
    const ctrl = ctrlFromKeyEvent(e);
    if (ctrl === null) return true;
    e.preventDefault();
    clearTimeout(tab.holdTimer);
    sendInput(tab, tab.inputFilter.flush());
    debugLog("ctrl físico", ctrl);
    send(tab, { t: "i", d: ctrl });
    return false;
  });

  // Teclas digitadas → filtro de teclas mortas → servidor.
  term.onData((/** @type {string} */ raw) => {
    // Pergunta antiga dentro do histórico reenviado: responder agora viraria texto na linha de comando.
    if (tab.replaying && isTerminalReply(raw)) return;
    clearTimeout(tab.holdTimer);
    const data = tab.inputFilter.push(raw);
    debugLog("xterm→", raw);
    if (data !== raw) debugLog("  filtro→", data);
    sendInput(tab, data);
    if (tab.inputFilter.hasPending()) {
      tab.holdTimer = window.setTimeout(() => sendInput(tab, tab.inputFilter.flush()), DEAD_KEY_HOLD_MS);
    }
  });

  term.onResize((/** @type {{cols:number, rows:number}} */ { cols, rows }) => send(tab, { t: "r", cols, rows }));
  // O iOS anima o teclado: refaz o ajuste quando a animação termina.
  term.textarea?.addEventListener("focus", () => setTimeout(relayout, 350));
  term.textarea?.addEventListener("blur", () => setTimeout(relayout, 350));

  tabs.push(tab);
  if (activate || !activeTab) {
    activateTab(tab);
  } else {
    renderTabs();
  }
  connectTab(tab);
  return tab;
}

// === "Como você quer trabalhar?" (roteiro 2.6, item 9) ===
// A pergunta fica logo abaixo do prompt, com a letra do terminal. O foco continua nele: as teclas chegam por
// sendInput e valem para ela enquanto estiver na tela (teclado físico, da tela e a barra). Nada disso vai para o
// shell: só o comando da escolha.

/** Cores de cada linha quando o tema não define a sua. */
const START_COLORS = { codex: ["cyan", "#4fd6e8"], claude: ["yellow", "#f0a35e"], agy: ["blue", "#7aa2ff"], opencode: ["magenta", "#d58cff"], project: ["green", "#3ddc84"] };
/** Tempo para o histórico ser desenhado e o prompt assentar antes de perguntar de novo. */
const START_AGAIN_MS = 600;
/** Esperas entre as tentativas de buscar a pergunta quando a rede falha. */
const START_RETRY_MS = [500, 1500, 4000];

/** Pergunta de novo numa aba que já existia: só se ela estiver parada no terminal. @param {Tab} tab @param {boolean} [opened] o app abriu agora */
function askAgain(tab, opened = false) {
  setTimeout(() => {
    if (tab.start || tab.closing || tab.exited || !tab.sessionId) return;
    if (tab !== activeTab) {
      tab.askOnShow ||= opened; // trocou de aba antes de a pergunta sair: fica para quando ela voltar à tela
      return;
    }
    tab.askOnShow = document.hidden; // tela escondida (o app carrega o outro computador antes): pergunta quando ela aparecer
    if (tab.askOnShow) return;
    tab.start = { phase: "wait", again: true, items: [], selected: 0, el: null };
    void loadStart(tab);
  }, START_AGAIN_MS);
}

/**
 * O app acabou de abrir: a aba pergunta agora, se estiver na tela, ou na primeira vez em que for mostrada.
 * @param {Tab} tab
 */
function askOnce(tab) {
  tab.askOnShow = tab !== activeTab || document.hidden;
  if (tab.askOnShow) return;
  if (tab.ws?.readyState === WebSocket.OPEN && tab.sessionId) askAgain(tab, true);
  else tab.askOnOpen = true;
}

/** Quando o app saiu da tela (0 = está nela). */
let hiddenAt = 0;
document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    hiddenAt ||= Date.now();
    return;
  }
  // Voltou depois de um tempo fora: para a pessoa, é abrir o app de novo.
  const back = hiddenAt > 0 && Date.now() - hiddenAt >= MIN_AWAY_MS;
  hiddenAt = 0;
  if (back) for (const t of tabs) t.askOnShow = true;
  if (activeTab?.askOnShow) askOnce(activeTab);
});

/** @param {Tab} tab */
async function loadStart(tab) {
  const start = tab.start;
  if (!start) return;
  start.phase = "load";
  let card = null;
  // Rede ruim: tenta de novo por alguns segundos, em vez de sumir com a pergunta. Digitar cancela.
  for (const wait of [...START_RETRY_MS, 0]) {
    try {
      const res = await apiFetch(`/api/start?session=${encodeURIComponent(tab.sessionId ?? "")}`);
      // Servidor antigo (404) ou sem a função (503): a aba segue como sempre foi.
      if (res.ok) card = startCard(await res.json());
      break;
    } catch {}
    await new Promise((r) => setTimeout(r, wait));
    if (tab.start !== start) return;
  }
  if (tab.start !== start) return; // já digitou ou fechou a aba enquanto isso
  const busy = start.again && (!card?.idle || tab.blocks.busy || tab.term.buffer.active.type === "alternate");
  if (!card || card.items.length === 0 || busy || tab.exited || tab.closing) return endStart(tab);
  start.phase = "ask";
  start.items = card.items;
  start.folder = card.folder;
  showStart(tab, start);
}

/** @param {Tab} tab @param {StartState} start */
function showStart(tab, start) {
  const el = document.createElement("div");
  el.className = "start";
  el.setAttribute("role", "dialog");
  el.setAttribute("aria-label", "Como você quer trabalhar?");
  const { fontFamily, fontSize, theme } = tab.term.options;
  el.style.fontFamily = fontFamily;
  el.style.fontSize = `${fontSize}px`;
  el.style.color = theme?.foreground ?? "";
  // As colunas alinham pelo nome mais comprido, como num programa de terminal.
  el.style.setProperty("--start-name", `${Math.max(...start.items.map((i) => i.name.length)) + 2}ch`);
  // O toque na pergunta não rola nem seleciona o terminal que está atrás.
  for (const type of ["touchstart", "touchmove", "touchend"]) el.addEventListener(type, (ev) => ev.stopPropagation(), { passive: true });
  start.el = el;
  tab.pane.append(el);
  // O terminal se redesenha quando o prompt chega, a janela muda ou a letra cresce: a pergunta acompanha.
  start.watch = tab.term.onRender(() => placeStart(tab));
  listStart(tab, start);
}

/** @param {HTMLElement} el @param {string} cls @param {string} text */
function startLine(el, cls, text) {
  const p = document.createElement("p");
  p.className = cls;
  p.textContent = text;
  el.append(p);
  return p;
}

/** Lista de opções, uma linha colorida para cada. @param {Tab} tab @param {StartState} start */
function listStart(tab, start) {
  const el = start.el;
  if (!el) return;
  start.input = null;
  el.replaceChildren();
  const title = startLine(el, "start-title", "Como você quer trabalhar?");
  if (start.folder) {
    const folder = document.createElement("span");
    folder.className = "start-folder";
    folder.textContent = `  ${start.folder}`;
    title.append(folder);
  }
  const theme = tab.term.options.theme;
  start.items.forEach((item, i) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "start-item";
    const [key, fallback] = START_COLORS[/** @type {keyof typeof START_COLORS} */ (item.id)] ?? ["foreground", "#e6e6e6"];
    btn.style.setProperty("--c", theme?.[key] ?? fallback);
    btn.style.setProperty("--i", String(i + 1));
    for (const [cls, text] of [["start-mark", ""], ["start-num", `${i + 1}.`], ["start-name", item.name], ["start-detail", item.detail && `· ${item.detail}`]]) {
      const span = document.createElement("span");
      span.className = cls;
      span.textContent = text;
      btn.append(span);
    }
    onPress(btn, () => chooseStart(tab, i));
    el.append(btn);
  });
  markStart(start);
  placeStart(tab);
}

/** Encosta a pergunta na linha de baixo do cursor; sem espaço, o terminal sobe o que faltar. @param {Tab} tab */
function placeStart(tab) {
  const start = tab.start;
  const el = start?.el;
  const screen = /** @type {HTMLElement | null} */ (tab.pane.querySelector(".xterm-screen"));
  if (!start || !el || !screen || !tab.pane.offsetParent) return;
  const { term } = tab;
  const buf = term.buffer.active;
  const cell = screen.clientHeight / term.rows;
  if (!(cell > 0)) return;
  const box = tab.pane.getBoundingClientRect();
  const at = screen.getBoundingClientRect();
  el.style.left = `${at.left - box.left - tab.pane.clientLeft}px`;
  el.style.width = `${at.width}px`;
  const room = startRoom({ rows: term.rows, cursorY: buf.cursorY, needed: Math.ceil(el.scrollHeight / cell) });
  if (room.scroll > 0 && !start.making) {
    // Só nesta tela, nunca no shell: desce até o fim, abre as linhas e volta o cursor à coluna e ao texto de antes.
    start.making = true;
    const down = room.free > 0 ? `\x1b[${room.free}B` : "";
    term.write(`${down}${"\n".repeat(room.scroll)}\x1b[${room.free + room.scroll}A`, () => {
      start.making = false;
      placeStart(tab);
    });
  }
  const row = buf.baseY + buf.cursorY - buf.viewportY + 1;
  el.style.top = `${at.top - box.top - tab.pane.clientTop + row * cell}px`;
  el.style.maxHeight = `${room.lines * cell}px`;
  el.style.visibility = row + room.lines <= term.rows ? "" : "hidden"; // rolou para ler o histórico
}

/** @param {StartState} start */
function markStart(start) {
  start.el?.querySelectorAll(".start-item").forEach((b, i) => {
    const on = i === start.selected;
    b.classList.toggle("on", on);
    /** @type {HTMLElement} */ (b.firstElementChild).textContent = on ? ">" : "";
    if (!on) return b.removeAttribute("aria-current");
    b.setAttribute("aria-current", "true");
    b.scrollIntoView({ block: "nearest" });
  });
}

/** Tira a pergunta (ou desiste dela) sem mandar nada ao terminal. @param {Tab} tab */
function endStart(tab) {
  const start = tab.start;
  tab.start = null;
  start?.watch?.dispose();
  start?.el?.remove();
}

/** Digita um comando no shell da aba. false = sem conexão, nada foi enviado. @param {Tab} tab @param {string} command */
function runStart(tab, command) {
  if (tab.ws?.readyState !== WebSocket.OPEN) return false;
  endStart(tab);
  send(tab, { t: "i", d: `${command}\r` });
  if (tab === activeTab) tab.term.focus();
  return true;
}

/** @param {Tab} tab @param {number} index */
function chooseStart(tab, index) {
  const start = tab.start;
  const item = start?.items[index];
  if (!start || !item) return;
  if (item.id === "project") return nameStart(tab, start);
  if (item.command === null) {
    endStart(tab);
    if (tab === activeTab) tab.term.focus();
  } else if (!runStart(tab, item.command)) flashStatus("Sem conexão: escolha de novo quando a aba reconectar.");
}

/** "Novo projeto": pede o nome, cria a pasta e abre a entrevista nela. @param {Tab} tab @param {StartState} start */
function nameStart(tab, start) {
  const el = start.el;
  if (!el) return;
  el.replaceChildren();
  startLine(el, "start-title", "Novo projeto");
  const label = document.createElement("label");
  label.className = "start-ask";
  const text = document.createElement("span");
  text.textContent = "Nome: ";
  const input = document.createElement("input");
  input.type = "text";
  input.maxLength = 60;
  input.autocomplete = "off";
  input.spellcheck = false;
  input.setAttribute("autocapitalize", "off");
  input.enterKeyHint = "go";
  label.append(text, input);
  el.append(label);
  const note = startLine(el, "start-note", "Enter cria a pasta em ~/Projetos e começa a entrevista. Esc volta.");
  note.setAttribute("role", "status");
  let busy = false;
  const create = async () => {
    if (busy || tab.start !== start) return;
    if (!input.value.trim()) return;
    if (tab.ws?.readyState !== WebSocket.OPEN) {
      note.textContent = projectError(0, null); // antes de criar a pasta: sem a aba ela ficaria sobrando
      return;
    }
    busy = true;
    note.textContent = "Criando…";
    let status = 0;
    let data = null;
    try {
      const res = await apiFetch("/api/projects", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: input.value }) });
      status = res.status;
      data = await res.json().catch(() => null);
    } catch {}
    busy = false;
    if (tab.start !== start) return;
    const command = status === 200 ? projectCommand(data?.path, shellQuotePath) : null;
    if (command && runStart(tab, command)) return;
    note.textContent = command ? `A pasta ${data.folder} foi criada, mas a aba desconectou. Abra a pasta e a IA quando voltar.` : projectError(status, data?.error);
  };
  input.addEventListener("keydown", (ev) => {
    if (ev.isComposing) return;
    if (ev.key === "Enter") {
      ev.preventDefault();
      void create();
    } else if (ev.key === "Escape") {
      ev.preventDefault();
      listStart(tab, start);
      tab.term.focus();
    }
  });
  start.input = input;
  placeStart(tab);
  input.focus();
}

/** Tecla com a pergunta pendente. true = ficou com ela. @param {Tab} tab @param {string} data */
function startInput(tab, data) {
  const start = tab.start;
  // Resposta automática do terminal, mouse e foco não são escolha sua: seguem para o shell.
  if (!start || !isUserKeystroke(data)) return false;
  if (start.phase !== "ask" || ctrlArmed) {
    endStart(tab); // digitou antes de a pergunta aparecer: ela não entra por cima do que já foi escrito
    return false;
  }
  if (start.input) {
    // Pedindo o nome, com o foco no terminal: a tecla vai para o nome, nunca para o shell.
    if (data === "\x1b") listStart(tab, start);
    else {
      if (!/[\x00-\x1f\x7f]/.test(data)) start.input.value = (start.input.value + data).slice(0, 60);
      start.input.focus();
    }
    return true;
  }
  tab.term.scrollToBottom();
  const act = startKey(data, start.selected, start.items.length);
  if (act.kind === "pass") {
    endStart(tab);
    return false;
  }
  if (act.kind === "choose") chooseStart(tab, act.index);
  else if (act.kind === "shell") endStart(tab);
  else if (act.kind === "move") {
    start.selected = act.to;
    markStart(start);
  }
  return true;
}
// === fim do cartão da aba nova ===

/** @param {Tab} tab */
function activateTab(tab) {
  if (activeTab === tab) {
    tab.term.focus();
    return;
  }
  if (activeTab) activeTab.pane.classList.remove("active");
  activeTab = tab;
  tab.unread = false;
  tab.idleNotifier.reset();
  markAgentsSeen([tab]);
  tab.pane.classList.add("active");
  syncConnIndicator();
  syncSplitPanes();
  if (tab.sessionId) store.set(STORE.activeSession, tab.sessionId);
  renderTabs();
  syncStatus();
  fitActiveTab();
  tab.term.focus();
  if (!tab.ws && !tab.exited) {
    tab.attempt = 0;
    connectTab(tab);
  }
  if (tab.askOnShow && !document.hidden) askOnce(tab);
}

/** @param {Tab} tab */
async function closeTab(tab) {
  if (tab.closing) return;
  tab.closing = true;
  if (noticeTab === tab) hideNotice();
  renderApproval();
  clearTimeout(tab.retryTimer);
  clearTimeout(tab.holdTimer);
  tab.idleNotifier.reset();

  const sessionId = tab.sessionId;
  if (tab.ws) {
    try { tab.ws.close(1000, "tab closed"); } catch {}
    tab.ws = null;
  }
  tab.term.dispose();
  tab.pane.remove();

  const idx = tabs.indexOf(tab);
  if (idx !== -1) tabs.splice(idx, 1);
  // Fechar uma aba do par: a outra fica sozinha, na tela toda (e vira a ativa, se a fechada era).
  const partner = pairOf(pairs, tab);
  const survivor = partner ? (partner.left === tab ? partner.right : partner.left) : null;
  pairs = removeTab(pairs, tab);

  /** @type {Promise<unknown>} */
  let deleted = Promise.resolve();
  if (sessionId && token) {
    deleted = apiFetch(`/api/sessions/${encodeURIComponent(sessionId)}`, { method: "DELETE" }).catch(() => {});
  }

  if (tabs.length === 0) {
    activeTab = null;
    pairs = [];
    syncSplitPanes();
    store.del(STORE.activeSession);
    // Espera o Mac encerrar a antiga (no máx. 2 s): assim a substituta reaproveita o número
    // (fechou a zsh 1 sozinha → abre zsh 1, não zsh 2).
    await Promise.race([deleted, new Promise((r) => setTimeout(r, 2000))]);
    if (tabs.length === 0) createTab(null, null, true);
    return;
  }
  if (activeTab === tab) {
    activeTab = null;
    activateTab(survivor ?? tabs[Math.min(idx, tabs.length - 1)]);
  } else {
    syncSplitPanes();
    renderTabs();
    fitActiveTab();
  }
}

/** @param {Tab} tab */
function openRename(tab) {
  renamingTab = tab;
  renameInput.value = tab.name;
  renameForm.hidden = false;
  renameInput.focus();
  renameInput.select();
}

function closeRename() {
  renamingTab = null;
  renameForm.hidden = true;
  activeTab?.term.focus();
}

onPress(renameCancelBtn, closeRename);
renameForm.addEventListener("keydown", (ev) => {
  if (ev.key === "Escape") {
    ev.preventDefault();
    closeRename();
  }
});
renameForm.addEventListener("submit", (ev) => {
  ev.preventDefault();
  void submitRename();
});
onPress(renameSubmitBtn, () => void submitRename());

/** Salva o novo nome da aba (Enter no campo ou toque/clique em Salvar). */
async function submitRename() {
  if (renameForm.hidden) return;
  const target = renamingTab;
  const nextName = renameInput.value.trim();
  if (!target || !nextName) return closeRename();

  target.name = nextName;
  renderTabs();
  closeRename();
  await renameSession(target, nextName);
}

/** Grava o nome da aba no Mac e usa o nome que ele aceitou. @param {Tab} target @param {string} nextName */
async function renameSession(target, nextName) {
  renderTabs();
  if (!target.sessionId || !token) return;
  try {
    const res = await apiFetch(`/api/sessions/${encodeURIComponent(target.sessionId)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: nextName }),
    });
    if (res.ok) {
      const data = await res.json();
      if (data?.session?.name) {
        target.name = data.session.name;
        renderTabs();
      }
    }
  } catch {}
}

/** Renderiza a barra superior de abas. */
function renderTabs() {
  tabListEl.textContent = "";
  for (const tab of tabs) {
    const isActive = tab === activeTab;
    const btn = document.createElement("div");
    btn.className = `tab${isActive ? " active" : ""}${tab.unread ? " unread" : ""}`;
    btn.setAttribute("role", "tab");
    btn.setAttribute("aria-selected", String(isActive));
    // Par de abas (item 8b): as duas com a mesma cor (texto forte, fundo transparente). Cor = constante.
    const pair = pairOf(pairs, tab);
    if (pair) {
      btn.classList.add("paired");
      btn.style.setProperty("--pair-rgb", PAIR_COLORS[pair.color].join(", "));
      btn.title = `Par com ${(pair.left === tab ? pair.right : pair.left).name}`;
    }

    const dot = document.createElement("span");
    // Item 9: o ponto mostra o estado da IA nesta aba (sem estado: o ponto azul de "novidade", como antes).
    const agentState = tab.sessionId ? agentsById.get(tab.sessionId)?.state : null;
    dot.className = `tab-dot ${dotClass(agentState)}`.trim();
    dot.setAttribute("aria-hidden", "true");
    if (agentState) btn.title = btn.title ? `${btn.title} · ${agentStateLabel(agentState)}` : agentStateLabel(agentState);

    const label = document.createElement("span");
    label.className = "tab-label";
    label.textContent = tab.name;

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "tab-close";
    closeBtn.setAttribute("aria-label", `Fechar ${tab.name}`);
    closeBtn.textContent = "×";
    closeBtn.addEventListener("pointerdown", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      void closeTab(tab);
    });

    // Toque simples ativa; duplo toque na aba ativa abre renomear.
    btn.addEventListener("pointerdown", (ev) => {
      ev.preventDefault();
      const now = Date.now();
      if (tab === activeTab && lastTapTab === tab && now - lastTapAt < 350) {
        lastTapTab = null;
        lastTapAt = 0;
        openRename(tab);
        return;
      }
      lastTapTab = tab;
      lastTapAt = now;
      activateTab(tab);
    });

    btn.append(dot, label, closeBtn);
    tabListEl.append(btn);
    if (isActive) btn.scrollIntoView({ inline: "nearest", block: "nearest" });
  }
}

// Copiar/colar com mouse e pela barra de menus do iPad (Editar › Copiar / Colar).
const terminalClipboard = createTerminalClipboard({
  getTerm: () => activeTab?.term,
  // No app nativo a gravação pela página não chega ao iPad: vai pelo canal do app, como a do dedo.
  writeText: async (text) => {
    if (!sendCopyToApp(text)) await navigator.clipboard.writeText(text);
  },
  onCopied: () => flashStatus("copiado", 1500),
  clean: plainSymbols,
});
document.addEventListener("pointerdown", (ev) => terminalClipboard.pointerDown(ev), true);
/**
 * Item 11: cópia da seleção feita com o dedo. Tenta gravar direto; o iOS só aceita depois de um
 * toque (soltar o dedo depois de segurar e arrastar não conta), então, se recusar, aparece o botão
 * "Copiar": tocar nele é o toque que o iOS pede. Some sozinho, ao copiar ou ao tocar no terminal.
 */
const touchCopyBtn = /** @type {HTMLButtonElement} */ (document.getElementById("touch-copy"));
/** Igual a ConnectionConfig.maxPageCopyChars no app (o app recusa acima disso). */
const MAX_APP_COPY_CHARS = 200_000;
let touchCopyText = "";
/** @type {number | undefined} */
let touchCopyTimer;
function hideTouchCopy() {
  touchCopyBtn.hidden = true;
  touchCopyText = "";
  clearTimeout(touchCopyTimer);
}
/** @param {string} text */
async function copyTouchSelection(text) {
  text = plainSymbols(text);
  if (!text) return;
  if (sendCopyToApp(text)) {
    hideTouchCopy();
    flashStatus("copiado", 1500);
    return;
  }
  try {
    await navigator.clipboard.writeText(text);
    hideTouchCopy();
    flashStatus("copiado", 1500);
  } catch {
    touchCopyText = text;
    touchCopyBtn.hidden = false;
    clearTimeout(touchCopyTimer);
    touchCopyTimer = window.setTimeout(hideTouchCopy, 10_000);
  }
}
/**
 * App nativo: ele grava direto na área de transferência do iPad (a gravação pela página não chegava lá).
 * false = não é o app, ou ele recusaria: seguir pelo caminho do navegador.
 * @param {string} text
 */
function sendCopyToApp(text) {
  const appCopy = g.webkit?.messageHandlers?.termpadCopy;
  if (appCopy && text.length <= MAX_APP_COPY_CHARS) {
    try {
      appCopy.postMessage({ text });
      return true;
    } catch {
      // segue pelo caminho do navegador
    }
  }
  return false;
}
/** Cópia pedida pelo programa da aba: o aviso diz quem copiou. @param {string} text */
async function copyFromProgram(text) {
  await copyTouchSelection(text);
  // Navegador recusou (sem toque): o botão "Copiar" ficou na tela, e nada foi copiado ainda.
  if (touchCopyBtn.hidden) flashStatus("copiado pelo programa da aba", 1500);
}
// pointerdown só segura o foco (o teclado não fecha); copiar fica no click, o toque que o iOS aceita.
touchCopyBtn.addEventListener("pointerdown", (ev) => ev.preventDefault());
touchCopyBtn.addEventListener("click", () => {
  const text = touchCopyText;
  if (!text) return hideTouchCopy();
  navigator.clipboard.writeText(text).then(
    () => {
      hideTouchCopy();
      flashStatus("copiado", 1500);
    },
    () => {
      hideTouchCopy();
      flashStatus("não deu para copiar: use Editar › Copiar", 2500);
    },
  );
});
// Na janela (bolha): roda depois do mouseup do documento, onde o xterm fecha a seleção.
window.addEventListener("mouseup", (ev) => void terminalClipboard.mouseUp(ev));
document.addEventListener("copy", (ev) => terminalClipboard.copy(ev));
document.addEventListener("paste", (ev) => terminalClipboard.paste(ev));

// === Colagem segura (TermPad 2.0, item 1) ===
// Colar texto com quebra de linha (ou caractere de controle) abre um editor: nada vai para o
// shell antes de um botão. Tela cheia (vim, agentes em tela alternativa) segue colando literal.

/** @type {{ tab: Tab, original: string } | null} */
let composerState = null;

/** Campo de texto dos nossos formulários (a colagem neles é a normal do Safari). @param {any} target */
function isOwnFormField(target) {
  const tag = typeof target?.tagName === "string" ? target.tagName.toUpperCase() : "";
  if (tag === "INPUT") return true;
  if (tag === "TEXTAREA") return !target.classList?.contains?.("xterm-helper-textarea");
  return target?.isContentEditable === true;
}

/** Aba onde a colagem nasceu (Split View tem duas). @param {any} target */
function pasteTargetTab(target) {
  return tabs.find((t) => target instanceof Node && t.pane.contains(target)) ?? activeTab;
}

/** @param {Tab} tab */
function bracketedOn(tab) {
  return tab.term?.modes?.bracketedPasteMode === true;
}

/** Texto a enviar/salvar: o original byte a byte, ou o que o usuário editou no campo. */
function currentComposerText() {
  return composerState ? composerText(composerState.original, composerTextEl.value) : "";
}

/** Atualiza destino, linhas e avisos conforme o texto (inclusive depois de editar). */
function refreshComposer() {
  if (!composerState) return;
  const { tab } = composerState;
  const text = currentComposerText();
  const info = analyzePaste(text);
  const host = hostLabel(location.hostname);
  composerDest.textContent =
    `Destino: ${host} › aba “${tab.name}” · ${info.lines} linha(s), ${info.bytes} bytes. ` +
    "Salvar grava na pasta de envios do Mac (termpad-uploads).";

  composerWarnings.replaceChildren();
  const warnings = pasteWarnings(info);
  for (const w of warnings) {
    const li = document.createElement("li");
    li.textContent = w;
    composerWarnings.append(li);
  }
  if (warnings.length) {
    const li = document.createElement("li");
    li.textContent = "Avisos automáticos: ajudam, mas não garantem nada. Revise o texto.";
    composerWarnings.append(li);
  }
  composerWarnings.hidden = warnings.length === 0;

  const bracketed = bracketedOn(tab);
  composerInsertBtn.disabled = !bracketed;
  composerNote.textContent = bracketed
    ? ""
    : "Inserir indisponível: o programa desta aba não aceita colagem em bloco, então cada linha rodaria. Use Executar, Salvar ou Colar direto.";
}

/** @param {Tab} tab @param {string} text */
function openComposer(tab, text) {
  composerState = { tab, original: text };
  composerTextEl.value = text;
  composerFilename.value = suggestPasteFilename(text);
  composerEl.hidden = false;
  tab.term.blur();
  refreshComposer();
  composerEl.focus();
  debugLog("colagem segura: editor aberto", [text.length]);
}

/** Fecha sem enviar nada (Cancelar, Esc ou depois de um botão). */
function closeComposer() {
  const tab = composerState?.tab;
  composerState = null;
  composerEl.hidden = true;
  composerTextEl.value = "";
  composerNote.textContent = "";
  if (tab && tabs.includes(tab)) tab.term.focus();
  else activeTab?.term.focus();
}

/**
 * Único caminho de bytes do editor para a aba. Aba fechada ou desconectada: nada é enviado e o
 * editor continua aberto (falta de conexão nunca vira envio pela metade).
 * @param {Tab} tab @param {string} data
 */
function sendPasteBytes(tab, data) {
  if (!tabs.includes(tab) || tab.exited || tab.ws?.readyState !== WebSocket.OPEN) {
    composerNote.textContent = "Aba desconectada: nada foi enviado. Tente de novo quando reconectar, ou salve como arquivo.";
    return false;
  }
  if (!data) return true;
  endStart(tab);
  if (noticeTab === tab) hideNotice();
  clearTimeout(tab.holdTimer);
  const pending = tab.inputFilter.flush();
  if (pending) send(tab, { t: "i", d: pending });
  if (ctrlArmed) setCtrl(false); // o Ctrl da barra não se aplica a uma colagem
  send(tab, { t: "i", d: data });
  return true;
}

/** @param {"insert" | "run" | "literal"} mode */
function composerSend(mode) {
  if (!composerState) return;
  const { tab } = composerState;
  const payload = pastePayload(mode, currentComposerText(), bracketedOn(tab));
  if (payload === null) {
    refreshComposer();
    return;
  }
  if (sendPasteBytes(tab, payload)) closeComposer();
}

async function composerSave() {
  if (!composerState || !token) return;
  const { tab } = composerState;
  const text = currentComposerText();
  if (!text) return;
  const name = composerFilename.value.trim() || suggestPasteFilename(text);
  composerSaveBtn.disabled = true;
  composerNote.textContent = "Salvando no Mac…";
  try {
    const res = await apiFetch("/api/upload", {
      method: "POST",
      headers: { "Content-Type": "application/octet-stream", "X-Filename": encodeURIComponent(name) },
      body: pasteFileBytes(text),
    });
    if (!res.ok) {
      composerNote.textContent =
        res.status === 413 ? "Texto grande demais para salvar (máximo 20 MB)." : `Falha ao salvar (${res.status}). Nada foi enviado à aba.`;
      return;
    }
    const data = await res.json();
    if (!composerState || composerState.tab !== tab) return;
    closeComposer();
    if (typeof data?.path === "string") {
      // Só insere o caminho (sem Enter), como o envio de arquivos já faz.
      sendPasteBytes(tab, `${shellQuotePath(data.path)} `);
      flashStatus(`salvo: ${data.filename} (${data.bytes} bytes)`, 3000);
    }
  } catch {
    composerNote.textContent = "Erro de rede ao salvar. Nada foi enviado à aba.";
  } finally {
    composerSaveBtn.disabled = false;
  }
}

/**
 * Imagem colada: vai para ~/termpad-uploads e o caminho entra na aba onde foi colada, sem Enter.
 * @param {Tab} tab @param {ReturnType<typeof pasteImageDecision>} decision @param {ArrayLike<File>} files
 */
function pasteImage(tab, decision, files) {
  if (decision.kind === "refused") {
    setStatus(decision.reason, true);
    setTimeout(syncStatus, 3000);
  } else if (decision.kind === "image") {
    const file = /** @type {File} */ (files[decision.index]);
    void uploadFileToMac(new File([file], pastedImageName(file.type), { type: file.type }), tab);
  }
}

/** App nativo: o WebKit não entrega à página um ⌘V só com imagem, então o app lê e manda aqui. @param {unknown} base64 @param {unknown} type */
function pasteNativeImage(base64, type) {
  if (typeof base64 !== "string" || typeof type !== "string" || !activeTab) return;
  if (!composerEl.hidden || isOwnFormField(document.activeElement)) {
    setStatus("imagem só pode ser colada no terminal", true);
    setTimeout(syncStatus, 3000);
    return;
  }
  const files = [new File([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))], "imagem", { type })];
  pasteImage(activeTab, pasteImageDecision({ text: "", files }), files);
}

/** Decide se a colagem abre o editor; senão deixa seguir o caminho de sempre. @param {ClipboardEvent} ev */
function interceptPaste(ev) {
  if (!composerEl.hidden) return; // colando dentro do próprio editor: normal
  if (isOwnFormField(ev.target)) return;
  const tab = pasteTargetTab(ev.target);
  if (!tab) return;
  const text = ev.clipboardData?.getData("text/plain") ?? "";
  const files = ev.clipboardData?.files;
  const image = pasteImageDecision({ text, files: files ?? [] });
  if (image.kind !== "none") {
    ev.preventDefault();
    ev.stopPropagation();
    pasteImage(tab, image, files ?? []);
    return;
  }
  const altBuffer = tab.term?.buffer?.active?.type === "alternate";
  if (pasteDecision({ text, altBuffer }) !== "composer") return;
  ev.preventDefault();
  ev.stopPropagation();
  openComposer(tab, text);
}
// Fase de captura na janela: roda antes do campo escondido do xterm, que colaria sozinho.
window.addEventListener("paste", interceptPaste, true);

composerTextEl.addEventListener("input", refreshComposer);
composerEl.addEventListener("keydown", (ev) => {
  if (ev.key === "Escape") {
    ev.preventDefault();
    closeComposer();
  }
});
onPress(composerInsertBtn, () => composerSend("insert"));
onPress(composerRunBtn, () => composerSend("run"));
onPress(composerLiteralBtn, () => composerSend("literal"));
onPress(composerSaveBtn, () => void composerSave());
onPress(composerCancelBtn, closeComposer);
// === fim da colagem segura ===

// === Arquivos e editor (item 4) ===
// Só textContent com dados do Mac. Nada é gravado sem o toque em Salvar; conflito nunca sobrescreve
// sozinho (Sobrescrever pede dois toques e só vale para a versão que o aviso mostrou).
const filesEl = /** @type {HTMLElement} */ (document.getElementById("files"));
const filesPathEl = /** @type {HTMLElement} */ (document.getElementById("files-path"));
const filesOpenForm = /** @type {HTMLFormElement} */ (document.getElementById("files-open"));
const filesOpenInput = /** @type {HTMLInputElement} */ (document.getElementById("files-open-path"));
const filesOpenBtn = /** @type {HTMLButtonElement} */ (document.getElementById("files-open-btn"));
const filesListEl = /** @type {HTMLUListElement} */ (document.getElementById("files-list"));
const filesBrowserEl = /** @type {HTMLElement} */ (document.getElementById("files-browser"));
const filesUpBtn = /** @type {HTMLButtonElement} */ (document.getElementById("files-up"));
const filesCloseBtn = /** @type {HTMLButtonElement} */ (document.getElementById("files-close"));
const filesEditorEl = /** @type {HTMLElement} */ (document.getElementById("files-editor"));
const filesInfoEl = /** @type {HTMLElement} */ (document.getElementById("files-editor-info"));
const filesTextEl = /** @type {HTMLTextAreaElement} */ (document.getElementById("files-text"));
const filesNoteEl = /** @type {HTMLElement} */ (document.getElementById("files-note"));
const filesConflictEl = /** @type {HTMLElement} */ (document.getElementById("files-conflict"));
const filesReloadBtn = /** @type {HTMLButtonElement} */ (document.getElementById("files-reload"));
const filesOverwriteBtn = /** @type {HTMLButtonElement} */ (document.getElementById("files-overwrite"));
const filesDiscardEl = /** @type {HTMLElement} */ (document.getElementById("files-discard"));
const filesDiscardYesBtn = /** @type {HTMLButtonElement} */ (document.getElementById("files-discard-yes"));
const filesDiscardNoBtn = /** @type {HTMLButtonElement} */ (document.getElementById("files-discard-no"));
const filesSaveBtn = /** @type {HTMLButtonElement} */ (document.getElementById("files-save"));
const filesUndoBtn = /** @type {HTMLButtonElement} */ (document.getElementById("files-undo"));
const filesBackBtn = /** @type {HTMLButtonElement} */ (document.getElementById("files-back"));

/**
 * @typedef {{ path: string, original: string, version: string, readOnly: boolean, canUndo: boolean }} OpenFile
 * @type {{ dir: string, file: OpenFile | null, conflictVersion: string | null, afterDiscard: (() => void) | null }}
 */
const filesState = { dir: "", file: null, conflictVersion: null, afterDiscard: null };
/** @type {number | undefined} */ let overwriteArmTimer;

/** @param {string} text */
function filesNote(text) {
  filesNoteEl.textContent = text;
}

/** Texto do editor difere do que foi aberto/salvo? */
function filesDirty() {
  const f = filesState.file;
  return Boolean(f && !f.readOnly && filesTextEl.value !== f.original.replace(/\r\n?/g, "\n"));
}

/** Abre o painel na última pasta (ou na raiz). */
function openFiles() {
  filesEl.hidden = false;
  activeTab?.term.blur();
  if (!filesState.file) void loadDir(filesState.dir);
  filesEl.focus();
}

/** Fecha o painel; com alteração não salva, pergunta antes (dentro da página, sem janela do navegador). */
function closeFiles(force = false) {
  if (!force && filesDirty()) {
    askDiscard(() => closeFiles(true));
    return;
  }
  hideFileEditor();
  filesEl.hidden = true;
  activeTab?.term.focus();
}

/** @param {() => void} then */
function askDiscard(then) {
  filesState.afterDiscard = then;
  filesDiscardEl.hidden = false;
  filesDiscardNoBtn.focus();
}

function hideFileEditor() {
  filesState.file = null;
  filesState.conflictVersion = null;
  filesDiscardEl.hidden = true;
  filesConflictEl.hidden = true;
  filesEditorEl.hidden = true;
  filesBrowserEl.hidden = false;
  filesUpBtn.disabled = false;
  filesTextEl.value = "";
  filesNote("");
}

/**
 * @param {string} dir caminho relativo à raiz ("" = raiz)
 * @param {{ raw?: string, sessionId?: string | null }} [opts] `raw`: caminho como digitado em "Abrir caminho"
 *   (relativo = pasta atual da aba `sessionId`)
 */
async function loadDir(dir, opts = {}) {
  const label = opts.raw ?? displayPath(dir);
  filesPathEl.textContent = `${label} — carregando…`;
  const q = new URLSearchParams({ path: opts.raw ?? apiPath(dir) });
  if (opts.raw && opts.sessionId) q.set("session", opts.sessionId);
  try {
    const res = await apiFetch(`/api/files/list?${q}`);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      filesPathEl.textContent = `${label} — ${openErrorMessage(res.status, data?.error, opts.raw ?? "", data?.base)}`;
      return;
    }
    filesState.dir = String(data.path ?? "");
    filesPathEl.textContent = displayPath(filesState.dir);
    filesUpBtn.disabled = filesState.dir === "";
    renderDir(Array.isArray(data.entries) ? data.entries : [], Boolean(data.truncated));
  } catch {
    filesPathEl.textContent = `${displayPath(dir)} — erro de rede.`;
  }
}

/** @param {{ name: string, kind: string, size: number }[]} entries @param {boolean} truncated */
function renderDir(entries, truncated) {
  filesListEl.replaceChildren();
  if (entries.length === 0) {
    const li = document.createElement("li");
    li.className = "files-empty";
    li.textContent = "Pasta vazia (itens protegidos não aparecem).";
    filesListEl.append(li);
  }
  for (const e of entries) {
    const li = document.createElement("li");
    const btn = document.createElement("button");
    btn.type = "button";
    const icon = document.createElement("span");
    icon.textContent = e.kind === "dir" ? "📁" : "📄";
    const name = document.createElement("span");
    name.className = "files-name";
    name.textContent = e.kind === "dir" ? `${e.name}/` : e.name;
    btn.append(icon, name);
    if (e.kind === "file") {
      const size = document.createElement("span");
      size.className = "files-size";
      size.textContent = formatSize(e.size);
      btn.append(size);
    }
    const target = joinPath(filesState.dir, e.name);
    onPress(btn, () => {
      if (e.kind === "dir") void loadDir(target);
      else void openFile(apiPath(target));
    });
    li.append(btn);
    filesListEl.append(li);
  }
  if (truncated) {
    const li = document.createElement("li");
    li.className = "files-empty";
    li.textContent = "Pasta grande: só os primeiros 2000 itens aparecem.";
    filesListEl.append(li);
  }
}

/**
 * Abre um arquivo no editor. `rawPath` vai cru para o Mac (relativo = pasta atual da aba `sessionId`).
 * Devolve "ok" ou o código do erro (ex.: "not_a_file" quando o caminho é uma pasta).
 * @param {string} rawPath @param {{ line?: number, sessionId?: string | null }} [opts]
 * @returns {Promise<string>}
 */
async function openFile(rawPath, opts = {}) {
  const q = new URLSearchParams({ path: rawPath });
  if (opts.sessionId) q.set("session", opts.sessionId);
  filesNote("Abrindo…");
  try {
    const res = await apiFetch(`/api/files/read?${q}`);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const error = typeof data?.error === "string" ? data.error : `http_${res.status}`;
      const msg = openErrorMessage(res.status, error, rawPath, data?.base);
      if (filesState.file) filesNote(msg);
      else {
        filesNote("");
        filesPathEl.textContent = `${rawPath} — ${msg}`;
      }
      return error;
    }
    showFile(data, opts.line);
    return "ok";
  } catch {
    filesNote("Erro de rede ao abrir.");
    return "network";
  }
}

/** @param {any} data resposta de /api/files/read @param {number} [line] */
function showFile(data, line) {
  const text = String(data.text ?? "");
  const path = String(data.path ?? "");
  const eol = detectEol(text);
  const mixed = eol === "mixed";
  const readOnly = Boolean(data.readOnly) || mixed;
  const prevUndo = filesState.file?.path === path && filesState.file.canUndo;
  filesState.file = { path, original: text, version: String(data.version ?? ""), readOnly, canUndo: prevUndo };
  filesState.conflictVersion = null;
  filesState.dir = parentPath(path);
  filesPathEl.textContent = displayPath(path);
  showFileInfo(Number(data.bytes) || 0, eol, readOnly);
  filesTextEl.value = text;
  filesTextEl.readOnly = readOnly;
  filesSaveBtn.disabled = readOnly;
  filesUndoBtn.hidden = !filesState.file.canUndo;
  filesConflictEl.hidden = true;
  filesDiscardEl.hidden = true;
  filesBrowserEl.hidden = true;
  filesEditorEl.hidden = false;
  filesUpBtn.disabled = true;
  filesNote("");
  const offset = line ? lineOffset(filesTextEl.value, line) : 0;
  filesTextEl.focus();
  filesTextEl.setSelectionRange(offset, offset);
  if (line) {
    const lh = parseFloat(getComputedStyle(filesTextEl).lineHeight) || 18;
    filesTextEl.scrollTop = Math.max(0, (line - 3) * lh);
    filesNote(`Linha ${line}.`);
  }
}

/** Linha de informação: tamanho, tipo de quebra de linha e se é só leitura. @param {number} bytes @param {string} eol @param {boolean} readOnly */
function showFileInfo(bytes, eol, readOnly) {
  const parts = [formatSize(bytes), eol === "none" ? "uma linha" : eol.toUpperCase()];
  if (eol === "mixed") parts.push("só leitura: quebras de linha misturadas (o editor do iPad trocaria todas)");
  else if (readOnly) parts.push("só leitura");
  filesInfoEl.textContent = parts.join(" · ");
}

/** Abre `arquivo:linha` tocado na saída de uma aba. @param {Tab} tab @param {{ path: string, line: number }} ref */
function openFileRef(tab, ref) {
  const go = () => {
    filesEl.hidden = false;
    tab.term.blur();
    void openFile(ref.path, { line: ref.line, sessionId: tab.sessionId }).then((r) => {
      if (r !== "ok" && !filesState.file) {
        filesBrowserEl.hidden = false;
        filesListEl.replaceChildren();
      }
    });
  };
  if (!filesEl.hidden && filesDirty()) askDiscard(go);
  else go();
}

/** @param {string | null} [overwriteVersion] versão do disco que o aviso de conflito mostrou */
async function saveFile(overwriteVersion = null) {
  const f = filesState.file;
  if (!f || f.readOnly) return;
  const text = composerText(f.original, filesTextEl.value);
  filesSaveBtn.disabled = true;
  filesNote("Salvando no Mac…");
  try {
    const res = await apiFetch("/api/files/write", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: apiPath(f.path), text, version: overwriteVersion ?? f.version }),
    });
    const data = await res.json().catch(() => ({}));
    if (filesState.file !== f) return;
    if (res.status === 409) {
      filesState.conflictVersion = typeof data?.version === "string" ? data.version : null;
      disarmOverwrite();
      filesConflictEl.hidden = false;
      filesNote("");
      return;
    }
    if (!res.ok) {
      filesNote(filesErrorMessage(res.status, data?.error));
      return;
    }
    f.original = text;
    f.version = String(data.version);
    f.canUndo = true;
    filesState.conflictVersion = null;
    filesConflictEl.hidden = true;
    filesUndoBtn.hidden = false;
    showFileInfo(Number(data.bytes) || 0, detectEol(text), false);
    const time = new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
    filesNote(saveWarningMessage(data.warnings) || `Salvo às ${time} (${formatSize(Number(data.bytes) || 0)}).`);
  } catch {
    filesNote("Erro de rede: não dá para saber se gravou. Toque em Recarregar antes de salvar de novo.");
  } finally {
    filesSaveBtn.disabled = Boolean(filesState.file?.readOnly);
  }
}

function disarmOverwrite() {
  clearTimeout(overwriteArmTimer);
  filesOverwriteBtn.classList.remove("armed");
  filesOverwriteBtn.textContent = "Sobrescrever";
}

/** Primeiro toque arma; segundo (em até 4 s) grava por cima da versão que o aviso mostrou. */
function overwritePressed() {
  if (!filesState.conflictVersion) return;
  if (!filesOverwriteBtn.classList.contains("armed")) {
    filesOverwriteBtn.classList.add("armed");
    filesOverwriteBtn.textContent = "Toque de novo para sobrescrever";
    overwriteArmTimer = window.setTimeout(disarmOverwrite, 4000);
    return;
  }
  const v = filesState.conflictVersion;
  disarmOverwrite();
  filesConflictEl.hidden = true;
  void saveFile(v);
}

async function undoSave() {
  const f = filesState.file;
  if (!f || !f.canUndo || filesDirty()) {
    if (filesDirty()) filesNote("Salve ou descarte a edição atual antes de desfazer.");
    return;
  }
  filesNote("Desfazendo…");
  try {
    const res = await apiFetch("/api/files/undo", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: apiPath(f.path), version: f.version }),
    });
    const data = await res.json().catch(() => ({}));
    if (filesState.file !== f) return;
    if (!res.ok) {
      if (data?.error === "no_backup") {
        f.canUndo = false;
        filesUndoBtn.hidden = true;
      }
      filesNote(filesErrorMessage(res.status, data?.error));
      return;
    }
    const line = lineAt(filesTextEl.value, filesTextEl.selectionStart);
    if ((await openFile(apiPath(f.path), { line })) === "ok") filesNote("Voltou para a versão anterior (o que estava antes ficou no backup).");
  } catch {
    filesNote("Erro de rede ao desfazer.");
  }
}

/**
 * "Abrir caminho": arquivo (com :linha opcional) ou pasta. Relativo = pasta atual da aba ativa.
 * Serve quando o toque no link não chega (Claude Code e outros apps que pegam o mouse da tela).
 */
function openTypedPath() {
  const parsed = parseOpenInput(filesOpenInput.value);
  if (!parsed) {
    filesPathEl.textContent = "Caminho inválido. Exemplo: src/app.ts:12 ou ~/proj/README.md";
    filesOpenInput.focus();
    return;
  }
  const sessionId = activeTab?.sessionId ?? null;
  const go = async () => {
    const asDir = parsed.path.endsWith("/") && parsed.line === null;
    const r = asDir ? "not_a_file" : await openFile(parsed.path, { line: parsed.line ?? undefined, sessionId });
    if (r === "not_a_file") {
      hideFileEditor();
      await loadDir("", { raw: parsed.path, sessionId });
      filesOpenInput.value = "";
    } else if (r === "ok") {
      filesOpenInput.value = "";
    }
  };
  if (filesDirty()) askDiscard(() => void go());
  else void go();
}

filesOpenForm.addEventListener("submit", (ev) => {
  ev.preventDefault();
  openTypedPath();
});
onPress(filesOpenBtn, openTypedPath);
onPress(filesCloseBtn, () => closeFiles());
onPress(filesUpBtn, () => void loadDir(parentPath(filesState.dir)));
onPress(filesSaveBtn, () => void saveFile());
onPress(filesUndoBtn, () => void undoSave());
onPress(filesBackBtn, () => {
  const back = () => {
    const dir = filesState.dir;
    hideFileEditor();
    void loadDir(dir);
  };
  if (filesDirty()) askDiscard(back);
  else back();
});
onPress(filesReloadBtn, () => {
  const f = filesState.file;
  if (f) void openFile(apiPath(f.path), { line: lineAt(filesTextEl.value, filesTextEl.selectionStart) });
});
onPress(filesOverwriteBtn, overwritePressed);
onPress(filesDiscardYesBtn, () => {
  const then = filesState.afterDiscard;
  filesState.afterDiscard = null;
  filesDiscardEl.hidden = true;
  if (filesState.file) filesState.file.original = filesTextEl.value; // descartado: não pergunta de novo
  then?.();
});
onPress(filesDiscardNoBtn, () => {
  filesState.afterDiscard = null;
  filesDiscardEl.hidden = true;
  filesTextEl.focus();
});
filesEl.addEventListener("keydown", (ev) => {
  if (ev.key === "Escape") {
    ev.preventDefault();
    closeFiles();
    return;
  }
  if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === "s" && !filesEditorEl.hidden) {
    ev.preventDefault();
    void saveFile();
  }
});
// Tab no teclado físico insere tabulação no código (em vez de pular para o próximo botão).
filesTextEl.addEventListener("keydown", (ev) => {
  if (ev.key !== "Tab" || ev.shiftKey || ev.metaKey || ev.ctrlKey || ev.altKey || filesTextEl.readOnly) return;
  ev.preventDefault();
  filesTextEl.setRangeText("\t", filesTextEl.selectionStart, filesTextEl.selectionEnd, "end");
});
// === fim de arquivos e editor ===

// === Git e diff (item 5) ===
// Só textContent com dados do Mac. Commit leva a impressão do que estava preparado quando a tela
// carregou (se outro programa preparar algo depois, o Mac recusa). Push pede dois toques e envia
// exatamente o commit que estava na tela. Nenhum botão destrutivo (o roteiro proíbe atalho para eles).
const gitEl = /** @type {HTMLElement} */ (document.getElementById("git"));
const gitRefreshBtn = /** @type {HTMLButtonElement} */ (document.getElementById("git-refresh"));
const gitCloseBtn = /** @type {HTMLButtonElement} */ (document.getElementById("git-close"));
const gitOpenForm = /** @type {HTMLFormElement} */ (document.getElementById("git-open"));
const gitOpenInput = /** @type {HTMLInputElement} */ (document.getElementById("git-open-path"));
const gitOpenBtn = /** @type {HTMLButtonElement} */ (document.getElementById("git-open-btn"));
const gitRepoEl = /** @type {HTMLElement} */ (document.getElementById("git-repo"));
const gitReviewEl = /** @type {HTMLElement} */ (document.getElementById("git-review"));
const gitBrowserEl = /** @type {HTMLElement} */ (document.getElementById("git-browser"));
const gitListEl = /** @type {HTMLElement} */ (document.getElementById("git-list"));
const gitMessageEl = /** @type {HTMLTextAreaElement} */ (document.getElementById("git-message"));
const gitCommitBtn = /** @type {HTMLButtonElement} */ (document.getElementById("git-commit"));
const gitPushBtn = /** @type {HTMLButtonElement} */ (document.getElementById("git-push"));
const gitDiffEl = /** @type {HTMLElement} */ (document.getElementById("git-diff"));
const gitDiffTitleEl = /** @type {HTMLElement} */ (document.getElementById("git-diff-title"));
const gitDiffTextEl = /** @type {HTMLElement} */ (document.getElementById("git-diff-text"));
const gitDiffToggleBtn = /** @type {HTMLButtonElement} */ (document.getElementById("git-diff-toggle"));
const gitDiffBackBtn = /** @type {HTMLButtonElement} */ (document.getElementById("git-diff-back"));
const gitNoteEl = /** @type {HTMLElement} */ (document.getElementById("git-note"));

/**
 * @typedef {import("./git.js").GitEntry} GitEntry
 * @typedef {import("./git.js").GitBranch} GitBranch
 * @type {{ repo: string | null, typed: string | null, branch: GitBranch | null, remote: { name: string, url: string } | null,
 *   entries: GitEntry[], stagedPrint: string, busy: boolean, diff: { entry: GitEntry, staged: boolean } | null,
 *   reviewed: Map<string, string> | null, reviewedRepo: string | null, marked: string[] }}
 */
const gitState = {
  repo: null, typed: null, branch: null, remote: null, entries: [], stagedPrint: "", busy: false, diff: null,
  reviewed: null, reviewedRepo: null, marked: [],
};
/** @type {number | undefined} */ let pushArmTimer;
/** @type {number | undefined} */ let commitArmTimer;

/** @param {string} text */
function gitNote(text) {
  gitNoteEl.textContent = text;
}

function openGit() {
  gitEl.hidden = false;
  activeTab?.term.blur();
  showGitList();
  void loadGit();
  gitEl.focus();
}

function closeGit() {
  disarmPush();
  gitEl.hidden = true;
  activeTab?.term.focus();
}

/** @param {any} res @param {any} data */
function gitFail(res, data) {
  gitNote(gitErrorMessage(res.status, typeof data?.error === "string" ? data.error : "", data ?? {}));
}

/**
 * Carrega o status: do caminho digitado, senão da pasta atual da aba ativa.
 * `accept`: caminhos que você acabou de mexer pelo painel (contam como revisados).
 * `restart`: a foto do que você revisou recomeça do estado atual (depois de um commit seu).
 * @param {{ accept?: string[], restart?: boolean }} [opts]
 */
async function loadGit(opts = {}) {
  const q = new URLSearchParams();
  if (gitState.typed) q.set("path", gitState.typed);
  else if (activeTab?.sessionId) q.set("session", activeTab.sessionId);
  gitRepoEl.textContent = "Carregando…";
  try {
    const res = await apiFetch(`/api/git/status?${q}`);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      gitState.repo = null;
      gitState.entries = [];
      gitState.marked = [];
      gitReviewEl.textContent = "";
      gitRepoEl.textContent = gitState.typed ?? "Pasta da aba";
      gitListEl.replaceChildren();
      updateGitButtons();
      gitFail(res, data);
      return;
    }
    gitState.repo = String(data.repo ?? "");
    gitState.branch = data.branch;
    gitState.remote = data.remote ?? null;
    gitState.entries = Array.isArray(data.entries) ? data.entries : [];
    gitState.stagedPrint = String(data.stagedPrint ?? "");
    if (opts.restart || !gitState.reviewed || gitState.reviewedRepo !== gitState.repo) {
      gitState.reviewed = snapshotStaged(gitState.entries); // primeira vez neste repositório = ponto de partida
      gitState.reviewedRepo = gitState.repo;
    } else if (opts.accept?.length) {
      acceptReviewed(gitState.reviewed, gitState.entries, opts.accept);
    }
    gitState.marked = unreviewedPaths(gitState.reviewed, gitState.entries);
    gitReviewEl.textContent = reviewNotice(gitState.marked);
    gitRepoEl.textContent = `${displayPath(gitState.repo) || "~"} — ${branchSummary(data.branch, gitState.remote)}`;
    renderGitList(Boolean(data.truncated));
    updateGitButtons();
  } catch {
    gitRepoEl.textContent = "Erro de rede.";
  }
}

/** @param {boolean} truncated */
function renderGitList(truncated) {
  const groups = groupEntries(gitState.entries);
  gitListEl.replaceChildren();
  /** @type {[string, GitEntry[], boolean][]} [título, itens, lado preparado?] */
  const sections = [
    ["Conflitos", groups.conflicts, false],
    ["Preparados (vão no commit)", groups.staged, true],
    ["Alterados", groups.changed, false],
    ["Novos", groups.untracked, false],
  ];
  for (const [title, list, staged] of sections) {
    if (list.length === 0) continue;
    const h = document.createElement("h3");
    h.textContent = `${title} · ${list.length}`;
    const ul = document.createElement("ul");
    for (const e of list) ul.append(gitRow(e, staged));
    gitListEl.append(h, ul);
  }
  if (gitState.entries.length === 0) {
    const p = document.createElement("p");
    p.className = "files-empty";
    p.textContent = "Nada mudou desde o último commit.";
    gitListEl.append(p);
  }
  if (truncated) {
    const p = document.createElement("p");
    p.className = "files-empty";
    p.textContent = "Muitos arquivos: só os primeiros 2000 aparecem.";
    gitListEl.append(p);
  }
}

/** @param {GitEntry} e @param {boolean} staged */
function gitRow(e, staged) {
  const li = document.createElement("li");
  const open = document.createElement("button");
  open.type = "button";
  open.className = "git-file";
  const letter = staged ? e.index : e.kind === "untracked" ? "?" : e.worktree;
  const badge = document.createElement("span");
  badge.className = `git-badge git-${letter === "?" ? "N" : letter}`;
  badge.textContent = letter === "?" ? "N" : letter;
  badge.title = statusLabel(letter);
  const name = document.createElement("span");
  name.className = "files-name";
  name.textContent = e.origPath ? `${e.origPath} → ${e.path}` : e.path;
  open.append(badge, name);
  if (staged && gitState.marked.includes(e.path)) {
    const mark = document.createElement("span");
    mark.className = "git-new";
    mark.textContent = "novo desde a sua revisão";
    open.append(mark);
    li.classList.add("git-marked");
  }
  if (e.protected) {
    const lock = document.createElement("span");
    lock.className = "files-size";
    lock.textContent = "🔒 protegido";
    open.append(lock);
  }
  onPress(open, () => void showDiff(e, staged));
  li.append(open);
  if (!e.protected && e.kind !== "unmerged") {
    const act = document.createElement("button");
    act.type = "button";
    act.className = "git-act";
    act.textContent = staged ? "Tirar" : "Preparar";
    act.setAttribute("aria-label", `${staged ? "Tirar da preparação" : "Preparar"} ${e.path}`);
    onPress(act, () => void gitStage(e, !staged));
    li.append(act);
  } else if (e.kind === "unmerged") {
    const act = document.createElement("button");
    act.type = "button";
    act.className = "git-act";
    act.textContent = "Resolvido";
    act.setAttribute("aria-label", `Marcar ${e.path} como resolvido (prepara o arquivo)`);
    onPress(act, () => void gitStage(e, true));
    li.append(act);
  }
  return li;
}

function updateGitButtons() {
  const staged = groupEntries(gitState.entries).staged.length;
  const ready = Boolean(gitState.repo !== null && !gitState.busy);
  gitCommitBtn.textContent = commitLabel(staged, gitState.marked.length, gitCommitBtn.classList.contains("armed"));
  gitCommitBtn.disabled = !ready || staged === 0;
  const pushable = Boolean(ready && gitState.branch && canPush(gitState.branch, gitState.remote));
  gitPushBtn.disabled = !pushable;
  gitPushBtn.hidden = !gitState.remote;
  if (!gitPushBtn.classList.contains("armed") && gitState.branch) {
    gitPushBtn.textContent = pushLabel(gitState.branch, gitState.remote, false);
  }
}

/** @param {GitEntry} e @param {boolean} stage */
async function gitStage(e, stage) {
  if (gitState.repo === null || gitState.busy) return;
  gitState.busy = true;
  updateGitButtons();
  gitNote(stage ? `Preparando ${e.path}…` : `Tirando ${e.path} da preparação…`);
  try {
    const res = await apiFetch(`/api/git/${stage ? "stage" : "unstage"}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ repo: gitState.repo, paths: [e.path] }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) gitFail(res, data);
    else gitNote("");
  } catch {
    gitNote("Erro de rede.");
  } finally {
    gitState.busy = false;
    await loadGit({ accept: [e.path] }); // preparar/tirar pelo painel é gesto seu
    if (gitState.diff) {
      const again = gitState.entries.find((x) => x.path === e.path);
      if (again) void showDiff(again, stage ? again.index !== "." : !(again.worktree === "." && again.kind !== "untracked"));
      else showGitList();
    }
  }
}

/** Mostra o diff de um arquivo (preparado = o que vai no commit). @param {GitEntry} e @param {boolean} staged */
async function showDiff(e, staged) {
  if (gitState.repo === null) return;
  if (e.protected) {
    gitNote(gitErrorMessage(403, "forbidden_path"));
    return;
  }
  gitState.diff = { entry: e, staged };
  gitBrowserEl.hidden = true;
  gitDiffEl.hidden = false;
  gitDiffTitleEl.textContent = `${e.path} — ${staged ? "preparado" : "não preparado"} · carregando…`;
  gitDiffTextEl.replaceChildren();
  gitDiffToggleBtn.hidden = e.kind === "unmerged";
  gitDiffToggleBtn.textContent = staged ? "Tirar da preparação" : "Preparar";
  const q = new URLSearchParams({ repo: gitState.repo, path: e.path });
  if (staged) q.set("staged", "1");
  try {
    const res = await apiFetch(`/api/git/diff?${q}`);
    const data = await res.json().catch(() => ({}));
    if (gitState.diff?.entry !== e) return;
    if (!res.ok) {
      gitDiffTitleEl.textContent = e.path;
      gitFail(res, data);
      return;
    }
    renderDiff(e, String(data.diff ?? ""), Boolean(data.truncated), Boolean(data.binary), staged);
    if (staged && gitState.reviewed && gitState.marked.includes(e.path)) {
      // Viu o diff do que está preparado: o selo sai.
      acceptReviewed(gitState.reviewed, gitState.entries, [e.path]);
      gitState.marked = unreviewedPaths(gitState.reviewed, gitState.entries);
      gitReviewEl.textContent = reviewNotice(gitState.marked);
      renderGitList(false);
      updateGitButtons();
    }
  } catch {
    gitNote("Erro de rede.");
  }
}

/** @param {GitEntry} e @param {string} diff @param {boolean} truncated @param {boolean} binary @param {boolean} staged */
function renderDiff(e, diff, truncated, binary, staged) {
  const lines = parseDiff(diff);
  const { add, del } = diffStats(lines);
  const parts = [e.path, staged ? "preparado" : "não preparado", `+${add} −${del}`];
  if (binary) parts.push("binário");
  gitDiffTitleEl.textContent = parts.join(" · ");
  const frag = document.createDocumentFragment();
  for (const l of lines) {
    const row = document.createElement("div");
    row.className = `git-line git-${l.kind}`;
    const label = l.newNo !== null ? String(l.newNo) : l.oldNo !== null ? String(l.oldNo) : "";
    const text = document.createElement("span");
    text.className = "git-text";
    text.textContent = l.text;
    if (l.newNo !== null) {
      // Número da linha nova = botão que abre o editor. Só `click` (toque completo): rolar o diff
      // com o dedo em cima do número não abre nada.
      const line = l.newNo;
      const no = document.createElement("button");
      no.type = "button";
      no.className = "git-no";
      no.textContent = label;
      no.title = `Abrir ${e.path}:${line} no editor`;
      no.setAttribute("aria-label", `Abrir linha ${line} no editor`);
      no.addEventListener("click", () => openDiffLine(e, line));
      row.append(no, text);
    } else {
      const no = document.createElement("span");
      no.className = "git-no";
      no.textContent = label;
      row.append(no, text);
    }
    frag.append(row);
  }
  if (lines.length === 0) {
    const p = document.createElement("p");
    p.className = "files-empty";
    p.textContent = binary ? "Arquivo binário." : "Sem diferenças deste lado.";
    frag.append(p);
  }
  if (truncated) {
    const p = document.createElement("p");
    p.className = "files-empty";
    p.textContent = "Diff grande: só o primeiro 1 MB aparece.";
    frag.append(p);
  }
  gitDiffTextEl.replaceChildren(frag);
  gitDiffTextEl.scrollTop = 0;
  gitNote(lines.some((l) => l.newNo !== null) ? "Toque no número de uma linha para abrir o arquivo no editor." : "");
}

/** Abre a linha do diff no editor de arquivos (item 4). @param {GitEntry} e @param {number} line */
function openDiffLine(e, line) {
  if (gitState.repo === null) return;
  const path = `~/${gitState.repo ? `${gitState.repo}/` : ""}${e.path}`;
  const go = () => {
    closeGit();
    filesEl.hidden = false;
    activeTab?.term.blur();
    void openFile(path, { line });
  };
  if (!filesEl.hidden && filesDirty()) askDiscard(go);
  else go();
}

function showGitList() {
  gitState.diff = null;
  gitDiffEl.hidden = true;
  gitBrowserEl.hidden = false;
  gitDiffTextEl.replaceChildren();
}

function disarmCommit() {
  clearTimeout(commitArmTimer);
  gitCommitBtn.classList.remove("armed");
  updateGitButtons();
}

async function gitCommit() {
  if (gitState.repo === null || gitState.busy) return;
  const message = gitMessageEl.value;
  if (!message.trim()) {
    gitNote("Escreva a mensagem do commit.");
    gitMessageEl.focus();
    return;
  }
  // Item com o selo "novo desde a sua revisão": primeiro toque só avisa; segundo (em até 5 s) confirma.
  if (gitState.marked.length > 0 && !gitCommitBtn.classList.contains("armed")) {
    gitCommitBtn.classList.add("armed");
    updateGitButtons();
    gitNote(`Vão junto itens que você não revisou: ${gitState.marked.join(", ")}.`);
    commitArmTimer = window.setTimeout(disarmCommit, 5000);
    return;
  }
  clearTimeout(commitArmTimer);
  gitCommitBtn.classList.remove("armed");
  let committed = false;
  gitState.busy = true;
  updateGitButtons();
  gitNote("Commit no Mac (rodando as checagens do TermPad)…");
  try {
    const res = await apiFetch("/api/git/commit", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ repo: gitState.repo, message, expect: gitState.stagedPrint }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) gitFail(res, data);
    else {
      committed = true;
      gitMessageEl.value = "";
      gitNote(`Commit ${String(data.oid ?? "").slice(0, 7)} criado: ${String(data.summary ?? "")}`);
    }
  } catch {
    gitNote("Erro de rede: não dá para saber se o commit saiu. Toque em ↻ antes de tentar de novo.");
  } finally {
    gitState.busy = false;
    await loadGit({ restart: committed });
  }
}

function disarmPush() {
  clearTimeout(pushArmTimer);
  gitPushBtn.classList.remove("armed");
  if (gitState.branch) gitPushBtn.textContent = pushLabel(gitState.branch, gitState.remote, false);
}

/** Primeiro toque arma (mostra destino e URL); segundo, em até 5 s, envia o commit que está na tela. */
function pushPressed() {
  const b = gitState.branch;
  if (gitState.repo === null || gitState.busy || !b || !canPush(b, gitState.remote)) return;
  if (!gitPushBtn.classList.contains("armed")) {
    gitPushBtn.classList.add("armed");
    gitPushBtn.textContent = pushLabel(b, gitState.remote, true);
    gitNote(`Destino: ${gitState.remote?.url ?? ""} · commit ${String(b.oid).slice(0, 7)}. Nunca forçado.`);
    pushArmTimer = window.setTimeout(() => {
      disarmPush();
      gitNote("");
    }, 5000);
    return;
  }
  disarmPush();
  void gitPush(b);
}

/** @param {GitBranch} b */
async function gitPush(b) {
  gitState.busy = true;
  updateGitButtons();
  gitNote("Enviando…");
  try {
    const res = await apiFetch("/api/git/push", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ repo: gitState.repo, branch: b.head, oid: b.oid, remoteUrl: gitState.remote?.url ?? "" }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) gitFail(res, data);
    else gitNote(`Enviado para ${String(data.remote)} (${String(data.ref).replace(/^refs\/heads\//, "")}).`);
  } catch {
    gitNote("Erro de rede: não dá para saber se o envio saiu. Toque em ↻.");
  } finally {
    gitState.busy = false;
    await loadGit();
  }
}

function openTypedRepo() {
  const raw = gitOpenInput.value.trim().replace(/^[`'"(]+|[`'")]+$/g, "");
  gitState.typed = raw || null;
  showGitList();
  void loadGit();
}

gitOpenForm.addEventListener("submit", (ev) => {
  ev.preventDefault();
  openTypedRepo();
});
onPress(gitOpenBtn, openTypedRepo);
onPress(gitCloseBtn, closeGit);
onPress(gitRefreshBtn, () => {
  const d = gitState.diff;
  void loadGit().then(() => {
    if (!d) return;
    const again = gitState.entries.find((x) => x.path === d.entry.path);
    if (again) void showDiff(again, d.staged);
    else showGitList();
  });
});
onPress(gitCommitBtn, () => void gitCommit());
onPress(gitPushBtn, pushPressed);
onPress(gitDiffBackBtn, showGitList);
onPress(gitDiffToggleBtn, () => {
  const d = gitState.diff;
  if (d) void gitStage(d.entry, !d.staged);
});
gitEl.addEventListener("keydown", (ev) => {
  if (ev.key === "Escape") {
    ev.preventDefault();
    if (gitState.diff) showGitList();
    else closeGit();
  }
});
// === fim de git e diff ===

// === Painel de portas (item 6) ===
// Só textContent com dados do Mac. "Abrir" é um link de verdade (o Safari bloqueia janela aberta
// depois de uma espera); "Liberar" pede dois toques porque a porta fica visível na sua tailnet.
const portsEl = /** @type {HTMLElement} */ (document.getElementById("ports"));
const portsRefreshBtn = /** @type {HTMLButtonElement} */ (document.getElementById("ports-refresh"));
const portsCloseBtn = /** @type {HTMLButtonElement} */ (document.getElementById("ports-close"));
const portsListEl = /** @type {HTMLElement} */ (document.getElementById("ports-list"));
const portsNoteEl = /** @type {HTMLElement} */ (document.getElementById("ports-note"));
/** @typedef {import("./ports.js").PortRow} PortRow */
/** @type {{ busy: boolean, othersOpen: boolean, load: number }} */
const portsState = { busy: false, othersOpen: false, load: 0 };
/** @type {number | undefined} */ let shareArmTimer;

/** @param {string} text */
function portsNote(text) {
  portsNoteEl.textContent = text;
}

function openPorts() {
  portsEl.hidden = false;
  activeTab?.term.blur();
  portsNote("");
  portsListEl.replaceChildren();
  void loadPorts();
  void loadMarks();
  portsEl.focus();
}

function closePorts() {
  clearTimeout(shareArmTimer);
  portsEl.hidden = true;
  activeTab?.term.focus();
}

async function loadPorts() {
  const mine = ++portsState.load; // resposta atrasada não pinta por cima da mais nova
  clearTimeout(shareArmTimer);
  try {
    const res = await apiFetch("/api/ports");
    const data = await res.json().catch(() => ({}));
    if (mine !== portsState.load) return;
    if (!res.ok) {
      portsListEl.replaceChildren();
      portsNote(portsErrorMessage(res.status, data?.error));
      return;
    }
    renderPorts(Array.isArray(data.ports) ? data.ports : [], Boolean(data.tailscale));
  } catch {
    if (mine === portsState.load) portsNote("Erro de rede.");
  }
}

/** @param {PortRow[]} rows @param {boolean} tailscale */
function renderPorts(rows, tailscale) {
  const { projects, others } = groupPorts(rows);
  portsListEl.replaceChildren();
  if (projects.length > 0) portsListEl.append(portsUl(projects, tailscale));
  else {
    const p = document.createElement("p");
    p.className = "files-empty";
    p.textContent = "Nenhum projeto seu com porta aberta agora.";
    portsListEl.append(p);
  }
  if (others.length > 0) {
    const d = document.createElement("details");
    d.open = portsState.othersOpen;
    d.addEventListener("toggle", () => (portsState.othersOpen = d.open));
    const s = document.createElement("summary");
    s.textContent = `Outras (${others.length})`;
    d.append(s, portsUl(others, tailscale));
    portsListEl.append(d);
  }
}

/** @param {PortRow[]} rows @param {boolean} tailscale */
function portsUl(rows, tailscale) {
  const ul = document.createElement("ul");
  for (const row of rows) {
    const li = document.createElement("li");
    const what = document.createElement("div");
    what.className = "ports-what";
    const title = document.createElement("strong");
    title.textContent = `${row.port} · ${row.command}`;
    const small = document.createElement("small");
    small.textContent = portDetail(row, Date.now());
    if (row.published?.funnel) small.className = "ports-public";
    what.append(title, small);
    li.append(what);
    const url = portLink(row, location.hostname);
    if (url) {
      const a = document.createElement("a");
      a.className = "ports-act ports-go";
      a.href = url;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      a.textContent = "Abrir";
      a.addEventListener("click", (ev) => { if (openPreview(url)) ev.preventDefault(); });
      li.append(a);
    }
    if (row.share) li.append(portsButton("Fechar", () => void changeShare(row, false)));
    else if (row.reach === "loopback" && !row.published) {
      const b = portsButton("Liberar no Tailscale", () => sharePressed(b, row));
      b.disabled = !tailscale;
      if (!tailscale) b.title = "O Tailscale do Mac não respondeu";
      li.append(b);
    }
    ul.append(li);
  }
  return ul;
}

/**
 * "Marcar na tela" (3.1): no app do iPad o site abre dentro dele, ligado à aba atual. Navegador ou app antigo: segue o link.
 * @param {string} url
 */
function openPreview(url) {
  const channel = g.webkit?.messageHandlers?.termpadPreview;
  if (!channel || !activeTab?.sessionId) return false;
  try {
    channel.postMessage({ url, session: activeTab.sessionId, target: activeTab.name });
  } catch {
    return false;
  }
  closePorts();
  activeTab.term.blur();
  previewAway = true;
  return true;
}

/** Um site ficou na frente do terminal: ao voltar, confere o tamanho de novo. */
let previewAway = false;
const markSender = createMarkSender((path, init) => apiFetch(path, init));

/** O app entrega a imagem marcada. @param {unknown} image @param {Record<string, unknown>} info */
async function sendMark(image, info) {
  if (!token) return { ok: false, message: markError(401) };
  systemTransfers++;
  try {
    return await markSender(image, info);
  } finally {
    systemTransfers--;
  }
}

/** @param {string} label @param {() => void} action */
function portsButton(label, action) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "ports-act";
  b.textContent = label;
  b.addEventListener("click", action); // click (e não onPress): a lista rola com o dedo
  return b;
}

/** Primeiro toque explica e arma por 5 s; o segundo libera. @param {HTMLButtonElement} b @param {PortRow} row */
function sharePressed(b, row) {
  if (portsState.busy) return;
  if (!b.classList.contains("armed")) {
    clearTimeout(shareArmTimer);
    for (const other of portsListEl.querySelectorAll(".armed")) {
      other.classList.remove("armed");
      other.textContent = "Liberar no Tailscale";
    }
    b.classList.add("armed");
    b.textContent = "Confirmar";
    portsNote(shareNotice(row.port));
    shareArmTimer = window.setTimeout(() => {
      b.classList.remove("armed");
      b.textContent = "Liberar no Tailscale";
      portsNote("");
    }, 5000);
    return;
  }
  clearTimeout(shareArmTimer);
  void changeShare(row, true);
}

/** @param {PortRow} row @param {boolean} open */
async function changeShare(row, open) {
  if (portsState.busy) return;
  portsState.busy = true;
  for (const b of portsListEl.querySelectorAll("button")) b.disabled = true;
  portsNote(open ? `Liberando a porta ${row.port}…` : `Fechando a porta ${row.port}…`);
  let note = "Erro de rede. Confira na lista se a porta está liberada.";
  try {
    const res = await apiFetch(`/api/ports/${open ? "share" : "unshare"}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ port: row.port, id: row.id }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) note = portsErrorMessage(res.status, data?.error);
    else if (!open) note = `Porta ${row.port} fechada.`;
    else note = `Porta ${row.port} liberada. Toque em Abrir. Se a página disser que o endereço não é permitido (Vite: allowedHosts), inclua ".ts.net" na configuração do projeto.`;
  } catch {
    // fica a mensagem de rede
  }
  portsState.busy = false;
  await loadPorts();
  portsNote(note);
}

// Telas marcadas sem conclusão (3.1): ficam no computador até a pessoa decidir, mesmo se a energia cair.
const marksListEl = /** @type {HTMLElement} */ (document.getElementById("marks-list"));
const marksState = { busy: false, load: 0 };

async function loadMarks() {
  const mine = ++marksState.load;
  try {
    const res = await apiFetch("/api/marks");
    const data = res.ok ? await res.json() : null;
    if (mine !== marksState.load) return;
    const projects = Array.isArray(data?.projects) ? data.projects : [];
    marksListEl.replaceChildren(...projects.flatMap(marksProject));
    marksListEl.hidden = projects.length === 0;
  } catch {
    // sem rede: a lista de portas já avisa
  }
}

/** @param {{ key: string, name: string, marks: import("./mark.js").MarkRow[] }} project */
function marksProject(project) {
  const pending = pendingMarks(project.marks);
  const head = document.createElement("h3");
  const name = document.createElement("span");
  name.textContent = `Telas marcadas · ${project.name} (${pending.length})`;
  head.append(name);
  if (pending.length > 1) head.append(portsButton("Continuar todas", () => void changeMark({ action: "continue", project: project.key }, "fix")));
  const ul = document.createElement("ul");
  for (const m of pending) {
    const li = document.createElement("li");
    const img = document.createElement("img");
    img.alt = "Tela marcada. Toque para ampliar.";
    img.addEventListener("click", () => img.classList.toggle("open"));
    void markThumb(img, m.id);
    const what = document.createElement("div");
    what.className = "ports-what";
    const title = document.createElement("strong");
    title.textContent = markTitle(m);
    const small = document.createElement("small");
    small.textContent = `${new Date(m.at).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}${m.page ? ` · ${m.page}` : ""}`;
    what.append(title, small);
    const approve = portsButton("Concluir", () => {
      // A última conclusão apaga as imagens do projeto: pede um segundo toque.
      const run = () => void changeMark({ action: "approve", id: m.id, version: m.version });
      if (pending.length > 1) run();
      else armMark(approve, "Concluir e limpar", run);
    });
    const discard = portsButton("Descartar", () => armMark(discard, "Descartar mesmo", () => void changeMark({ action: "discard", id: m.id, version: m.version })));
    li.append(img, what, portsButton("Mandar de novo", () => void changeMark({ action: "resend", id: m.id }, m.mode)), approve, discard);
    ul.append(li);
  }
  return [head, ul];
}

/** <img> não leva a chave: baixa aqui e mostra. @param {HTMLImageElement} img @param {string} id */
async function markThumb(img, id) {
  try {
    const res = await apiFetch(`/api/marks/image?id=${encodeURIComponent(id)}`);
    if (!res.ok) return;
    const reader = new FileReader();
    reader.onload = () => (img.src = String(reader.result));
    reader.readAsDataURL(await res.blob());
  } catch {
    // fica sem miniatura
  }
}

/** Dois toques para o que apaga. @param {HTMLButtonElement} b @param {string} label @param {() => void} run */
function armMark(b, label, run) {
  if (b.classList.contains("armed")) return run();
  const before = b.textContent;
  b.classList.add("armed");
  b.textContent = label;
  window.setTimeout(() => {
    b.classList.remove("armed");
    b.textContent = before;
  }, 5000);
}

/** @param {Record<string, string | number>} body @param {string} [mode] preenchido quando o pedido vai para a IA da aba atual */
async function changeMark(body, mode) {
  if (marksState.busy) return;
  const tab = activeTab;
  if (mode && !tab?.sessionId) return portsNote("Abra uma aba com a IA antes de mandar.");
  marksState.busy = true;
  for (const b of marksListEl.querySelectorAll("button")) b.disabled = true;
  if (mode) portsNote(`Mandando para a aba “${tab?.name}”…`);
  let note = "Erro de rede. A marcação continua guardada no computador.";
  try {
    const res = await apiFetch("/api/marks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(mode ? { ...body, session: tab?.sessionId } : body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) note = markError(res.status, data?.error);
    else if (mode) note = markDone(data?.started === true, mode);
    else note = body.action === "approve" ? "Concluída." : "Descartada.";
  } catch {
    // fica a mensagem de rede
  }
  marksState.busy = false;
  await loadMarks();
  for (const b of marksListEl.querySelectorAll("button")) b.disabled = false;
  portsNote(note);
}

onPress(portsCloseBtn, closePorts);
onPress(portsRefreshBtn, () => {
  if (portsState.busy) return;
  portsNote("");
  void loadPorts();
  void loadMarks();
});
portsEl.addEventListener("keydown", (ev) => {
  if (ev.key === "Escape") {
    ev.preventDefault();
    closePorts();
  }
});
// === fim do painel de portas ===

// === Painel dos agentes (item 9) ===
// O Mac manda { t: "ag" } a cada mudança, para todo aparelho conectado: só tipo do estado e qual IA.
// O painel nunca aprova nada: tocar abre a aba (o pedido de aprovação aparece lá, como sempre).
const agentsEl = /** @type {HTMLElement} */ (document.getElementById("agents"));
const agentsRefreshBtn = /** @type {HTMLButtonElement} */ (document.getElementById("agents-refresh"));
const agentsCloseBtn = /** @type {HTMLButtonElement} */ (document.getElementById("agents-close"));
const agentsListEl = /** @type {HTMLElement} */ (document.getElementById("agents-list"));
const agentsNoteEl = /** @type {HTMLElement} */ (document.getElementById("agents-note"));
const agentsBadgeEl = /** @type {HTMLElement} */ (document.getElementById("agents-badge"));
const agentsBtn = /** @type {HTMLButtonElement} */ (document.getElementById("agents-btn"));
const agentsState = { load: 0 };
/** @type {number | undefined} */ let agentsTicker;

/** @param {import("./agents.js").AgentState} state */
function agentStateLabel(state) {
  return { permission: "Pedindo aprovação", waiting: "Esperando você", done: "Terminou", running: "Rodando" }[state];
}

/**
 * Estado novo do Mac. A pasta só vem pelo GET (lsof custa): a lista do WebSocket mantém a que já havia.
 * @param {unknown} raw @param {boolean} [withFolders]
 */
function updateAgents(raw, withFolders = false) {
  const rows = parseAgentRows(raw, Date.now());
  const old = new Map(agentsById);
  agentsById.clear();
  for (const r of rows) agentsById.set(r.id, withFolders ? r : { ...r, folder: old.get(r.id)?.folder ?? null });
  // O agy informa o estado pelo terminal (sem hook): desliga o palpite já na primeira tarefa ou após Esc.
  for (const t of tabs) if (t.sessionId && agentsById.get(t.sessionId)?.agent === "agy") t.claudeHooks = true;
  // Abas que você está vendo agora contam como vistas.
  if (!document.hidden) markAgentsSeen(visibleTabs(), false);
  const pruned = pruneSeen(agentsSeen, agentsById.keys());
  if (Object.keys(pruned).length !== Object.keys(agentsSeen).length) {
    agentsSeen = pruned;
    store.set(STORE.agentsSeen, JSON.stringify(agentsSeen));
  }
  renderAgentsBadge();
  renderTabs();
  if (!agentsEl.hidden) renderAgents();
  if (awayCard) renderAway();
  syncAwake();
}

/** Você viu estas abas agora ("terminou" sai do selo). @param {Tab[]} seenTabs @param {boolean} [render] */
function markAgentsSeen(seenTabs, render = true) {
  const now = Date.now();
  let changed = false;
  for (const t of seenTabs) {
    if (!t?.sessionId) continue;
    agentsSeen[t.sessionId] = now;
    changed = true;
  }
  if (!changed) return;
  store.set(STORE.agentsSeen, JSON.stringify(agentsSeen));
  if (render) renderAgentsBadge();
}

function renderAgentsBadge() {
  const n = badgeCount([...agentsById.values()], agentsSeen);
  agentsBadgeEl.hidden = n === 0;
  agentsBadgeEl.textContent = n > 9 ? "9+" : String(n);
  agentsBtn.setAttribute("aria-label", n > 0 ? `Painel dos agentes: ${n} pedindo você` : "Painel dos agentes");
}

/** @param {string} text */
function agentsNote(text) {
  agentsNoteEl.textContent = text;
}

function openAgents() {
  agentsEl.hidden = false;
  activeTab?.term.blur();
  agentsNote("");
  renderAgents();
  void loadAgents();
  // "há 2 min" anda sozinho enquanto o painel está aberto.
  clearInterval(agentsTicker);
  agentsTicker = window.setInterval(renderAgents, 5000);
  agentsEl.focus();
}

function closeAgents() {
  clearInterval(agentsTicker);
  agentsTicker = undefined;
  agentsEl.hidden = true;
  activeTab?.term.focus();
}

async function loadAgents() {
  const mine = ++agentsState.load;
  try {
    const res = await apiFetch("/api/agents");
    const data = await res.json().catch(() => null);
    if (mine !== agentsState.load) return;
    if (!res.ok) {
      agentsNote(res.status === 401 ? "Acesso recusado: entre de novo." : "O Mac não respondeu à lista de agentes.");
      return;
    }
    updateAgents(data?.agents, true);
  } catch {
    if (mine === agentsState.load) agentsNote("Erro de rede.");
  }
}

function renderAgents() {
  const now = Date.now();
  const rows = sortAgentRows([...agentsById.values()]);
  agentsListEl.replaceChildren();
  if (rows.length === 0) {
    const p = document.createElement("p");
    p.className = "files-empty";
    p.textContent = "Nenhuma aba aberta no Mac.";
    agentsListEl.append(p);
    return;
  }
  const ul = document.createElement("ul");
  for (const row of rows) {
    const li = document.createElement("li");
    const b = document.createElement("button");
    b.type = "button";
    b.className = `agents-row${needsYou(row, agentsSeen) ? " needs-you" : ""}`;
    const dot = document.createElement("span");
    dot.className = `tab-dot ${dotClass(row.state)}`.trim();
    dot.setAttribute("aria-hidden", "true");
    const what = document.createElement("span");
    what.className = "agents-what";
    const name = document.createElement("strong");
    name.textContent = row.name;
    const small = document.createElement("small");
    small.textContent = rowDetail(row, now);
    what.append(name, small);
    b.append(dot, what);
    if (tabs.some((t) => t.sessionId === row.id)) {
      const here = document.createElement("span");
      here.className = "agents-here";
      here.textContent = "neste aparelho";
      b.append(here);
    }
    b.addEventListener("click", () => openAgentRow(row));
    li.append(b);
    ul.append(li);
  }
  agentsListEl.append(ul);
}

/** Abre a aba da linha: a deste aparelho, ou uma aba nova ligada à sessão do Mac. @param {AgentRow} row */
function openAgentRow(row) {
  closeAgents();
  const existing = tabs.find((t) => t.sessionId === row.id && !t.closing);
  if (existing) activateTab(existing);
  else createTab(row.id, row.name, true);
}

onPress(agentsCloseBtn, closeAgents);
onPress(agentsRefreshBtn, () => {
  agentsNote("");
  void loadAgents();
});
agentsEl.addEventListener("keydown", (ev) => {
  if (ev.key === "Escape") {
    ev.preventDefault();
    closeAgents();
  }
});
// === fim do painel dos agentes ===

// === Responder na aba (item 2, fase D) ===
// Para agentes sem integração: você lê o fim da tela e cada toque manda uma tecla da lista, só para a
// aba do painel e só se a tela ainda for a que você está vendo. Nada é enviado sozinho.
const replyEl = /** @type {HTMLElement} */ (document.getElementById("reply"));
const replyTitleEl = /** @type {HTMLElement} */ (document.getElementById("reply-title"));
const replyScreenEl = /** @type {HTMLElement} */ (document.getElementById("reply-screen"));
const replyNoteEl = /** @type {HTMLElement} */ (document.getElementById("reply-note"));
const replyCloseBtn = /** @type {HTMLButtonElement} */ (document.getElementById("reply-close"));
const replyBtns = /** @type {NodeListOf<HTMLButtonElement>} */ (replyEl.querySelectorAll("[data-reply]"));
const replyState = { tab: /** @type {Tab | null} */ (null), shown: "", quietSince: 0 };
/** @type {number | undefined} */ let replyTicker;

/** Situação de agora, comparando a tela da aba com o trecho mostrado. @param {Tab} tab */
function replyCheck(tab) {
  const current = replySnippet(tab.term.buffer.active, tab.term.rows);
  const block = replyBlock({
    connected: tab.ws?.readyState === WebSocket.OPEN,
    approval: approvals.some((a) => a.tab === tab),
    shown: replyState.shown,
    current,
    quietSince: replyState.quietSince,
    now: Date.now(),
  });
  return { current, block };
}

/** Redesenha o trecho e trava ou solta os botões. */
function renderReply() {
  const tab = replyState.tab;
  // A aba fechou ou você foi para outra: a resposta nunca segue para uma aba diferente.
  if (!tab || tab !== activeTab || tab.closing || !tabs.includes(tab)) return closeReply();
  const { current, block } = replyCheck(tab);
  if (current !== replyState.shown) {
    replyState.shown = current;
    replyState.quietSince = Date.now();
    replyScreenEl.textContent = current;
    replyScreenEl.scrollTop = replyScreenEl.scrollHeight;
  }
  const title = `Responder em ${tab.name}`;
  if (replyTitleEl.textContent !== title) replyTitleEl.textContent = title;
  const note = replyNote(block);
  if (replyNoteEl.textContent !== note) replyNoteEl.textContent = note;
  for (const b of replyBtns) b.disabled = block !== "";
}

function openReply() {
  if (!activeTab) return;
  replyState.tab = activeTab;
  replyState.shown = "";
  replyState.quietSince = Date.now();
  replyScreenEl.textContent = "";
  replyEl.hidden = false;
  activeTab.term.blur();
  renderReply();
  clearInterval(replyTicker);
  replyTicker = window.setInterval(renderReply, 200);
  replyEl.focus();
}

function closeReply() {
  clearInterval(replyTicker);
  replyTicker = undefined;
  replyEl.hidden = true;
  replyState.tab = null;
  activeTab?.term.focus();
}

/** @param {unknown} name */
function pressReply(name) {
  const tab = replyState.tab;
  const key = replyKey(name);
  if (!tab || key === null) return;
  // Confere de novo no toque: a tela pode ter mudado desde o último desenho.
  if (tab !== activeTab || tab.closing || replyCheck(tab).block !== "") return renderReply();
  if (noticeTab === tab) hideNotice();
  send(tab, { t: "i", d: key });
  replyState.quietSince = Date.now(); // espera o efeito aparecer antes da próxima tecla
  renderReply();
}

for (const b of replyBtns) onPress(b, () => pressReply(b.dataset.reply));
onPress(replyCloseBtn, closeReply);
replyEl.addEventListener("keydown", (ev) => {
  if (ev.key === "Escape") {
    ev.preventDefault();
    closeReply();
  }
});
// === fim do responder na aba ===

// === Enquanto você saiu (item 14) ===
// Só informa: tocar numa linha abre a aba. Nunca aprova, digita nem manda nada ao terminal.
const awayEl = /** @type {HTMLElement} */ (document.getElementById("away"));
const awayListEl = /** @type {HTMLElement} */ (document.getElementById("away-list"));
const awayCloseBtn = /** @type {HTMLButtonElement} */ (document.getElementById("away-close"));

/** O app saiu da tela: guarda a hora (a mais antiga ainda não resumida ou não fechada vale). */
function markAway() {
  away.since = leaveMark(away.since, awayCard?.since ?? null, Date.now());
  store.set(STORE.awaySince, String(away.since));
}

function clearAway() {
  away.since = null;
  store.del(STORE.awaySince);
}

/** De volta: pergunta ao Mac o que houve. Sem rede, a hora fica guardada e a próxima conexão tenta de novo. */
async function checkAway() {
  if (away.since === null || away.loading || document.hidden || !token) return;
  const { since, back } = away;
  if (back - since < MIN_AWAY_MS) return clearAway();
  away.loading = true;
  try {
    const res = await apiFetch("/api/agents/history");
    // Mac antigo não tem a rota: sem cartão, sem insistir.
    if (res.status === 404) return clearAway();
    if (!res.ok) return;
    const data = await res.json();
    // Saiu de novo durante a busca: a próxima volta resume tudo.
    if (document.hidden || away.back !== back) return;
    const rows = awayRows(data, since, back, Date.now());
    clearAway();
    awayCard = rows.length > 0 ? { since, rows } : null;
    renderAway();
  } catch {
    // Rede ainda voltando.
  } finally {
    away.loading = false;
    // Saiu e voltou durante a busca: resume agora com a volta nova.
    if (away.back !== back) void checkAway();
  }
}

function renderAway() {
  // Aba que fechou depois não tem mais o que abrir.
  const rows = awayCard?.rows.filter((r) => agentsById.size === 0 || agentsById.has(r.id)) ?? [];
  awayListEl.replaceChildren();
  awayEl.hidden = rows.length === 0;
  if (rows.length === 0) {
    awayCard = null;
    return;
  }
  const ul = document.createElement("ul");
  for (const row of rows) {
    const li = document.createElement("li");
    const b = document.createElement("button");
    b.type = "button";
    b.className = "agents-row";
    const dot = document.createElement("span");
    dot.className = `tab-dot ${dotClass(row.state)}`.trim();
    dot.setAttribute("aria-hidden", "true");
    const what = document.createElement("span");
    what.className = "agents-what";
    const name = document.createElement("strong");
    name.textContent = row.name;
    const small = document.createElement("small");
    small.textContent = awayDetail(row, Date.now());
    what.append(name, small);
    b.append(dot, what);
    b.addEventListener("click", () => {
      closeAway();
      openAgentRow({ id: row.id, name: row.name, agent: row.agent, state: null, since: null, folder: null });
    });
    li.append(b);
    ul.append(li);
  }
  awayListEl.append(ul);
}

function closeAway() {
  awayCard = null;
  renderAway();
}

onPress(awayCloseBtn, closeAway);

/** O aviso de conexão ocupa o mesmo lugar: o cartão desce para baixo dele. */
function syncStatusSpace() {
  const bottom = statusEl.hidden ? 0 : Math.ceil(statusEl.getBoundingClientRect().bottom);
  document.documentElement.style.setProperty("--status-bottom", `${bottom}px`);
}
// Aparecer, sumir e trocar de texto mudam o tamanho do aviso.
if (typeof ResizeObserver === "function") new ResizeObserver(syncStatusSpace).observe(statusEl);
window.addEventListener("resize", syncStatusSpace);
// === fim do enquanto você saiu ===

// === Tela ligada enquanto uma IA trabalha (item 18) ===
// Só segura ou solta a tela deste aparelho: nada vai para o Mac nem para o terminal.
const awakeToggle = /** @type {HTMLInputElement} */ (document.getElementById("awake-toggle"));
const awakeNoteEl = /** @type {HTMLElement} */ (document.getElementById("awake-note"));
const awakeHow = awakeMode({
  isNativeApp,
  hasChannel: Boolean(g.webkit?.messageHandlers?.termpadAwake),
  secureContext: window.isSecureContext,
  hasWakeLock: "wakeLock" in navigator,
});
const awake = { on: store.get(STORE.awake) === "1", lastInput: Date.now() };
/** @param {boolean} on */
const tellAppAwake = (on) => g.webkit.messageHandlers.termpadAwake.postMessage({ on });
const screenKeeper = createScreenKeeper(async () => {
  if (awakeHow !== "native") return navigator.wakeLock.request("screen");
  tellAppAwake(true);
  return { release: () => tellAppAwake(false), renew: () => tellAppAwake(true) };
}, renderAwake);

function currentAwakeReason() {
  return awakeReason({
    on: awake.on,
    mode: awakeHow,
    visible: document.visibilityState === "visible",
    connected: tabs.some((t) => t.ws?.readyState === WebSocket.OPEN),
    states: [...agentsById.values()].map((r) => r.state),
    lastInput: awake.lastInput,
    now: Date.now(),
  });
}

function renderAwake() {
  const text = awakeNote(currentAwakeReason(), awakeHow, screenKeeper);
  if (awakeNoteEl.textContent !== text) awakeNoteEl.textContent = text;
}

/** Confere se a tela deve ficar ligada. @param {boolean} [gesture] veio de um toque ou tecla */
function syncAwake(gesture = false) {
  void screenKeeper.set(currentAwakeReason() === "keep", gesture && awake.on);
  renderAwake();
}

awakeToggle.checked = awake.on && (awakeHow === "native" || awakeHow === "web");
awakeToggle.disabled = awakeHow !== "native" && awakeHow !== "web";
awakeToggle.addEventListener("change", () => {
  awake.on = awakeToggle.checked;
  awake.lastInput = Date.now();
  if (awake.on) store.set(STORE.awake, "1");
  else store.del(STORE.awake);
  syncAwake(true);
});
// Toque ou tecla reinicia os 30 min. Só refaz a conta quando pode mudar algo: digitar não fica mais lento.
for (const type of ["pointerup", "keydown", "wheel", "input"]) {
  window.addEventListener(type, () => {
    const now = Date.now();
    const wasIdle = now - awake.lastInput >= AWAKE_IDLE_MS;
    awake.lastInput = now;
    if (awake.on && (wasIdle || !screenKeeper.authorized || screenKeeper.refused)) syncAwake(true);
  }, { capture: true, passive: true });
}
window.setInterval(() => { if (awake.on) syncAwake(); }, AWAKE_TICK_MS);
renderAwake();
// === fim da tela ligada ===

// === Blocos de comando (item 7) ===
const blocksEl = /** @type {HTMLElement} */ (document.getElementById("blocks"));
const blocksCloseBtn = /** @type {HTMLButtonElement} */ (document.getElementById("blocks-close"));
const blocksListEl = /** @type {HTMLElement} */ (document.getElementById("blocks-list"));
const blocksNoteEl = /** @type {HTMLElement} */ (document.getElementById("blocks-note"));
/** Mostra no máximo isto no painel (a aba guarda até MAX_BLOCKS). */
const BLOCKS_SHOWN = 200;
/** @type {WeakMap<object, { el: HTMLElement | null }>} */
const blockDecos = new WeakMap();
let blocksRenderQueued = false;

/**
 * Um marcador OSC 133 chegou na saída. Sem a chave da sessão, nada acontece. Com ela, só o card
 * e a faixa mudam: nenhum comando roda, nada é digitado, copiado ou aberto.
 * @param {Tab} tab @param {string} data
 */
function onBlockMark(tab, data) {
  const mark = parseMark(data, tab.blocksKey);
  if (!mark) return;
  tab.blocksSeen = true;
  const alt = tab.term.buffer.active.type === "alternate";
  const ref = alt || mark.kind === "B" ? null : (tab.term.registerMarker(0) ?? null);
  const { changed, discard } = tab.blocks.handle(mark, { alt, ref });
  for (const r of discard) r.dispose?.();
  if (changed) paintBlockMark(tab, changed);
  if (!blocksEl.hidden && tab === activeTab) queueBlocksRender();
}

/** Faixa colorida na margem do prompt do comando. @param {Tab} tab @param {any} b */
function paintBlockMark(tab, b) {
  const marker = b.prompt ?? b.out;
  if (!marker || marker.isDisposed) return;
  let deco = blockDecos.get(b);
  if (!deco) {
    /** @type {{ el: HTMLElement | null }} */
    const d = { el: null };
    let made;
    try {
      made = tab.term.registerDecoration({ marker, x: 0, width: 1, height: 1 });
    } catch (err) {
      console.warn("blocos: faixa não desenhada", err); // o card no painel continua
      made = undefined;
    }
    if (!made) return;
    made.onRender((/** @type {HTMLElement} */ el) => {
      d.el = el;
      toneBlockMark(el, b);
    });
    blockDecos.set(b, d);
    deco = d;
  }
  if (deco.el) toneBlockMark(deco.el, b);
}

/**
 * Cor da faixa. classList (nunca className =): a classe `xterm-decoration` é do xterm e é ela que
 * posiciona a faixa na linha certa.
 * @param {HTMLElement} el @param {any} b
 */
function toneBlockMark(el, b) {
  el.classList.remove("block-ok", "block-fail", "block-running", "block-unknown");
  el.classList.add("block-mark", `block-${blockTone(b)}`);
}

function queueBlocksRender() {
  if (blocksRenderQueued) return;
  blocksRenderQueued = true;
  requestAnimationFrame(() => {
    blocksRenderQueued = false;
    if (!blocksEl.hidden) renderBlocks();
  });
}

/** @param {string} text */
function blocksNote(text) {
  blocksNoteEl.textContent = text;
}

function openBlocks() {
  blocksEl.hidden = false;
  activeTab?.term.blur();
  blocksNote("");
  renderBlocks();
  blocksEl.focus();
}

function closeBlocks() {
  blocksEl.hidden = true;
  activeTab?.term.focus();
}

function renderBlocks() {
  const tab = activeTab;
  blocksListEl.replaceChildren();
  const list = tab ? tab.blocks.blocks.slice(-BLOCKS_SHOWN).reverse() : [];
  if (!tab || list.length === 0) {
    const p = document.createElement("p");
    p.className = "files-empty";
    p.textContent = emptyBlocksMessage(Boolean(tab?.blocksSeen));
    blocksListEl.append(p);
    return;
  }
  const ul = document.createElement("ul");
  for (const b of list) {
    const li = document.createElement("li");
    li.className = `block-${blockTone(b)}`;
    const go = document.createElement("button");
    go.type = "button";
    go.className = "blocks-go";
    const cmd = document.createElement("strong");
    cmd.textContent = displayCmd(b.cmd) || "(comando)";
    const small = document.createElement("small");
    small.textContent = blockSummary(b);
    go.append(cmd, small);
    go.addEventListener("click", () => goToBlock(tab, b)); // click: a lista rola com o dedo
    li.append(go, blocksButton("Copiar comando", () => void copyBlockText(b.cmd, "comando")));
    li.append(blocksButton("Copiar saída", () => void copyBlockOutput(tab, b)));
    ul.append(li);
  }
  blocksListEl.append(ul);
}

/** @param {string} label @param {() => void} action */
function blocksButton(label, action) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "blocks-act";
  b.textContent = label;
  b.addEventListener("click", action);
  return b;
}

/** @param {any} marker */
const markerLine = (marker) => (marker && !marker.isDisposed && marker.line >= 0 ? marker.line : -1);

/** Rola a tela até o comando (só rola; não digita nada). @param {Tab} tab @param {any} b */
function goToBlock(tab, b) {
  const line = markerLine(b.prompt) >= 0 ? markerLine(b.prompt) : markerLine(b.out);
  if (line < 0) {
    blocksNote("Esse comando já saiu da memória da tela.");
    return;
  }
  closeBlocks();
  tab.term.scrollToLine(line);
}

/**
 * Copia SÓ quando chamado de um toque num botão. Em http (endereço do Tailscale) não há
 * navigator.clipboard: usa o campo temporário, sem nenhum await antes (o Safari exige o gesto).
 * @param {string} text @param {string} what
 */
async function copyBlockText(text, what) {
  const done = `${what === "comando" ? "Comando copiado" : "Saída copiada"}.`;
  if (copyMethod({ secure: window.isSecureContext, hasClipboardApi: Boolean(navigator.clipboard?.writeText) }) === "fallback") {
    blocksNote(copyWithTextarea(text) ? done : "O iPad não deixou copiar.");
    return;
  }
  try {
    await navigator.clipboard.writeText(text);
    blocksNote(done);
  } catch {
    blocksNote("O iPad não deixou copiar.");
  }
}

/** Campo invisível, só leitura (não abre o teclado), selecionado e copiado na hora. @param {string} text @param {HTMLElement} [host] painel aberto */
function copyWithTextarea(text, host = blocksEl) {
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "");
  ta.setAttribute("aria-hidden", "true");
  ta.style.position = "fixed";
  ta.style.top = "0";
  ta.style.left = "0";
  ta.style.opacity = "0";
  ta.style.fontSize = "16px"; // menor que isso o Safari dá zoom ao focar
  host.append(ta);
  let ok = false;
  try {
    ta.focus({ preventScroll: true });
    ta.select();
    ta.setSelectionRange(0, text.length);
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  } finally {
    ta.remove();
    host.focus({ preventScroll: true }); // Esc continua fechando o painel
  }
  return ok;
}

/** Saída = linhas entre o começo da saída (C) e o fim do comando (D). @param {Tab} tab @param {any} b */
async function copyBlockOutput(tab, b) {
  const start = markerLine(b.out);
  if (start < 0) {
    blocksNote("Essa saída já saiu da memória da tela.");
    return;
  }
  const buffer = tab.term.buffer.normal;
  const endLine = markerLine(b.end);
  const end = endLine >= 0 ? endLine : buffer.length;
  await copyBlockText(textBetween(buffer, start, end), "saída");
}

onPress(blocksCloseBtn, closeBlocks);
blocksEl.addEventListener("keydown", (ev) => {
  if (ev.key === "Escape") {
    ev.preventDefault();
    closeBlocks();
  }
});
// === fim dos blocos de comando ===

// === Link inteiro (roteiro 2.6, item 6) ===
// O link fica só na tela: não vai para o servidor, para o registro nem para o armazenamento.
// Nada é copiado nem aberto sem o toque no botão.
const linkPanelEl = /** @type {HTMLElement} */ (document.getElementById("link-panel"));
const linkUrlEl = /** @type {HTMLElement} */ (linkPanelEl.querySelector(".link-url"));
const linkNoteEl = /** @type {HTMLElement} */ (linkPanelEl.querySelector(".link-note"));
const linkStatusEl = /** @type {HTMLElement} */ (linkPanelEl.querySelector(".link-status"));
let linkPanelUri = "";

/**
 * Links desta linha que o addon não resolve sozinho: os de várias linhas, os de login local e os de
 * linha quebrada pelo terminal. @param {any} term @param {number} y linha do buffer, a partir de 0
 */
function wrappedLinks(term, y) {
  const buffer = term.buffer.active;
  const line = buffer.getLine(y);
  if (!line) return [];
  const rows = [{ text: rowText(line), wrapped: line.isWrapped }];
  let row = 0;
  for (const step of [-1, 1]) {
    for (let i = 1; i <= MAX_LINK_ROWS; i++) {
      const other = buffer.getLine(y + step * i);
      const text = other ? rowText(other) : "";
      if (!other || !text) break; // linha vazia: nenhum link passa por ela
      const item = { text, wrapped: other.isWrapped };
      if (step < 0) {
        rows.unshift(item);
        row++;
      } else rows.push(item);
    }
  }
  const more = rows.length - row > MAX_LINK_ROWS && Boolean(buffer.getLine(y + MAX_LINK_ROWS + 1)?.translateToString(true).trim());
  const joined = Boolean(rows[row]?.wrapped || rows[row + 1]?.wrapped);
  return linksOnRow(rows, row, term.cols)
    .map((l) => ({ ...l, link: doubtIfCut(l.link, rows.length - 1, more) }))
    .map((l) => ({ ...l, panel: l.link.doubtful || l.link.start.row !== l.link.end.row }))
    .filter((l) => l.panel || joined || isLocalLogin(l.link.uri));
}

/**
 * Toque num link do terminal: abre direto, ou mostra o painel.
 * @param {any} term @param {MouseEvent} ev @param {string} uri
 * @param {{ panel: boolean, doubtful: boolean }} [how]
 */
function activateLink(term, ev, uri, how = { panel: false, doubtful: false }) {
  if (ev.button !== 0 || term.hasSelection()) return; // botão direito, ou arrasto para selecionar
  if (how.panel || isLocalLogin(uri)) openLinkPanel(uri, how.doubtful);
  else openLink(uri);
}

/** @param {string} uri */
function openLink(uri) {
  const safe = resolveClickableUrl(uri, location.hostname);
  if (safe) window.open(safe, "_blank", "noopener,noreferrer");
}

/** @param {string} uri @param {boolean} doubtful */
function openLinkPanel(uri, doubtful) {
  if (!resolveClickableUrl(uri)) return; // só http e https
  linkPanelUri = uri;
  linkUrlEl.textContent = uri;
  const notes = [];
  if (isLocalLogin(uri)) notes.push("Termine este login no navegador do computador.");
  if (doubtful) notes.push("Confira se o link está completo: não dá para ter certeza de onde ele termina.");
  linkNoteEl.textContent = notes.join("\n");
  linkNoteEl.hidden = notes.length === 0;
  linkStatusEl.textContent = "";
  hideTouchCopy();
  linkPanelEl.hidden = false;
  linkUrlEl.scrollTop = 0;
  activeTab?.term.blur();
  linkPanelEl.focus();
}

function closeLinkPanel() {
  if (linkPanelEl.hidden) return;
  linkPanelEl.hidden = true;
  linkPanelUri = "";
  linkUrlEl.textContent = "";
  if (activeTab) wakeLinks(activeTab.pane);
  activeTab?.term.focus();
}

/**
 * O xterm só procura link quando o ponteiro muda de célula, e o painel por cima fez ele esquecer o atual: tocar
 * de novo no mesmo ponto não faria nada. Dois movimentos resolvem; sem `bubbles`, não chegam ao programa da aba.
 * @param {HTMLElement} pane
 */
function wakeLinks(pane) {
  const screen = pane.querySelector(".xterm-screen");
  if (!screen) return;
  const r = screen.getBoundingClientRect();
  for (const [clientX, clientY] of [[r.left + 1, r.top + 1], [r.right - 1, r.bottom - 1]]) {
    screen.dispatchEvent(new MouseEvent("mousemove", { clientX, clientY, bubbles: false }));
  }
}

/** Sem nenhum await antes do campo temporário: em http o Safari exige o gesto. */
async function copyLink() {
  const uri = linkPanelUri;
  if (!uri) return;
  let ok = sendCopyToApp(uri);
  if (!ok && copyMethod({ secure: window.isSecureContext, hasClipboardApi: Boolean(navigator.clipboard?.writeText) }) === "fallback") {
    ok = copyWithTextarea(uri, linkPanelEl);
  } else if (!ok) {
    ok = await navigator.clipboard.writeText(uri).then(() => true, () => false);
  }
  if (linkPanelUri === uri) linkStatusEl.textContent = ok ? "Link copiado." : "O iPad não deixou copiar. Segure o dedo no link para selecionar.";
}

const LINK_ACTIONS = {
  copy: () => void copyLink(),
  open: () => {
    openLink(linkPanelUri);
    closeLinkPanel();
  },
  close: closeLinkPanel,
};
for (const btn of /** @type {NodeListOf<HTMLButtonElement>} */ (linkPanelEl.querySelectorAll("[data-link]"))) {
  let pressed = false;
  btn.addEventListener("pointerdown", () => { pressed = true; });
  btn.addEventListener("click", (ev) => {
    // O toque que abriu o painel ainda pode soltar um click em cima do botão: só vale o que começou nele.
    const own = pressed || ev.detail === 0; // detail 0 = teclado
    pressed = false;
    if (own) LINK_ACTIONS[/** @type {keyof typeof LINK_ACTIONS} */ (btn.dataset.link)]();
  });
}

// Na captura: tocar num botão no Safari não dá foco a ele, e o Esc precisa fechar assim mesmo.
document.addEventListener("keydown", (ev) => {
  if (linkPanelEl.hidden) return;
  const target = /** @type {Element} */ (ev.target);
  const dialog = target.closest?.('[role="dialog"], [role="alertdialog"]');
  if (dialog && dialog !== linkPanelEl) return; // a aprovação aparece por cima e cuida das próprias teclas
  ev.stopPropagation(); // nada vai para o terminal nem para os atalhos de abas
  if (ev.key === "Escape") {
    ev.preventDefault();
    closeLinkPanel();
  } else if (ev.key === "Tab") {
    ev.preventDefault();
    const stops = /** @type {HTMLElement[]} */ ([...linkPanelEl.querySelectorAll("[data-link]")]);
    const at = stops.indexOf(/** @type {HTMLElement} */ (document.activeElement));
    const to = at < 0 ? (ev.shiftKey ? stops.length - 1 : 0) : (at + (ev.shiftKey ? -1 : 1) + stops.length) % stops.length;
    stops[to]?.focus();
  } else if (!linkPanelEl.contains(target) && !ev.metaKey) {
    ev.preventDefault(); // o foco escapou: a letra não pode virar texto no terminal
    linkPanelEl.focus();
  }
}, true);
// Colar com o painel aberto também não chega ao terminal.
document.addEventListener("paste", (ev) => {
  if (linkPanelEl.hidden || (ev.target instanceof Element && ev.target.closest("#approval"))) return;
  ev.preventDefault();
  ev.stopImmediatePropagation();
}, true);
// === fim do link inteiro ===

// === Paleta de comandos e workspaces (item 8) ===
// Nada roda sozinho: cada item só age com Enter ou toque. Restaurar workspace só abre abas novas
// nas pastas guardadas (o Mac confere a pasta); nunca fecha abas nem digita comandos.
const paletteEl = /** @type {HTMLElement} */ (document.getElementById("palette"));
const paletteForm = /** @type {HTMLFormElement} */ (document.getElementById("palette-form"));
const paletteInput = /** @type {HTMLInputElement} */ (document.getElementById("palette-input"));
const palettePrompt = /** @type {HTMLElement} */ (document.getElementById("palette-prompt"));
const paletteListEl = /** @type {HTMLElement} */ (document.getElementById("palette-list"));
const paletteNoteEl = /** @type {HTMLElement} */ (document.getElementById("palette-note"));
const paletteCloseBtn = /** @type {HTMLButtonElement} */ (document.getElementById("palette-close"));
const paletteBtn = /** @type {HTMLButtonElement} */ (document.getElementById("palette-btn"));
const PALETTE_PLACEHOLDER = paletteInput.placeholder;

/** Quantas abas o Mac aceita (vem no GET /api/sessions). */
let macMaxSessions = DEFAULT_MAX_SESSIONS;
/** @type {import("./workspaces.js").Workspace[]} */
let workspaces = [];
/** @type {import("./palette.js").PaletteItem[]} */
let paletteResults = [];
let paletteSel = -1;
/**
 * null = buscando; save = pedindo o nome (e, com pares, "Salvar todos os pares?": `pick` null = a
 * pergunta, Set = as caixinhas marcadas); delete e redeploy = confirmando.
 * @typedef {{ kind: "save"; units: ReturnType<typeof saveUnits>; pick: Set<string> | null }} PaletteSaveMode
 * @type {null | PaletteSaveMode | { kind: "delete"; name: string } | { kind: "redeploy" }}
 */
let paletteMode = null;
let paletteBusy = false;
let redeployBusy = false;
const updateAllUI = createUpdateAllUI(apiFetch);

/** Linhas da pergunta/caixinhas na tela agora (Enter roda a selecionada). @type {Array<{ run: () => void }>} */
let saveChoiceRows = [];

/** @param {string} text */
function paletteNote(text) {
  paletteNoteEl.textContent = text;
}

function openPalette() {
  if (!paletteEl.hidden) return;
  paletteEl.hidden = false;
  // Foco primeiro, ainda dentro do toque: no iPad o teclado virtual só abre assim.
  paletteInput.focus();
  setPaletteMode(null);
  paletteNote("");
  relayout();
  void loadWorkspaces();
}

function closePalette() {
  if (paletteEl.hidden) return;
  paletteEl.hidden = true;
  setPaletteMode(null);
  activeTab?.term.focus();
}

/** @param {typeof paletteMode} mode */
function setPaletteMode(mode) {
  paletteMode = mode;
  paletteInput.value = "";
  paletteInput.readOnly = mode?.kind === "delete" || mode?.kind === "redeploy";
  palettePrompt.hidden = mode === null;
  if (mode === null) {
    palettePrompt.textContent = "";
    paletteInput.placeholder = PALETTE_PLACEHOLDER;
  } else if (mode.kind === "save") {
    paletteSel = 0;
    const n = Math.min(tabs.length, 9);
    const withPairs = mode.units.some((u) => u.indices.length === 2);
    palettePrompt.textContent = withPairs
      ? `Salvar ${n === 1 ? "a aba aberta" : `as ${n} abas abertas`} (pastas e pares; nenhum comando). Nome do workspace — e salvar todos os pares?`
      : `Salvar ${n === 1 ? "a aba aberta" : `as ${n} abas abertas`} (pastas; nenhum comando). Nome do workspace:`;
    paletteInput.placeholder = "ex.: termpad";
  } else if (mode.kind === "redeploy") {
    palettePrompt.textContent = REDEPLOY_PROMPT;
    paletteInput.placeholder = "";
  } else {
    palettePrompt.textContent = `Apagar o workspace "${mode.name}"? Enter apaga, Esc cancela.`;
    paletteInput.placeholder = "";
  }
  renderPalette();
}

async function loadWorkspaces() {
  try {
    const res = await apiFetch("/api/workspaces");
    if (!res.ok) return;
    const data = await res.json();
    workspaces = parseWorkspaceList(data);
    if (data?.unreadable) paletteNote(workspaceErrorMessage(409, "unreadable"));
    if (!paletteEl.hidden && paletteMode === null) renderPalette();
  } catch {}
}

function renderPalette() {
  paletteListEl.replaceChildren();
  if (paletteMode?.kind === "save" && paletteMode.units.some((u) => u.indices.length === 2)) {
    renderSaveChoices(paletteMode);
    return;
  }
  if (paletteMode !== null) {
    paletteResults = [];
    paletteSel = -1;
    if (paletteMode.kind === "redeploy") {
      const li = document.createElement("li");
      li.role = "option";
      li.textContent = "Reinstalar agora";
      onPress(li, () => void requestRedeploy());
      paletteListEl.append(li);
    }
    return;
  }
  const items = buildPaletteItems({
    tabs: tabs.map((t) => ({ name: t.name, active: t === activeTab })),
    snippets,
    workspaces,
    functionKeys: FUNCTION_KEYS.length,
    themes: THEMES.map((t) => ({ id: t.id, label: t.label, active: t.id === currentTheme.id })),
  });
  paletteResults = filterPalette(items, paletteInput.value);
  paletteSel = paletteResults.length ? 0 : -1;
  paletteResults.forEach((item, i) => {
    const li = document.createElement("li");
    li.role = "option";
    li.id = `palette-opt-${i}`;
    li.className = `palette-group-${item.group}`;
    const label = document.createElement("span");
    label.className = "palette-label";
    label.textContent = item.label;
    const hint = document.createElement("span");
    hint.className = "palette-hint";
    hint.textContent = item.hint;
    li.append(label, hint);
    li.addEventListener("pointerdown", (ev) => {
      ev.preventDefault();
      void runPaletteItem(item.id);
    });
    paletteListEl.append(li);
  });
  syncPaletteSelection();
}

/**
 * Item 8b: ao salvar com pares, "Salvar todos os pares?" (Sim já marcado: Enter salva tudo) ou,
 * no Não, uma caixinha por par e por aba solta, todas marcadas. Só textContent.
 * @param {PaletteSaveMode} mode
 */
function renderSaveChoices(mode) {
  /** @type {Array<{ label: string; hint: string; checked?: boolean; run: () => void }>} */
  const rows = mode.pick === null
    ? [
        { label: "Sim — salvar todos os pares", hint: "Enter", run: () => void saveWorkspace(paletteInput.value) },
        { label: "Não — escolher o que salvar", hint: "abas e pares", run: () => startSavePick(mode) },
      ]
    : [
        { label: "Salvar os marcados", hint: "Enter", run: () => void saveWorkspace(paletteInput.value) },
        ...mode.units.map((u) => ({
          label: u.label,
          hint: u.indices.length === 2 ? "par" : "aba solta",
          checked: /** @type {Set<string>} */ (mode.pick).has(u.key),
          run: () => toggleSavePick(mode, u.key),
        })),
      ];
  paletteResults = [];
  if (paletteSel < 0 || paletteSel >= rows.length) paletteSel = 0;
  rows.forEach((row, i) => {
    const li = document.createElement("li");
    li.role = "option";
    li.id = `palette-opt-${i}`;
    li.className = "palette-save-choice";
    const label = document.createElement("span");
    label.className = "palette-label";
    label.textContent = row.checked === undefined ? row.label : `${row.checked ? "☑" : "☐"} ${row.label}`;
    if (row.checked !== undefined) li.setAttribute("aria-checked", String(row.checked));
    const hint = document.createElement("span");
    hint.className = "palette-hint";
    hint.textContent = row.hint;
    li.append(label, hint);
    li.addEventListener("pointerdown", (ev) => {
      ev.preventDefault();
      // Tocar numa caixinha marca/desmarca e devolve a seleção a "Salvar os marcados" (Enter salva).
      paletteSel = row.checked === undefined ? i : 0;
      row.run();
    });
    paletteListEl.append(li);
  });
  saveChoiceRows = rows;
  syncPaletteSelection();
}


/** "Não": todas as caixinhas marcadas; o nome digitado continua no campo. @param {PaletteSaveMode} mode */
function startSavePick(mode) {
  mode.pick = new Set(mode.units.map((u) => u.key));
  paletteSel = 0;
  renderPalette();
  paletteInput.focus();
}

/** @param {PaletteSaveMode} mode @param {string} key */
function toggleSavePick(mode, key) {
  if (!mode.pick) return;
  if (mode.pick.has(key)) mode.pick.delete(key);
  else mode.pick.add(key);
  renderPalette();
  paletteInput.focus();
}

function syncPaletteSelection() {
  const lis = paletteListEl.children;
  for (let i = 0; i < lis.length; i++) lis[i].setAttribute("aria-selected", String(i === paletteSel));
  if (paletteSel >= 0) {
    paletteInput.setAttribute("aria-activedescendant", `palette-opt-${paletteSel}`);
    lis[paletteSel]?.scrollIntoView({ block: "nearest" });
  } else {
    paletteInput.removeAttribute("aria-activedescendant");
  }
}

/** Executa o item escolhido (Enter ou toque). @param {string} id */
async function runPaletteItem(id) {
  if (id === "action:ws-save") {
    setPaletteMode({ kind: "save", units: saveUnits(tabs.map((t) => t.name), pairsToIndices(pairs, tabs, 9)), pick: null });
    return;
  }
  if (id === "action:update-all") {
    closePalette();
    void updateAllUI.request();
    return;
  }
  if (id === "action:redeploy") {
    setPaletteMode({ kind: "redeploy" });
    return;
  }
  if (id.startsWith("ws-delete:")) {
    setPaletteMode({ kind: "delete", name: id.slice("ws-delete:".length) });
    return;
  }
  closePalette();
  if (id.startsWith("tab:")) {
    const target = tabs[Number(id.slice(4))];
    if (target) activateTab(target);
    return;
  }
  if (id.startsWith("snippet:")) {
    const s = snippets[Number(id.slice(8))];
    if (s && activeTab) send(activeTab, { t: "i", d: s.cmd });
    return;
  }
  if (id.startsWith("ws-open:")) {
    await restoreWorkspace(id.slice("ws-open:".length));
    return;
  }
  if (id.startsWith("fkey:")) {
    const seq = FUNCTION_KEYS[Number(id.slice(5)) - 1];
    if (seq && activeTab) sendInput(activeTab, seq);
    return;
  }
  if (id.startsWith("theme:")) {
    applyTheme(resolveTheme(id.slice("theme:".length)), true);
    return;
  }
  switch (id) {
    case "action:new-tab": createTab(null, null, true); break;
    case "action:close-tab": if (activeTab) void closeTab(activeTab); break;
    case "action:split": toggleSplit(); break;
    case "action:find": openSearch(); break;
    case "action:rename": if (activeTab) openRename(activeTab); break;
    case "action:files": openFiles(); break;
    case "action:git": openGit(); break;
    case "action:ports": openPorts(); break;
    case "action:blocks": openBlocks(); break;
    case "action:agents": openAgents(); break;
    case "action:reply": openReply(); break;
    case "action:snippets":
      snippetsPanel.hidden = false;
      snippetsBtn.classList.add("on");
      renderSnippets();
      relayout();
      break;
    case "action:upload": uploadInput.click(); break;
    case "action:download":
      downloadModal.hidden = false;
      downloadPathInput.focus();
      downloadPathInput.select();
      break;
    case "action:theme": openThemes(); break;
    case "action:font-inc": applyFontSize(currentFontSize + 1, true); break;
    case "action:font-dec": applyFontSize(currentFontSize - 1, true); break;
  }
}

/** Pede ao Mac e acompanha até o fim; o resultado aparece na paleta ou, se ela fechou, na barra. */
async function requestRedeploy() {
  if (redeployBusy) return paletteNote("Uma reinstalação já está em andamento…");
  redeployBusy = true;
  /** @param {string} text */
  const say = (text) => {
    if (!paletteEl.hidden) return paletteNote(text);
    setStatus(text, true);
    setTimeout(syncStatus, 8000);
  };
  try {
    const res = await apiFetch("/api/redeploy", { method: "POST" });
    say(redeployStartMessage(res.status, await res.json().catch(() => null)));
    if (res.status !== 202 && res.status !== 409) return;
    paletteListEl.replaceChildren();
    const giveUp = Date.now() + REDEPLOY_GIVE_UP_MS;
    while (Date.now() < giveUp) {
      await new Promise((r) => setTimeout(r, REDEPLOY_POLL_MS));
      const st = await apiFetch("/api/redeploy/status").then((r) => (r.ok ? r.json() : null)).catch(() => null);
      const done = redeployDone(st);
      if (done) return say(done.text);
    }
    say("O Mac não terminou a tempo. Veja ~/.termpad/deploy.log.");
  } catch {
    say(redeployStartMessage(0));
  } finally {
    redeployBusy = false;
  }
}

/** @param {string} name */
async function saveWorkspace(name) {
  if (paletteBusy) return;
  if (!name.trim()) {
    paletteNote("Dê um nome ao workspace.");
    return;
  }
  // Sim = tudo; Não = só os pares e abas soltas marcados (renumerados na ordem da barra).
  const pick = paletteMode?.kind === "save" ? paletteMode.pick : null;
  const chosen = selectForSave(tabs, activeTab ? tabs.indexOf(activeTab) : 0, pairsToIndices(pairs, tabs, 9), pick);
  if (!chosen) {
    paletteNote("Marque pelo menos uma aba ou par.");
    return;
  }
  const body = buildSaveRequest(
    name,
    chosen.tabs.map((t) => ({ sessionId: t.sessionId, name: t.name })),
    chosen.active,
    chosen.pairs,
  );
  paletteBusy = true;
  try {
    const res = await apiFetch("/api/workspaces", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      paletteNote(workspaceErrorMessage(res.status, data?.error));
      return;
    }
    workspaces = parseWorkspaceList(data);
    closePalette();
    const skipped = pick ? ` (${chosen.tabs.length} de ${tabs.length} abas)` : tabs.length > 9 ? ` (só as 9 primeiras de ${tabs.length} abas)` : "";
    flashStatus(`Workspace "${data?.workspace?.name ?? body.name}" salvo${skipped}.`);
  } catch {
    paletteNote(workspaceErrorMessage(0, undefined));
  } finally {
    paletteBusy = false;
  }
}

/** @param {string} name */
async function deleteWorkspace(name) {
  if (paletteBusy) return;
  paletteBusy = true;
  try {
    const res = await apiFetch(`/api/workspaces?name=${encodeURIComponent(name)}`, { method: "DELETE" });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      paletteNote(workspaceErrorMessage(res.status, data?.error));
      return;
    }
    workspaces = parseWorkspaceList(data);
    setPaletteMode(null);
    paletteNote(`Workspace "${name}" apagado.`);
  } catch {
    paletteNote(workspaceErrorMessage(0, undefined));
  } finally {
    paletteBusy = false;
  }
}

/** Abre as abas do workspace ao lado das atuais. @param {string} name */
async function restoreWorkspace(name) {
  await loadWorkspaces();
  const ws = workspaces.find((w) => w.name === name);
  if (!ws) {
    flashStatus(workspaceErrorMessage(404, "not_found"));
    return;
  }
  const plan = planRestore(ws, tabs.length, macMaxSessions);
  if (plan.open.length === 0) {
    flashStatus(`Sem vaga para abrir "${ws.name}": o Mac aceita ${macMaxSessions} abas. Feche algumas e tente de novo.`);
    return;
  }
  /** @type {Map<number, Tab>} */
  const opened = new Map();
  for (const t of plan.open) {
    // Nome automático ("zsh 1") fica com o número livre que o Mac der: não repete o de uma aba aberta.
    const keep = restoredTabName(t.name);
    opened.set(t.index, createTab(null, keep, false, { cwd: t.dir, rename: keep }));
  }
  const first = opened.get(plan.activeIndex) ?? opened.values().next().value;
  if (first) activateTab(first);
  // Os pares salvos voltam junto com as abas; a ativa restaurada sem par ocupa a tela toda
  // (os pares das abas que já estavam abertas continuam guardados).
  pairs = appendPairs(pairs, pairsFromIndices(plan.pairs, (i) => opened.get(i)));
  syncSplitPanes();
  fitActiveTab();
  renderTabs();
  flashStatus(
    plan.skipped > 0
      ? `Workspace "${ws.name}": ${plan.open.length} abas abertas, ${plan.skipped} ficaram de fora (limite de ${macMaxSessions} abas no Mac).`
      : `Workspace "${ws.name}" aberto (nenhum comando foi executado).`,
  );
}

paletteInput.addEventListener("input", () => {
  if (paletteMode === null) renderPalette();
  else paletteNote("");
});
paletteInput.addEventListener("keydown", (ev) => {
  if (ev.key === "Escape") {
    ev.preventDefault();
    if (paletteMode !== null) setPaletteMode(null);
    else closePalette();
  } else if ((ev.key === "ArrowDown" || ev.key === "ArrowUp") && paletteMode === null) {
    ev.preventDefault();
    paletteSel = moveSelection(paletteSel, paletteResults.length, ev.key === "ArrowDown" ? 1 : -1);
    syncPaletteSelection();
  } else if ((ev.key === "ArrowDown" || ev.key === "ArrowUp") && paletteMode?.kind === "save" && paletteListEl.children.length > 0) {
    ev.preventDefault();
    paletteSel = moveSelection(paletteSel, paletteListEl.children.length, ev.key === "ArrowDown" ? 1 : -1);
    syncPaletteSelection();
  } else if (ev.ctrlKey && ev.shiftKey && (ev.code === "KeyP" || ev.key.toLowerCase() === "p")) {
    ev.preventDefault();
    closePalette();
  }
});
paletteForm.addEventListener("submit", (ev) => {
  ev.preventDefault();
  if (paletteMode?.kind === "save") {
    // Com pares: Enter roda a linha selecionada (Sim já vem marcado = salva tudo, como antes).
    const row = paletteListEl.children.length > 0 ? saveChoiceRows[paletteSel] : null;
    if (row) row.run();
    else void saveWorkspace(paletteInput.value);
  }
  else if (paletteMode?.kind === "redeploy") void requestRedeploy();
  else if (paletteMode?.kind === "delete") void deleteWorkspace(paletteMode.name);
  else {
    const item = paletteResults[paletteSel];
    if (item) void runPaletteItem(item.id);
  }
});
onPress(paletteCloseBtn, closePalette);
paletteEl.addEventListener("pointerdown", (ev) => {
  if (ev.target === paletteEl) {
    ev.preventDefault();
    closePalette();
  }
});
// pointerdown só segura o foco; abrir fica no click, o único toque em que o Safari do iPad
// aceita focar um campo E mostrar o teclado virtual.
paletteBtn.addEventListener("pointerdown", (ev) => ev.preventDefault());
paletteBtn.addEventListener("click", () => {
  if (paletteEl.hidden) openPalette();
  else closePalette();
});
// === fim da paleta ===

tabAddBtn.addEventListener("pointerdown", (ev) => {
  ev.preventDefault();
  createTab(null, null, true);
});

fontDecBtn.addEventListener("pointerdown", (ev) => {
  ev.preventDefault();
  applyFontSize(currentFontSize - 1, true);
  activeTab?.term.focus();
});

fontIncBtn.addEventListener("pointerdown", (ev) => {
  ev.preventDefault();
  applyFontSize(currentFontSize + 1, true);
  activeTab?.term.focus();
});

// === Lista de temas (item 19) ===
const themesEl = /** @type {HTMLElement} */ (document.getElementById("themes"));
const themesListEl = /** @type {HTMLElement} */ (document.getElementById("themes-list"));
const themesCloseBtn = /** @type {HTMLButtonElement} */ (document.getElementById("themes-close"));

/** Cada linha usa as cores do próprio tema. O toque aplica na hora e a lista continua aberta. */
function renderThemes() {
  if (themesListEl.childElementCount === 0) {
    for (const theme of THEMES) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "theme-row";
      b.dataset.theme = theme.id;
      b.style.background = theme.xterm.background;
      b.style.color = theme.xterm.foreground;
      const name = document.createElement("span");
      name.className = "theme-name";
      name.textContent = theme.label;
      if (theme.glow) name.classList.add("glow");
      b.append(name);
      for (const color of themeSwatch(theme)) {
        const dot = document.createElement("span");
        dot.className = "theme-dot";
        dot.style.background = color;
        dot.setAttribute("aria-hidden", "true");
        b.append(dot);
      }
      // "click", e não onPress: arrastar a lista para rolar não pode trocar o tema.
      b.addEventListener("click", () => {
        applyTheme(theme);
        renderThemes();
      });
      themesListEl.append(b);
    }
  }
  for (const b of themesListEl.querySelectorAll("button")) b.setAttribute("aria-pressed", String(b.dataset.theme === currentTheme.id));
}

function openThemes() {
  themesEl.hidden = false;
  activeTab?.term.blur();
  renderThemes();
  themesEl.focus();
  themesListEl.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: "nearest" });
}

function closeThemes() {
  themesEl.hidden = true;
  activeTab?.term.focus();
}

onPress(themeBtn, () => (themesEl.hidden ? openThemes() : closeThemes()));
onPress(themesCloseBtn, closeThemes);
themesEl.addEventListener("keydown", (ev) => {
  if (ev.key === "Escape") {
    ev.preventDefault();
    closeThemes();
  }
});
// Tocar fora fecha, e o toque segue para onde você tocou.
document.addEventListener("pointerdown", (ev) => {
  const target = /** @type {Node} */ (ev.target);
  if (!themesEl.hidden && !themesEl.contains(target) && !themeBtn.contains(target)) themesEl.hidden = true;
}, true);
// === fim da lista de temas ===

// Luz de conexão: muda com a internet do iPad; tocar quando offline reconecta na hora.
window.addEventListener("online", () => {
  syncConnIndicator();
  if (activeTab && !activeTab.ws) connectTab(activeTab);
});
window.addEventListener("offline", syncConnIndicator);
connEl.addEventListener("click", () => {
  if (activeTab && !activeTab.ws && !activeTab.closing) connectTab(activeTab);
  else activeTab?.term.focus();
});

searchBtn.addEventListener("pointerdown", (ev) => {
  ev.preventDefault();
  if (searchBar.hidden) openSearch();
  else closeSearch();
});

splitBtn.addEventListener("pointerdown", (ev) => {
  ev.preventDefault();
  toggleSplit();
});

searchBar.addEventListener("submit", (ev) => {
  ev.preventDefault();
  runSearch("next");
});
searchInput.addEventListener("input", () => {
  if (searchInput.value) runSearch("next");
  else activeTab?.search?.clearDecorations?.();
});
searchInput.addEventListener("keydown", (ev) => {
  if (ev.key === "Escape") {
    ev.preventDefault();
    closeSearch();
  } else if (ev.key === "Enter" && ev.shiftKey) {
    ev.preventDefault();
    runSearch("prev");
  }
});
onPress(searchPrevBtn, () => runSearch("prev"));
onPress(searchNextBtn, () => runSearch("next"));
onPress(searchCloseBtn, () => closeSearch());

loginForm.addEventListener("submit", (ev) => {
  ev.preventDefault();
  submitLogin();
});
onPress(loginSubmitBtn, submitLogin);

/** Conecta com o token digitado (Enter no campo ou toque/clique em Conectar). */
function submitLogin() {
  if (loginForm.hidden) return;
  const access = parseAccessInput(tokenInput.value);
  if (!access) {
    tokenInput.focus();
    return;
  }
  tokenInput.value = "";
  connectWith(access);
}

/**
 * Entra com o que veio da tela de acesso (colado ou lido no QR).
 * @param {{ kind: "code", code: string } | { kind: "token", token: string }} access
 */
function connectWith(access) {
  loginForm.hidden = true;
  if (access.kind === "token") {
    token = access.token;
    store.set(STORE.token, token);
    tellAppToken(token);
    void startApp();
    return;
  }
  // Código de uso único (copiado no Safari ou link do QR): troca pelo token.
  void (async () => {
    setStatus("conectando…", false);
    const r = await redeemPairCode(access.code);
    if (r === "ok") return startApp();
    // Um token personalizado de 22 caracteres parece código: tenta como token antes de recusar.
    if (r === "invalid" && (await checkToken(access.code)) === "ok") {
      token = access.code;
      store.set(STORE.token, token);
      tellAppToken(token);
      return startApp();
    }
    askToken(true, pairFailureMessage(r));
  })();
}

/** Envia um arquivo do iPad (escolhido no 📎 ou imagem colada) para o Mac. @param {File} file @param {Tab | null} [tab] */
async function uploadFileToMac(file, tab = activeTab) {
  if (!token || !tab) return;
  systemTransfers++;
  setStatus(`enviando ${file.name}…`, true);
  try {
    const res = await apiFetch("/api/upload", {
      method: "POST",
      headers: {
        "Content-Type": "application/octet-stream",
        "X-Filename": encodeURIComponent(file.name),
      },
      body: file,
    });
    if (res.status === 413) {
      setStatus("arquivo muito grande (máximo 20 MB)", true);
      setTimeout(syncStatus, 3000);
      return;
    }
    if (!res.ok) {
      setStatus(`falha ao enviar (${res.status})`, true);
      setTimeout(syncStatus, 3000);
      return;
    }
    const data = await res.json();
    if (typeof data?.path === "string") {
      const live = tab.ws?.readyState === WebSocket.OPEN;
      send(tab, { t: "i", d: `${shellQuotePath(data.path)} ` });
      setStatus(live ? `salvo: ${data.filename}` : `salvo em ~/termpad-uploads (a aba caiu): ${data.filename}`, true);
      setTimeout(syncStatus, 2500);
    }
  } catch {
    setStatus("erro de rede ao enviar arquivo", true);
    setTimeout(syncStatus, 3000);
  } finally {
    systemTransfers--;
    if (tab === activeTab) tab.term.focus(); // trocou de aba durante o envio: não puxa de volta
  }
}

/** Baixa um arquivo do Mac para o iPad via fetch autenticado (sem expor token na URL). @param {string} rawPath */
async function downloadFileFromMac(rawPath) {
  const clean = rawPath.trim();
  if (!token || !clean) return;
  systemTransfers++;
  setStatus(`baixando ${clean}…`, true);
  try {
    const res = await apiFetch(`/api/download?path=${encodeURIComponent(clean)}`);
    if (res.status === 403) {
      setStatus("caminho bloqueado por segurança", true);
      setTimeout(syncStatus, 3000);
      return;
    }
    if (res.status === 404) {
      setStatus("arquivo não encontrado no Mac", true);
      setTimeout(syncStatus, 3000);
      return;
    }
    if (res.status === 413) {
      setStatus("arquivo muito grande (máximo 50 MB)", true);
      setTimeout(syncStatus, 3000);
      return;
    }
    if (!res.ok) {
      setStatus(`falha ao baixar (${res.status})`, true);
      setTimeout(syncStatus, 3000);
      return;
    }
    const dispo = res.headers.get("Content-Disposition") ?? "";
    const match = /filename="([^"]+)"/.exec(dispo);
    const filename = match?.[1] ?? clean.split("/").pop() ?? "download.bin";
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    setStatus(isNativeApp ? `preparando: ${filename}…` : `download iniciado: ${filename}`, true);
    setTimeout(syncStatus, 2500);
  } catch {
    setStatus("erro de rede ao baixar arquivo", true);
    setTimeout(syncStatus, 3000);
  } finally {
    systemTransfers--;
    activeTab?.term.focus();
  }
}

onPress(downloadCancelBtn, () => {
  downloadModal.hidden = true;
  activeTab?.term.focus();
});

/** Baixa o caminho digitado (Enter no campo ou toque/clique em Baixar). */
function submitDownload() {
  if (downloadModal.hidden) return;
  const path = downloadPathInput.value.trim();
  downloadModal.hidden = true;
  if (path) void downloadFileFromMac(path);
  else activeTab?.term.focus();
}
downloadModal.addEventListener("submit", (ev) => {
  ev.preventDefault();
  submitDownload();
});
onPress(downloadSubmitBtn, submitDownload);

snippetForm.addEventListener("submit", (ev) => {
  ev.preventDefault();
  submitSnippet();
});
onPress(snippetSubmitBtn, submitSnippet);

/** Adiciona o snippet digitado (Enter no campo ou toque/clique em +). */
function submitSnippet() {
  const next = addSnippet(snippets, snippetLabelInput.value, snippetCmdInput.value);
  if (next.length !== snippets.length) {
    snippets = next;
    store.set(STORE.snippets, JSON.stringify(snippets));
    snippetLabelInput.value = "";
    snippetCmdInput.value = "";
    renderSnippets();
  }
}

uploadInput.addEventListener("change", () => {
  const file = uploadInput.files?.[0];
  uploadInput.value = "";
  if (file) void uploadFileToMac(file);
});

// Barra de teclas: preventDefault (em onBarPress) mantém o teclado aberto; arrastar rola sem apertar.
const keyBar = /** @type {HTMLElement} */ (document.getElementById("keys"));
const keyScroll = /** @type {HTMLElement} */ (document.getElementById("key-scroll"));
const systemsBar = /** @type {HTMLElement} */ (document.getElementById("systems"));
let barShape = "";

/** Refaz a barra com as medidas atuais da janela. Devolve true quando algo mudou. */
function layoutBar() {
  const css = getComputedStyle(keyBar);
  const bar = barLayout({
    width: keyBar.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight),
    height: window.visualViewport?.height ?? window.innerHeight,
    keys: keyScroll.children.length,
    systems: systemsBar.hidden ? 0 : systemsBar.children.length,
  });
  const shape = JSON.stringify(bar);
  if (shape === barShape) return false;
  barShape = shape;
  keyBar.style.setProperty("--key-w", `${bar.keyWidth}px`);
  keyBar.style.setProperty("--key-cols", String(bar.columns));
  keyBar.style.setProperty("--key-rows", String(bar.rows));
  keyBar.classList.toggle("small-keys", bar.keyWidth < 40);
  keyBar.classList.toggle("systems-stacked", bar.stacked);
  return true;
}
new ResizeObserver(() => { if (layoutBar()) relayout(); }).observe(keyBar);
// A barra também muda de altura sem a janela mudar (margem de baixo do iPad, ao girar ou com o teclado de um site na frente):
// o terminal acompanha o próprio espaço, senão fica desenhado por cima dela.
new ResizeObserver(() => relayout()).observe(termHost);
for (const btn of document.querySelectorAll("#keys button[data-key]")) {
  onBarPress(btn, () => {
    const key = /** @type {HTMLElement} */ (btn).dataset.key ?? "";
    if (key === "snippets") {
      const willOpen = snippetsPanel.hidden;
      snippetsPanel.hidden = !willOpen;
      snippetsBtn.classList.toggle("on", willOpen);
      if (willOpen) renderSnippets();
      relayout();
      return;
    }
    if (key === "upload") {
      uploadInput.click();
      return;
    }
    if (key === "files") {
      openFiles();
      return;
    }
    if (key === "git") {
      openGit();
      return;
    }
    if (key === "ports") {
      openPorts();
      return;
    }
    if (key === "blocks") {
      openBlocks();
      return;
    }
    if (key === "reply") {
      openReply();
      return;
    }
    if (key === "agents") {
      openAgents();
      return;
    }
    if (key === "download") {
      downloadModal.hidden = false;
      downloadPathInput.focus();
      downloadPathInput.select();
      return;
    }
    const tab = activeTab;
    if (!tab) return;
    debugLog("botão", key);
    if (key === "ctrl") setCtrl(!ctrlArmed);
    else if (key in KEYS) {
      clearTimeout(tab.holdTimer);
      sendInput(tab, tab.inputFilter.flush()); // acento segurado vai antes da tecla da barra
      send(tab, { t: "i", d: KEYS[/** @type {keyof typeof KEYS} */ (key)] });
    }
    tab.term.focus();
  }, () => keyScroll.scrollHeight > keyScroll.clientHeight + 1);
}

// Atalhos globais de teclado físico (quando o foco não estiver em um input de formulário).
window.addEventListener("keydown", (ev) => {
  if (isOwnFormField(ev.target)) return; // digitando num campo (git, busca, renomear…): não dispara atalho de aba
  if (!loginForm.hidden || !renameForm.hidden || !downloadModal.hidden || !composerEl.hidden || !filesEl.hidden) return;
  if (!paletteEl.hidden) return; // a paleta cuida das próprias teclas
  const tabShortcut = tabShortcutFromKeyEvent(ev, allowMetaShortcuts);
  if (!tabShortcut) return;
  ev.preventDefault();
  runTabShortcut(tabShortcut);
});

/**
 * O teclado virtual encolhe a área visível, e o Safari do iPad ainda "empurra" a página
 * para cima (visualViewport.offsetTop). Sem compensar, o terminal fica desenhado fora
 * da tela até o teclado fechar.
 */
let relayoutFrame = 0;
/** @type {number | undefined} */ let fitTimer;

/** Acompanha o deslocamento do teclado (barato; não muda o tamanho do terminal). */
function followViewport() {
  const vv = window.visualViewport;
  document.body.style.height = `${vv?.height ?? window.innerHeight}px`;
  document.body.style.transform = `translateY(${vv?.offsetTop ?? 0}px)`;
  layoutBar();
  if (window.scrollY !== 0) window.scrollTo(0, 0);
}

/** Ajusta linhas/colunas da aba ativa (e da outra metade, quando ela tem par). */
function fitActiveTab() {
  const visible = visibleTabs();
  if (visible.length === 0) return;
  followViewport();
  for (const tab of visible) {
    if (!tab) continue;
    const before = `${tab.term.cols}x${tab.term.rows}`;
    try { tab.fit.fit(); } catch { continue; }
    if (`${tab.term.cols}x${tab.term.rows}` !== before) {
      debugLog("tamanho", `${before} → ${tab.term.cols}x${tab.term.rows}`);
    }
    tab.term.refresh(0, tab.term.rows - 1);
    tab.term.scrollToBottom();
  }
}

/**
 * Recalcula linhas/colunas só quando a tela PARA de mudar (150ms).
 * Evita redesenhos encavalados do Claude Code durante a animação do teclado.
 */
function relayout() {
  cancelAnimationFrame(relayoutFrame);
  relayoutFrame = requestAnimationFrame(followViewport);
  clearTimeout(fitTimer);
  fitTimer = window.setTimeout(fitActiveTab, 150);
}

window.visualViewport?.addEventListener("resize", relayout);
window.visualViewport?.addEventListener("scroll", () => {
  cancelAnimationFrame(relayoutFrame);
  relayoutFrame = requestAnimationFrame(followViewport);
});
window.addEventListener("resize", relayout);

// Voltou para o app: reconecta na hora todas as abas desconectadas.
/**
 * Avisa o Mac NA HORA em que o termpad sai da tela (outro app, iPad bloqueado) ou volta.
 * Sem isso o Mac só percebia quando a conexão caía (até ~60 s) e o "Claude terminou" logo
 * depois de você trocar de app não virava notificação.
 */
function reportVisibility() {
  const visible = document.visibilityState === "visible";
  for (const tab of tabs) send(tab, { t: "v", visible });
}
// pagehide também cobre o caso de o iPad fechar a página sem disparar visibilitychange.
window.addEventListener("pagehide", () => {
  for (const tab of tabs) send(tab, { t: "v", visible: false });
  markAway();
});

document.addEventListener("visibilitychange", () => {
  reportVisibility();
  if (document.visibilityState === "visible") awake.lastInput = Date.now();
  syncAwake();
  if (document.visibilityState === "visible") {
    away.back = Date.now();
    void checkAway();
    void refreshPush();
  } else markAway();
  if (document.visibilityState !== "visible" || !token) return;
  for (const tab of tabs) {
    if (!tab.ws && !tab.exited && !tab.closing) {
      tab.attempt = 0;
      connectTab(tab);
    }
  }
});

const usage = bindUsage({
  button: /** @type {HTMLElement} */ (document.getElementById("usage-btn")),
  island: /** @type {HTMLElement} */ (document.getElementById("usage-island")),
  load: () => (token ? apiFetch("/api/usage") : Promise.reject(new Error("sem token"))),
  onPress,
});

statusEl.addEventListener("click", () => {
  if (!activeTab) return;
  activeTab.attempt = 0;
  connectTab(activeTab);
});

termHost.addEventListener("click", () => {
  if (activeTab && !activeTab.ws) {
    activeTab.attempt = 0;
    connectTab(activeTab);
  }
});

/** Sincroniza com as sessões já vivas no Mac ao abrir o app. */
async function initSessions() {
  if (!token) return askToken(false);
  followViewport();

  // Limpa abas anteriores caso o usuário tenha trocado de token.
  for (const t of tabs.splice(0)) {
    t.closing = true;
    clearTimeout(t.retryTimer);
    try { t.ws?.close(); } catch {}
    t.term.dispose();
    t.pane.remove();
  }
  activeTab = null;

  const savedActive = store.get(STORE.activeSession);
  // Lido antes de abrir as abas: ativar uma aba regrava os pares (ainda vazios).
  const savedPairs = store.get(STORE.pairs);
  /** Volta com a última aba salva. Sem nenhuma salva, é uma aba nova, que já pergunta sozinha. */
  const reopenLast = () => {
    const tab = createTab(savedActive, null, true);
    if (savedActive) tab.askOnOpen = true;
  };
  try {
    const res = await apiFetch("/api/sessions");
    if (res.status === 401) {
      store.del(STORE.token);
      token = null;
      return askToken(true);
    }
    if (res.ok) {
      const data = await res.json();
      if (Number.isInteger(data?.max) && data.max > 0) macMaxSessions = data.max;
      /** @type {Array<{ id: string; name: string }>} */
      const existing = Array.isArray(data?.sessions) ? data.sessions : [];
      if (existing.length > 0) {
        for (const s of existing) {
          createTab(s.id, s.name, s.id === savedActive);
        }
        if (!activeTab && tabs[0]) activateTab(tabs[0]);
        for (const t of tabs) t.askOnOpen = true;
        // Os pares voltam como estavam (só os das sessões que ainda existem no Mac).
        pairs = restorePairs(savedPairs, (id) => tabs.find((t) => t.sessionId === id));
        syncSplitPanes();
        renderTabs();
        fitActiveTab();
        return;
      }
      // Nenhuma viva no Mac: pede a última salva mesmo assim, para o Mac responder
      // `lost` e o terminal avisar que ela se perdeu (em vez de trocar calado).
      reopenLast();
      return;
    }
  } catch {
    // Mac momentaneamente fora do ar: cria 1 aba tentando reconectar à última sessão salva.
  }
  reopenLast();
}

// Ponte para o App Nativo iPadOS (SwiftUI + WKWebView) acionar atalhos Cmd+T/W/1..9/K.
g.termpadBridge = Object.freeze({
  updateAll: () => { if (token && loginForm.hidden) void updateAllUI.request(); },
  hasUnsavedPageState,
  prepareSystemSwitch: (discard = false) => { const dirty = hasUnsavedPageState(); if (discard || !dirty) systemSwitchFrozen = true; return dirty; },
  cancelSystemSwitch: () => { systemSwitchFrozen = false; },
  newTab: () => runTabShortcut({ action: "new" }),
  closeTab: () => runTabShortcut({ action: "close" }),
  prevTab: () => runTabShortcut({ action: "prev" }),
  nextTab: () => runTabShortcut({ action: "next" }),
  /** @param {number} index */
  gotoTab: (index) => {
    if (Number.isInteger(index) && index >= 0) runTabShortcut({ action: "goto", index });
  },
  clear: () => {
    if (!activeTab) return;
    activeTab.term.clear();
    send(activeTab, { t: "i", d: "\x0c" });
    activeTab.term.focus();
  },
  zoomIn: () => applyFontSize(currentFontSize + 1, true),
  zoomOut: () => applyFontSize(currentFontSize - 1, true),
  zoomReset: () => applyFontSize(DEFAULT_FONT_SIZE, true),
  cycleTheme: () => applyTheme(nextTheme(currentTheme.id), true),
  find: () => openSearch(),
  toggleSplit: () => toggleSplit(),
  palette: () => openPalette(),
  pasteImage: pasteNativeImage,
  sendMark,
  /** @param {string} filename */
  onDownloadComplete: (filename) => {
    setStatus(`pronto para salvar: ${filename}`, true);
    setTimeout(syncStatus, 3000);
  },
  onDownloadFailed: () => {
    setStatus("falha ao baixar arquivo no iPad", true);
    setTimeout(syncStatus, 3000);
  },
  focus: () => {
    if (previewAway) {
      previewAway = false;
      relayout();
    }
    activeTab?.term.focus();
  },
});

// ---- Botão 🔔: avisos das IAs com o iPad bloqueado (Web Push no PWA, ntfy no app nativo) ----
const notifyBtn = /** @type {HTMLButtonElement} */ (document.getElementById("notify-btn"));
const pushPanel = /** @type {HTMLElement} */ (document.getElementById("push-panel"));
const pushPanelText = /** @type {HTMLElement} */ (document.getElementById("push-panel-text"));
const pushPanelCode = /** @type {HTMLElement} */ (document.getElementById("push-panel-code"));
const pushPanelActions = /** @type {HTMLElement} */ (document.getElementById("push-panel-actions"));
const standalone = /** @type {any} */ (navigator).standalone === true || matchMedia("(display-mode: standalone)").matches;
const mode = pushMode({
  isNativeApp,
  standalone,
  secureContext: window.isSecureContext,
  hasServiceWorker: "serviceWorker" in navigator,
  hasPushManager: "PushManager" in window,
});
/** @type {{ vapidPublicKey: string, webPushDevices: number, ntfy: { enabled: boolean, topic: string | null, server: string }, icons?: Array<{ id: string, on: boolean }>, pausedIcons?: string[], oldIcons?: number, hooksInstalled: boolean, codexHooksInstalled?: boolean | null } | null} */
let pushConfig = null;
let pushOn = false;
let pushBusy = false;
let pushConfigReady = false;
let pushConfigLoading = false;
let nativeNoticeActive = false;
let nativeNoticePending = false;
let nativeNoticeSeen = false; // mantém a decisão nesta página se localStorage estiver indisponível

if (mode === "webpush" || mode === "install") {
  // O service worker só recebe push e mostra a notificação; não mexe em mais nada da página.
  navigator.serviceWorker.register("/sw.js").catch(() => {});
}

/** O ntfy deste iPad já mostra este aviso? (só no app nativo) @param {unknown} pushed */
function ntfyShows(pushed) {
  return mode === "ntfy" && ntfyCoversNotice(pushed, pushConfig, store.get(STORE.ntfyHere));
}

/** O ntfy ou o TP Avisos deste iPad já mostra o próximo aviso desta aba? @param {Tab} tab */
function pushShows(tab) {
  return ntfyShows(tab.pushNext) || (isNativeApp && iconCoversNotice(tab.pushNext, tab.pushIcons, store.get(STORE.iconHere)));
}

/** Canais deste computador, do ponto de vista deste iPad. */
function channelsNow() {
  return noticeChannels(pushConfig, { icon: store.get(STORE.iconHere), topic: store.get(STORE.ntfyHere) });
}

/** O ícone deste iPad foi desligado pelo 🔔 e pode ser religado por ele? */
function iconPaused() {
  return Boolean(pushConfig?.pausedIcons?.includes(store.get(STORE.iconHere) ?? ""));
}

/** Aparelhos avisados pelo ícone antigo, que abre o terminal. Servidor antigo não diz: 0. */
function oldIconsNow() {
  return Number(pushConfig?.oldIcons) || 0;
}

function renderNotifyBtn() {
  if (isNativeApp && pushConfig) {
    const c = channelsNow();
    pushOn = c.icon !== "off" || c.ntfy !== "off" || oldIconsNow() > 0;
  }
  notifyBtn.textContent = pushOn ? "🔔" : "🔕";
  notifyBtn.classList.toggle("on", pushOn);
  const what = pushOn ? "ligados" : "desligados";
  notifyBtn.setAttribute("aria-label", `Avisos das IAs no iPad: ${what}`);
  notifyBtn.title = `Avisos das IAs com o iPad bloqueado: ${what} (toque para ${!pushOn ? "ligar" : mode === "ntfy" ? "ver, testar ou desligar" : "desligar"})`;
}

/**
 * Painel simples (só textContent). Cada ação: { label, primary?, run }.
 * @param {string} text @param {string | null} code
 * `gesture`: a ação precisa contar como toque do usuário (copiar, pedir permissão): roda no click.
 * @param {Array<{ label: string, primary?: boolean, gesture?: boolean, run: () => void | Promise<void> }>} actions
 */
function showPushPanel(text, code, actions) {
  nativeNoticeActive = false;
  pushPanelText.textContent = text;
  pushPanelCode.textContent = code ?? "";
  pushPanelCode.hidden = !code;
  pushPanelActions.replaceChildren();
  for (const a of actions) {
    const b = document.createElement("button");
    b.type = a.primary ? "submit" : "button";
    b.textContent = a.label;
    if (a.gesture) {
      b.addEventListener("pointerdown", (ev) => ev.preventDefault()); // nada se mexe sob o trackpad
      b.addEventListener("click", (ev) => {
        ev.preventDefault();
        void a.run();
      });
    } else {
      onPress(b, () => void a.run());
    }
    pushPanelActions.append(b);
  }
  pushPanel.hidden = false;
}
function hidePushPanel() {
  pushPanel.hidden = true;
  nativeNoticeActive = false;
  if (!isNativeApp) activeTab?.term.focus();
}

/** @param {string} text */
/** @type {ReturnType<typeof setTimeout> | undefined} */ let flashTimer;
function flashStatus(text, ms = 4000) {
  setStatus(text, true);
  clearTimeout(flashTimer);
  flashTimer = setTimeout(syncStatus, ms);
}

/** @param {string} path @param {string} method @param {unknown} [body] @param {AbortSignal} [signal] */
async function pushApi(path, method = "GET", body, signal) {
  const init = /** @type {RequestInit} */ ({ method, signal });
  if (body !== undefined) {
    init.headers = { "Content-Type": "application/json" };
    init.body = JSON.stringify(body);
  }
  const res = await apiFetch(`/api/push/${path}`, init);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.status === 204 ? null : res.json();
}

/** Lê o estado no Mac e no aparelho (ao abrir e ao voltar para o app). */
async function refreshPush() {
  if (pushConfigLoading) return;
  if (!token || mode === "unsupported") {
    notifyBtn.hidden = mode === "unsupported";
    return;
  }
  pushConfigLoading = true;
  pushConfigReady = false;
  try {
    const config = await pushApi("config", "GET", undefined, AbortSignal.timeout(5000));
    if (!config || typeof config.ntfy?.enabled !== "boolean" ||
        !(config.ntfy.topic === null || typeof config.ntfy.topic === "string")) return;
    pushConfig = config;
    pushConfigReady = true;
  } catch {
    return; // Mac antigo (sem /api/push) ou fora do ar: o botão fica como está
  } finally {
    pushConfigLoading = false;
  }
  if (!pushConfig) return;
  if (mode === "ntfy") {
    pushOn = pushConfig.ntfy.enabled;
  } else if (mode === "webpush") {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = await reg?.pushManager.getSubscription();
    pushOn = Boolean(sub) && Notification.permission === "granted";
    // Reenvia a inscrição: idempotente, e recupera o Mac que perdeu a lista.
    if (pushOn && sub) void pushApi("subscribe", "POST", sub.toJSON()).catch(() => {});
  }
  renderNotifyBtn();
  scheduleNativeNotice();
}

/** Pergunta antes de mexer no Claude Code (e no Codex) deste Mac. Devolve quando a pessoa decide. */
function askInstallHooks() {
  return new Promise((resolve) => {
    if (!pushConfig || pushConfig.hooksInstalled) return resolve(true);
    const withCodex = pushConfig.codexHooksInstalled === false;
    showPushPanel(
      (withCodex ? "Ligar os avisos no Claude Code e no Codex deste Mac?" : "Ligar os avisos no Claude Code deste Mac?") +
        "\n\nO termpad acrescenta 4 hooks (Stop, Notification, PermissionRequest e UserPromptSubmit) em ~/.claude/settings.json" +
        (withCodex ? " e 3 (PermissionRequest, Stop e UserPromptSubmit) em ~/.codex/hooks.json" : "") +
        ", com backup, sem mexer nas suas outras configurações. Pedidos de aprovação mostram o comando só aqui no app, com Permitir uma vez ou Negar: nada é aprovado sem o seu toque. A pergunta também fica no terminal, e responder lá fecha o pedido no iPad. O agy já avisa quando termina ou espera sem precisar de hook; para o cartão de aprovação dele, rode notify:setup no terminal. Os avisos valem para abas abertas depois disso.",
      null,
      [
        { label: "Agora não", run: () => { hidePushPanel(); resolve(false); } },
        {
          label: "Ligar",
          primary: true,
          run: async () => {
            try {
              const r = await pushApi("hooks", "POST");
              if (pushConfig) pushConfig.hooksInstalled = true;
              if (r && r.codex === true) {
                // O Codex só roda hook novo depois que você confia nele (proteção dele).
                if (pushConfig) pushConfig.codexHooksInstalled = true;
                showPushPanel(
                  "Avisos ligados.\n\nFalta 1 passo no Codex: na próxima vez que ele abrir, aparece \"Hooks need review\". Escolha \"Trust all and continue\" (ou revise em /hooks). Sem isso o Codex não avisa.",
                  null,
                  [{ label: "Entendi", primary: true, run: () => { hidePushPanel(); resolve(true); } }],
                );
                return;
              }
              hidePushPanel();
              resolve(true);
            } catch {
              showPushPanel("Não consegui alterar as configurações do Claude Code. No Mac, rode: npm run notify:setup", null, [
                { label: "Fechar", primary: true, run: () => { hidePushPanel(); resolve(false); } },
              ]);
            }
          },
        },
      ],
    );
  });
}

async function sendTestPush() {
  try {
    await pushApi("test", "POST");
  } catch {}
}

async function turnOnWebPush() {
  // A permissão PRECISA ser pedida direto no toque (antes de qualquer outra espera).
  const perm = await Notification.requestPermission();
  if (perm !== "granted") {
    showPushPanel("As notificações estão bloqueadas para o termpad.\n\nAtive em Ajustes › Notificações › termpad e toque no 🔕 de novo.", null, [
      { label: "Entendi", primary: true, run: hidePushPanel },
    ]);
    return;
  }
  if (!pushConfig) pushConfig = await pushApi("config");
  if (!pushConfig) return;
  const reg = await navigator.serviceWorker.ready;
  const sub =
    (await reg.pushManager.getSubscription()) ||
    (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: base64UrlToBytes(pushConfig.vapidPublicKey) }));
  await pushApi("subscribe", "POST", sub.toJSON());
  pushOn = true;
  renderNotifyBtn();
  const hooks = await askInstallHooks();
  await sendTestPush();
  flashStatus(hooks ? "avisos ligados: deve chegar uma notificação de teste" : "notificações ligadas (falta ligar no Claude Code)", 5000);
}

async function turnOffWebPush() {
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = await reg?.pushManager.getSubscription();
  if (sub) {
    await pushApi("unsubscribe", "POST", { endpoint: sub.endpoint }).catch(() => {});
    await sub.unsubscribe().catch(() => false);
  }
  pushOn = false;
  renderNotifyBtn();
  flashStatus("avisos com o iPad bloqueado desligados");
}

async function turnOnNtfy() {
  const r = await pushApi("ntfy", "POST");
  pushOn = true;
  if (pushConfig) pushConfig.ntfy = { enabled: true, topic: r.topic, server: r.server };
  renderNotifyBtn();
  await askInstallHooks();
  showNtfyPanel(r, false);
}

/** Nome do canal e o que fazer com ele. `on`: já estava ligado (🔔), então oferece desligar.
 * @param {{ topic: string | null, server: string }} r @param {boolean} on */
function showNtfyPanel(r, on) {
  const topic = r.topic ?? "";
  showPushPanel(
    "No app nativo, os avisos com o iPad bloqueado chegam pelo app gratuito ntfy (regra da Apple para contas gratuitas).\n\nNo ntfy: toque em +, cole o nome abaixo em “Topic name” e toque em Subscribe." +
      (r.server !== "https://ntfy.sh" ? `\nUse o servidor: ${r.server}` : "") +
      "\n\nDepois toque em “Já assinei: testar”: este iPad passa a mostrar cada aviso uma vez só, pelo ntfy. Se tirar o canal do ntfy, desligue aqui também." +
      "\n\nDica: o termpad pelo ícone da Tela de Início recebe avisos sem o ntfy.",
    topic,
    [
      ...(on ? [{ label: "Desligar avisos", run: async () => { hidePushPanel(); await turnOffNtfy().catch(() => flashStatus("não consegui mudar os avisos agora; tente de novo")); } }] : []),
      {
        label: "Copiar nome",
        gesture: true,
        run: async () => {
          try {
            await navigator.clipboard.writeText(topic);
            flashStatus("nome do canal copiado");
          } catch {
            flashStatus("não consegui copiar: selecione o nome e copie");
          }
        },
      },
      {
        label: "Já assinei: testar",
        primary: true,
        run: async () => {
          hidePushPanel();
          store.set(STORE.ntfyHere, topic);
          await sendTestPush();
          flashStatus("teste enviado: deve chegar no ntfy em alguns segundos", 5000);
        },
      },
      ...(isNativeApp ? [{ label: "Voltar", run: openChannels }] : []),
    ],
  );
}

async function turnOffNtfy() {
  await pushApi("ntfy", "DELETE");
  pushOn = false;
  store.del(STORE.ntfyHere);
  if (pushConfig) pushConfig.ntfy = { ...pushConfig.ntfy, enabled: false, topic: null };
  renderNotifyBtn();
  flashStatus("avisos pelo ntfy desligados (pode remover a assinatura no app ntfy)");
}

// pointerdown sem ação (só mantém o foco: nada se mexe sob o trackpad); a ação fica no click,
// que conta como "toque do usuário" para o iPad liberar o pedido de permissão.
notifyBtn.addEventListener("pointerdown", (ev) => ev.preventDefault());
notifyBtn.addEventListener("click", async () => {
  if (pushBusy) return;
  if (isNativeApp) {
    if (nativeNoticeBlocked()) return;
    await openChannels();
    return;
  }
  if (mode === "install") {
    showAvisosFromSafari();
    return;
  }
  await togglePush();
});

/** Liga/desliga os avisos (botão 🔔 e boas-vindas). Chamar direto do toque: o iPad exige. */
async function togglePush() {
  if (pushBusy) return;
  pushBusy = true;
  try {
    if (mode === "webpush") await (pushOn ? turnOffWebPush() : turnOnWebPush());
    else if (mode === "ntfy") await (pushOn && pushConfig ? showNtfyPanel(pushConfig.ntfy, true) : turnOnNtfy());
  } catch {
    flashStatus("não consegui mudar os avisos agora; tente de novo");
  } finally {
    pushBusy = false;
  }
}

applyTheme(currentTheme, false);
relayout();
renderNotifyBtn();

/**
 * Item 8b: no app nativo, avisa o token novo que a página aceitou, para o app guardar no Keychain
 * (senão ele volta a pedir token ao reabrir). O app só aceita do frame principal e da mesma
 * origem, e confere o token no Mac antes de gravar. No Safari não existe o canal: nada acontece.
 * @param {string} t
 */
function tellAppToken(t) {
  try { g.webkit?.messageHandlers?.termpadToken?.postMessage({ token: t }); } catch {}
}

/**
 * Troca o código do QR (#p=, uso único, 3 min) pelo token do Mac.
 * @param {string} code @returns {Promise<"ok" | "invalid" | "blocked" | "offline">}
 */
async function redeemPairCode(code) {
  try {
    const res = await fetch("/api/pair", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code }),
    });
    if (res.ok) {
      const data = await res.json();
      if (typeof data?.token === "string" && data.token) {
        token = data.token;
        store.set(STORE.token, token);
        tellAppToken(token);
        return "ok";
      }
    }
    return res.status === 401 ? "invalid" : res.status === 429 ? "blocked" : "offline";
  } catch {
    return "offline";
  }
}

const PAIR_EXPIRED_MSG =
  "Este QR Code já foi usado ou expirou (vale 3 minutos e para um aparelho). No Mac, rode npm run qr e escaneie de novo.";

/** @param {"invalid" | "blocked" | "offline"} r */
function pairFailureMessage(r) {
  if (r === "offline") return "Não consegui falar com o Mac. Confira o Tailscale e tente de novo.";
  if (r === "blocked") return "Muitas tentativas erradas. Espere 1 minuto e tente de novo.";
  return "Código recusado: já foi usado ou passou dos 3 minutos. No Mac, rode npm run qr e toque em “📷 Ler QR Code”.";
}

/** Abre as abas, lê os avisos e, na primeira vez, mostra as boas-vindas. */
async function startApp() {
  await initSessions();
  await refreshPush();
  maybeWelcome();
}

/**
 * O #p= que chegou deve ser trocado pelo token agora?
 * Não quando já há acesso salvo e o código veio do próprio iPad: no ícone da Tela de Início o
 * #p= fica gravado no atalho e volta a cada abertura (já usado), e no Safari é o código que
 * este Safari separou para o ícone (gastá-lo aqui deixaria o ícone sem acesso).
 */
function shouldRedeemHashCode() {
  if (!hashPairCode) return false;
  if (!token) return true;
  if (standalone) return false;
  return sessionStore.get(HANDOFF_KEY) !== hashPairCode;
}

void (async () => {
  if (shouldRedeemHashCode() && hashPairCode) {
    const r = await redeemPairCode(hashPairCode);
    if (r !== "ok") {
      if (!token) {
        askToken(true, r === "offline" ? "Não consegui falar com o Mac. Confira o Tailscale e escaneie o QR de novo." : PAIR_EXPIRED_MSG);
        return;
      }
      // Já tinha acesso salvo neste aparelho: segue com ele e só avisa.
      setStatus(PAIR_EXPIRED_MSG, true);
      setTimeout(syncStatus, 6000);
    }
  }
  await startApp();
})();

// ---- Ler o QR Code do Mac pela câmera (ícone da Tela de Início e Safari) ----
// O ícone não enxerga o acesso salvo no Safari: com isso ele mesmo lê o QR do `npm run qr`.
const qrScanBtn = /** @type {HTMLButtonElement} */ (document.getElementById("qr-scan-btn"));
const qrScanHint = /** @type {HTMLElement} */ (document.getElementById("qr-scan-hint"));
const qrScanEl = /** @type {HTMLElement} */ (document.getElementById("qr-scan"));
const qrVideo = /** @type {HTMLVideoElement} */ (document.getElementById("qr-video"));
const qrScanText = /** @type {HTMLElement} */ (document.getElementById("qr-scan-text"));
const qrScanCancel = /** @type {HTMLButtonElement} */ (document.getElementById("qr-scan-cancel"));
const canScanQr = !isNativeApp && window.isSecureContext && Boolean(navigator.mediaDevices?.getUserMedia);
qrScanBtn.hidden = !canScanQr;
qrScanHint.hidden = !canScanQr;
/** @type {MediaStream | null} */
let qrStream = null;
let qrLoop = 0;
const QR_DEFAULT_TEXT = qrScanText.textContent ?? "";

/** Carrega o leitor (jsQR) só na primeira vez que a câmera abre. @returns {Promise<any>} */
function loadQrDecoder() {
  const w = /** @type {any} */ (window);
  if (w.jsQR) return Promise.resolve(w.jsQR);
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "/vendor/jsqr.js?v=__VERSION__";
    s.onload = () => (w.jsQR ? resolve(w.jsQR) : reject(new Error("jsQR")));
    s.onerror = () => reject(new Error("jsQR"));
    document.head.append(s);
  });
}

function stopQrScan() {
  cancelAnimationFrame(qrLoop);
  qrLoop = 0;
  for (const t of qrStream?.getTracks() ?? []) t.stop();
  qrStream = null;
  qrVideo.srcObject = null;
  qrScanEl.hidden = true;
}

async function startQrScan() {
  qrScanText.textContent = QR_DEFAULT_TEXT;
  qrScanEl.hidden = false;
  let decode;
  try {
    [decode, qrStream] = await Promise.all([
      loadQrDecoder(),
      // Resolução alta: o QR do terminal costuma ocupar só uma parte da imagem.
      navigator.mediaDevices.getUserMedia({
        video: { facingMode: "environment", width: { ideal: 1920 }, height: { ideal: 1080 } },
        audio: false,
      }),
    ]);
  } catch (err) {
    stopQrScan();
    const denied = /** @type {any} */ (err)?.name === "NotAllowedError";
    askToken(
      true,
      denied
        ? "Sem acesso à câmera. Permita em Ajustes › termpad › Câmera (ou Ajustes › Safari › Câmera) e tente de novo, ou cole o código abaixo."
        : "Não consegui abrir a câmera. Cole o código abaixo.",
    );
    return;
  }
  if (qrScanEl.hidden) return stopQrScan(); // cancelou enquanto a câmera abria
  qrVideo.srcObject = qrStream;
  await qrVideo.play().catch(() => {});
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  let turn = 0;
  const tick = () => {
    if (!qrStream || !ctx) return;
    const crops = scanCrops(qrVideo.videoWidth, qrVideo.videoHeight);
    if (crops.length) {
      const c = crops[turn++ % crops.length];
      canvas.width = c.dw;
      canvas.height = c.dh;
      ctx.drawImage(qrVideo, c.sx, c.sy, c.sw, c.sh, 0, 0, c.dw, c.dh);
      const found = decode(ctx.getImageData(0, 0, c.dw, c.dh).data, c.dw, c.dh, { inversionAttempts: "attemptBoth" });
      if (found?.data) {
        const access = accessFromQr(found.data);
        if (access) {
          stopQrScan();
          connectWith(access);
          return;
        }
        qrScanText.textContent = "Esse QR não é do termpad. Aponte para o QR do npm run qr.";
      }
    }
    qrLoop = requestAnimationFrame(tick);
  };
  qrLoop = requestAnimationFrame(tick);
}

qrScanBtn.addEventListener("click", (ev) => {
  ev.preventDefault();
  loginError.hidden = true;
  void startQrScan();
});
qrScanCancel.addEventListener("click", () => {
  stopQrScan();
  tokenInput.focus();
});

// ---- Boas-vindas: Tela de Início (Safari) e avisos (ícone) ----

const appleTouch = isAppleTouchDevice({ userAgent: navigator.userAgent, maxTouchPoints: navigator.maxTouchPoints || 0 });
let welcomeShown = false;

function maybeWelcome() {
  if (isNativeApp) { scheduleNativeNotice(); return; }
  if (welcomeShown || !pushPanel.hidden) return;
  const step = welcomeStep({
    connected: Boolean(token) && loginForm.hidden,
    isNativeApp,
    standalone,
    appleTouch,
    pushMode: mode,
    pushOn,
    seenInstall: store.get(STORE.welcomeInstall) === "1",
    seenNotify: store.get(STORE.welcomeNotify) === "1",
  });
  if (!step) return;
  welcomeShown = true;
  if (step === "install") showInstallGuide();
  else showNotifyWelcome();
}

/** @type {number | undefined} */
let handoffTimer;

function closeInstallGuide() {
  clearInterval(handoffTimer);
  store.set(STORE.welcomeInstall, "1");
  hidePushPanel();
}

const INSTALL_STEPS =
  "1. Toque em “Preparar ícone” aqui embaixo.\n" +
  "2. Na barra do Safari, toque em Compartilhar (o quadrado com a seta ↑).\n" +
  "3. Escolha “Adicionar à Tela de Início” e toque em Adicionar.\n" +
  "4. Abra o termpad pelo ícone novo em até 3 minutos: ele já entra conectado.";

/** Boas-vindas da primeira vez no Safari, com o passo a passo da Tela de Início. */
function showInstallGuide() {
  clearInterval(handoffTimer);
  showPushPanel(
    "Bem-vindo ao termpad! 👋\n\n" +
      "Coloque o termpad na Tela de Início: ele abre como app, em tela cheia, e avisa quando o Claude terminar ou pedir aprovação, mesmo com o iPad bloqueado. Sem baixar nenhum app.\n\n" +
      INSTALL_STEPS,
    null,
    [
      { label: "Agora não", run: closeInstallGuide },
      { label: "Preparar ícone", primary: true, run: prepareHandoff },
    ],
  );
}

/**
 * Gera um código de uso único (3 min) e o deixa no #p= desta página: o "Adicionar à Tela de
 * Início" grava o endereço com ele, e o ícone novo troca o código pelo acesso ao abrir
 * (o ícone não enxerga o acesso salvo no Safari). O token nunca vai para o endereço.
 */
async function prepareHandoff() {
  let code = "";
  let expiresAt = 0;
  try {
    const res = await apiFetch("/api/pair/new", { method: "POST" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (typeof data?.code !== "string" || !/^[A-Za-z0-9_-]{22}$/.test(data.code)) throw new Error("resposta inválida");
    code = data.code;
    expiresAt = Date.now() + (Number(data.expiresInSec) || 180) * 1000;
  } catch {
    showPushPanel("Não consegui preparar o ícone agora. Confira a conexão com o Mac e tente de novo.", null, [
      { label: "Fechar", run: closeInstallGuide },
      { label: "Tentar de novo", primary: true, run: prepareHandoff },
    ]);
    return;
  }
  sessionStore.set(HANDOFF_KEY, code);
  store.set(STORE.welcomeInstall, "1"); // já começou: recarregar o Safari não repete as boas-vindas
  try { history.replaceState(null, "", `${location.pathname}${location.search}#p=${code}`); } catch {}

  const render = () => {
    const left = expiresAt - Date.now();
    if (left <= 0) {
      clearInterval(handoffTimer);
      sessionStore.del(HANDOFF_KEY);
      try { history.replaceState(null, "", location.pathname + location.search); } catch {}
      showPushPanel("O tempo acabou antes de o ícone ser aberto. Sem problema: gere outro.", null, [
        { label: "Fechar", run: closeInstallGuide },
        { label: "Gerar de novo", primary: true, run: prepareHandoff },
      ]);
      return false;
    }
    pushPanelText.textContent =
      `Ícone preparado ✅ Tempo restante: ${formatCountdown(left)}\n\n` +
      "2. Na barra do Safari, toque em Compartilhar (o quadrado com a seta ↑).\n" +
      "3. Escolha “Adicionar à Tela de Início” e toque em Adicionar.\n" +
      "4. Abra o termpad pelo ícone novo.\n\n" +
      "Se o ícone pedir acesso: toque nele em “📷 Ler QR Code” (com npm run qr no Mac), ou toque em “Copiar código” aqui e cole lá.";
    return true;
  };
  showPushPanel("", null, [
    {
      label: "Copiar código",
      gesture: true,
      run: async () => {
        try {
          await navigator.clipboard.writeText(code);
          flashStatus("código copiado: cole no ícone em até 3 minutos");
        } catch {
          flashStatus("não consegui copiar; toque em Gerar de novo e use o passo 2");
        }
      },
    },
    { label: "Concluído", primary: true, run: closeInstallGuide },
  ]);
  if (render()) handoffTimer = window.setInterval(render, 1000);
}

function showNotifyWelcome() {
  const done = () => {
    store.set(STORE.welcomeNotify, "1");
    hidePushPanel();
  };
  showPushPanel(
    "Tudo pronto! ✅ O termpad está conectado ao seu Mac.\n\n" +
      "Quer um aviso quando o Claude, o Codex ou o agy terminar uma tarefa ou pedir sua aprovação, mesmo com o iPad bloqueado ou em outro app?\n\n" +
      "Dá para mudar depois no sino (🔔) lá em cima.",
    null,
    [
      { label: "Agora não", run: done },
      {
        label: "Ativar avisos",
        primary: true,
        gesture: true,
        run: async () => {
          store.set(STORE.welcomeNotify, "1");
          hidePushPanel();
          await togglePush();
        },
      },
    ],
  );
}

// ---- Escolha de avisos do app nativo: uma vez por origem, sem tomar foco do terminal ----

/** Painéis existentes têm prioridade; inclui acesso, QR, edição e aprovação. */
function nativeNoticeBlocked() {
  return Array.from(document.querySelectorAll(
    '[role="dialog"], [role="alertdialog"], #login, #rename, #download-modal, #snippets-panel, #search-bar, #away',
  )).some((el) => el !== pushPanel && !/** @type {HTMLElement} */ (el).hidden) ||
    (!pushPanel.hidden && !nativeNoticeActive);
}

/** @type {number | undefined} */
let nativeNoticeTimer;

function scheduleNativeNotice() {
  if (!isNativeApp) return;
  // Uma aprovação que chega depois da escolha também tem prioridade. Volta quando ela sair.
  if (nativeNoticeActive && nativeNoticeBlocked()) {
    nativeNoticePending = true;
    nativeNoticeActive = false;
    pushPanel.hidden = true;
  }
  clearTimeout(nativeNoticeTimer);
  nativeNoticeTimer = window.setTimeout(() => {
    // Web Locks serializa páginas do mesmo servidor; as abas de terminal usam a mesma página.
    if (navigator.locks) {
      void navigator.locks.request("termpad.native.notice", { ifAvailable: true }, (lock) => {
        if (lock) maybeNativeNotice();
      }).catch(() => {});
    } else maybeNativeNotice();
  }, 600);
}

function maybeNativeNotice() {
  const step = nativeNoticeStep({
    isNativeApp,
    connected: Boolean(token) && loginForm.hidden && tabs.some((tab) => tab.ws?.readyState === WebSocket.OPEN),
    configReady: pushConfigReady,
    seen: !nativeNoticePending && (nativeNoticeSeen || store.get(STORE.nativeNotice) === "1"),
    busy: pushBusy || nativeNoticeBlocked(),
    visible: document.visibilityState === "visible",
    ntfy: pushConfig?.ntfy ?? null,
    confirmedTopic: store.get(STORE.ntfyHere),
  });
  if (step) showNativeNoticeChoice();
}

function showNativeNoticeChoice() {
  nativeNoticeSeen = true;
  nativeNoticePending = false;
  store.set(STORE.nativeNotice, "1");
  showPushPanel(
    "Como receber avisos com o iPad bloqueado?\n\n" +
      "TP Avisos (recomendado): um ícone na Tela de Início, um só para todos os seus computadores, sem instalar outro app. Você continua trabalhando neste app; o ícone só recebe os avisos.\n\n" +
      "App ntfy: gratuito; precisa instalar o app e assinar um canal.\n\n" +
      "Com o TP Avisos e o ntfy ligados, você recebe dois avisos. Sem um deles, este app não garante avisos com o iPad bloqueado.\n\n" +
      "Pode voltar à escolha pelo 🔔.",
    null,
    [
      { label: "Usar TP Avisos", primary: true, run: () => openChannels(true) },
      { label: "Usar app ntfy", run: async () => {
        nativeNoticeActive = false;
        if (pushBusy) return;
        pushBusy = true;
        try {
          // Lê de novo: outro aparelho pode ter ligado o canal desde a conexão.
          await refreshPush();
          if (!pushConfigReady || !pushConfig) throw new Error("sem configuração");
          if (pushConfig.ntfy.enabled) showNtfyPanel(pushConfig.ntfy, true);
          else await turnOnNtfy();
        } catch {
          showPushPanel("Não consegui ler os avisos do servidor. Tente de novo pelo 🔔.", null, [
            { label: "Voltar à escolha", run: showNativeNoticeChoice },
            { label: "Fechar", run: hidePushPanel },
          ]);
        } finally { pushBusy = false; }
      } },
      { label: "Agora não", run: hidePushPanel },
    ],
  );
  nativeNoticeActive = true;
}

// ---- Painel do 🔔 no app: o que está ligado neste computador, com testar e desligar ----

/** Lê o estado de novo (o TP Avisos pode ter mudado por fora) e mostra. `setup`: veio de "Usar TP Avisos". */
async function openChannels(setup = false) {
  if (pushBusy) return;
  nativeNoticeActive = false;
  pushBusy = true;
  try {
    while (pushConfigLoading) await new Promise((r) => setTimeout(r, 50)); // leitura já em andamento (prazo de 5 s)
    await refreshPush();
  } finally { pushBusy = false; }
  if (!pushConfigReady || !pushConfig) {
    showPushPanel("Não consegui ler os avisos deste computador. Confira se ele está ligado e no Tailscale.", null, [
      { label: "Fechar", run: hidePushPanel },
      { label: "Tentar de novo", primary: true, run: () => openChannels(setup) },
    ]);
    return;
  }
  if (setup && channelsNow().icon === "off") showAvisosSetup();
  else showChannels();
}

/** @param {string} [note] resultado da última ação */
function showChannels(note = "") {
  const c = channelsNow();
  const says = { here: "ligado neste iPad", on: "ligado, falta confirmar se é neste iPad", off: "desligado" };
  const back = () => showChannels();
  const paused = iconPaused();
  const old = oldIconsNow();
  showPushPanel(
    `${note ? `${note}\n\n` : ""}Avisos do ${HOST_SYSTEM} com o iPad bloqueado\n\n` +
      `${paused || c.icon === "off" ? "○" : "●"} TP Avisos: ${paused ? "desligado neste iPad" : says[c.icon]}\n${c.ntfy === "off" ? "○" : "●"} ntfy: ${says[c.ntfy]}` +
      (old ? `\n● Ícone antigo (termpad): ligado em ${old} aparelho${old > 1 ? "s" : ""}` : "") +
      (!paused && c.icon !== "off" && c.ntfy !== "off"
        ? "\n\nCom os dois ligados, cada aviso chega duas vezes. Sugestão: desligue o ntfy, se nenhum outro aparelho seu usa esse canal."
        : "") +
      (c.icon === "off" && !paused && g.webkit?.messageHandlers?.termpadSettings
        ? "\n\nJá tem o ícone TP Avisos? Abra-o e ligue este computador. Se não tem, toque em Configurar TP Avisos e depois em “Configurar avisos no Safari”."
        : "") +
      (old
        ? "\n\nO ícone antigo avisa por conta própria. Se ele está ou esteve neste iPad, desligue para não receber o mesmo aviso repetido. Se você usa o termpad por ele em outro aparelho, deixe ligado."
        : ""),
    null,
    [
      ...(c.icon === "here"
        ? [
            { label: "Testar TP Avisos", run: () => testIcon([store.get(STORE.iconHere) ?? ""]) },
            { label: "Desligar TP Avisos", run: turnOffIcon },
          ]
        : paused
          ? [{ label: "Ligar TP Avisos", primary: true, run: turnOnIcon }]
        : c.icon === "on"
          ? [{ label: "Confirmar TP Avisos", primary: true, run: () => testIcon(c.toConfirm) }]
          : [{ label: "Configurar TP Avisos", primary: true, run: showAvisosSetup }]),
      ...(c.ntfy === "off"
        ? [{ label: "Usar app ntfy", run: () => channelAction(turnOnNtfy) }]
        : [
            { label: "Ver ou testar ntfy", run: () => { if (pushConfig) showNtfyPanel(pushConfig.ntfy, false); } },
            { label: "Desligar ntfy", run: () => channelAction(async () => { await turnOffNtfy(); back(); }) },
          ]),
      ...(old
        ? [{ label: "Desligar ícone antigo", run: () => channelAction(async () => {
            await pushApi("old/off", "POST");
            if (pushConfig) pushConfig.oldIcons = 0;
            renderNotifyBtn();
            showChannels("Ícone antigo desligado neste computador.");
          }) }]
        : []),
      { label: "Fechar", run: hidePushPanel },
    ],
  );
}

/** Uma ação por vez; se falhar, volta ao painel dizendo. @param {() => Promise<void>} work */
async function channelAction(work) {
  if (pushBusy) return;
  pushBusy = true;
  try {
    await work();
  } catch {
    showChannels("Não consegui mudar os avisos agora. Tente de novo.");
  } finally { pushBusy = false; }
}

/**
 * Manda um aviso só para um ícone e pergunta se chegou aqui: é assim que o app sabe qual ícone é deste iPad.
 * Com mais de um ícone ligado (iPhone, outro iPad), o "não" passa para o próximo.
 * @param {string[]} ids
 */
function testIcon(ids) {
  return channelAction(async () => {
    const [id, ...rest] = ids;
    if (!id) return showChannels();
    try {
      await pushApi("icon/test", "POST", { id });
    } catch (e) {
      const status = /HTTP (\d+)/.exec(String(e))?.[1];
      if (status === "429") return showChannels("Espere alguns segundos antes de testar de novo.");
      if (status !== "404" && status !== "409") throw e;
      await refreshPush(); // o ícone foi apagado ou desligado por fora
      return showChannels("Esse ícone não recebe mais avisos.");
    }
    showPushPanel("Enviei um aviso de teste pelo TP Avisos.\n\nChegou neste iPad?", null, [
      { label: "Sim, chegou aqui", primary: true, run: async () => {
        store.set(STORE.iconHere, id);
        renderNotifyBtn();
        await askInstallHooks();
        showChannels("Pronto: este app não repete mais os avisos que o TP Avisos mostra.");
      } },
      { label: "Não chegou", run: () => {
        if (store.get(STORE.iconHere) === id) store.del(STORE.iconHere); // na dúvida, o app volta a avisar
        renderNotifyBtn();
        if (rest.length) return testIcon(rest);
        showChannels("Olhe a Central de Notificações, o modo Foco e Ajustes › Notificações › TP Avisos. Enquanto não confirmar, este app continua avisando.");
      } },
    ]);
  });
}

function turnOffIcon() {
  return channelAction(async () => {
    const r = await pushApi("icon/off", "POST", { id: store.get(STORE.iconHere) });
    if (pushConfig) Object.assign(pushConfig, { icons: r.icons, pausedIcons: r.pausedIcons });
    renderNotifyBtn();
    showChannels("TP Avisos desligado neste computador.");
  });
}

/** Religa o que `turnOffIcon` desligou, sem abrir o TP Avisos. O servidor já manda um aviso de teste. */
function turnOnIcon() {
  return channelAction(async () => {
    try {
      await pushApi("icon/on", "POST", { id: store.get(STORE.iconHere) });
    } catch (e) {
      const status = /HTTP (\d+)/.exec(String(e))?.[1];
      if (status === "429") return showChannels("Espere alguns segundos antes de ligar de novo.");
      if (status !== "404" && status !== "409") throw e;
      await refreshPush();
      return showChannels("Não dá mais para ligar por aqui: o ícone foi apagado ou mudou. Abra o TP Avisos e ligue este computador.");
    }
    await refreshPush();
    renderNotifyBtn();
    showChannels("TP Avisos ligado. Mandei um aviso de teste.");
  });
}

function showAvisosSetup() {
  const settings = g.webkit?.messageHandlers?.termpadSettings; // app anterior: só a explicação abaixo
  if (settings && location.protocol === "https:") {
    hidePushPanel();
    settings.postMessage(true);
    return;
  }
  showPushPanel(
    "TP Avisos é um ícone branco na Tela de Início, um só para todos os seus computadores.\n\n" +
      "Se você já tem o ícone: abra o TP Avisos e ligue este computador.\n\n" +
      "Se ainda não tem:\n1. Aqui no app, abra Configurar servidor (⌘,).\n2. Toque em “Configurar avisos no Safari” e siga os passos.\n\n" +
      "Depois volte ao 🔔 para confirmar o ícone neste iPad." +
      (location.protocol === "https:" ? "" : "\n\nEste servidor está salvo sem HTTPS: assim ele não entra no TP Avisos. Conecte por HTTPS ou use o ntfy."),
    null,
    [
      { label: "Voltar", run: () => showChannels() },
      { label: "Entendi", primary: true, run: hidePushPanel },
    ],
  );
}

/** No Safari: leva à tela do TP Avisos com um código próprio, de uso único, que não abre o terminal. */
function showAvisosFromSafari() {
  showPushPanel(
    "Os avisos com o iPad bloqueado chegam pelo TP Avisos, um ícone na Tela de Início só para isso.\n\nToque em Continuar e siga os passos. O link vale 3 minutos.",
    null,
    [
      { label: "Agora não", run: hidePushPanel },
      { label: "Continuar", primary: true, run: async () => {
        try {
          const res = await apiFetch("/api/avisos/code", { method: "POST", signal: AbortSignal.timeout(5000) });
          const code = res.ok ? (await res.json())?.code : null;
          if (typeof code !== "string" || !/^[A-Za-z0-9_-]{22}$/.test(code)) throw new Error("sem código");
          location.assign(`/avisos/#p=${code}`);
        } catch {
          hidePushPanel();
          flashStatus("não consegui preparar o TP Avisos; confira a conexão e tente de novo");
        }
      } },
    ],
  );
}

if (isNativeApp) {
  new MutationObserver(scheduleNativeNotice).observe(document.body, { subtree: true, attributes: true, attributeFilter: ["hidden"] });
  document.addEventListener("visibilitychange", scheduleNativeNotice);
  // Espera uma pausa na digitação; não limpa, desfoca nem reenvia o que está no terminal.
  document.addEventListener("keydown", scheduleNativeNotice);
  document.addEventListener("input", scheduleNativeNotice);
}
