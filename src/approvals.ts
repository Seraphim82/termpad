/**
 * Aprovar ou negar pelo iPad um pedido de permissão do Claude Code, do Codex, do agy ou do Gemini.
 *
 * Fluxo: o hook `PermissionRequest` (src/claude-hook.ts, argumento `approve`) chama
 * `POST /api/approval` e fica esperando. O servidor cria um pedido com ID aleatório, mostra-o
 * nas abas abertas no iPad (WebSocket autenticado) e, quando o iPad decide, responde ao hook,
 * que devolve a decisão à IA. Sem resposta no prazo = nada aprovado: a pergunta normal aparece
 * no terminal (fail-closed).
 *
 * agy e Gemini CLI (item 2, fases B e C) não têm hook que espera a decisão: a pergunta já está no
 * terminal, e a decisão do iPad vira a tecla da própria pergunta, digitada pelo servidor na aba
 * (`ANSWER_KEYS`). Prazo vencido ou pedido cancelado = nada é digitado.
 *
 * Regras:
 * - Cada decisão vale UMA vez e só para o pedido (ID de 128 bits) da própria aba; repetida,
 *   expirada, de outra aba ou com ID desconhecido é rejeitada.
 * - Não existe "permitir tudo": só "permitir uma vez" ou "negar".
 * - O que está sendo aprovado (ferramenta + comando/arquivo + diff da edição) só vai para o app, pelo canal
 *   autenticado. Nunca vai para push nem para log.
 */
import { randomBytes } from "node:crypto";
import { type ApprovalDiff, parseApprovalDiff } from "./approval-diff.ts";
import { NOTIFY_AGENTS, type NotifyAgent } from "./notify.ts";

export type ApprovalDecision = "allow" | "deny";
/** Como o pedido terminou: decidido no iPad, prazo vencido ou cancelado (hook saiu, aba fechou). */
export type ApprovalOutcome = ApprovalDecision | "expired" | "cancelled";

/**
 * Teclas que o servidor digita na aba para responder à pergunta que já está no terminal (agy e
 * Gemini). Lista fechada. `allow: null` = o iPad não mostra "Permitir" (no Gemini, o hook não
 * consegue aprovar e a tecla de "permitir uma vez" não foi conferida). Nunca Enter: se a aba já
 * tiver voltado ao shell, um Enter rodaria a linha digitada.
 * - agy 1.6.0 (conferido num pedido real em 2026-12-18): "1" = "1. Yes, run command" (uma vez);
 *   Esc = cancela ("Interrupted · What should Antigravity CLI do instead?").
 * - Gemini CLI: Esc cancela a confirmação.
 */
export const ANSWER_KEYS: Readonly<Partial<Record<NotifyAgent, { allow: string | null; deny: string }>>> = {
  agy: { allow: "1", deny: "\x1b" },
  gemini: { allow: null, deny: "\x1b" },
};

/** Quanto o hook espera a resposta do iPad (escolhido pelo usuário: 90 s). */
export const APPROVAL_WAIT_MS = 90_000;

/**
 * `timeout` do hook de aprovação no settings.json/hooks.json (segundos): a espera + folga para
 * o hook responder antes de a IA matá-lo.
 */
export const APPROVAL_HOOK_TIMEOUT_S = 100;

/** Tamanho máximo do trecho mostrado no iPad (comando, caminho, argumentos). */
export const MAX_APPROVAL_DETAIL = 2_000;

/** Texto cru maior que isto nem é aceito (o hook já manda cortado em MAX_APPROVAL_DETAIL). */
const MAX_RAW_DETAIL = 16 * 1024;

/** Limites contra pedidos em massa (um processo no shell com a chave de avisos). */
export const MAX_PENDING_PER_SESSION = 5;
export const MAX_PENDING_TOTAL = 50;

const SESSION_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const APPROVAL_ID_RE = /^[0-9a-f]{32}$/;
const TOOL_RE = /^[A-Za-z0-9_.:-]{1,80}$/;

/** Nome da ferramenta: só caracteres simples; qualquer outra coisa vira um texto fixo. */
export function sanitizeToolName(raw: unknown): string {
  return typeof raw === "string" && TOOL_RE.test(raw) ? raw : "ferramenta";
}

/**
 * Deixa o texto seguro e honesto para mostrar: caracteres de controle viram símbolos visíveis
 * (ESC → ␛), e caracteres invisíveis ou que invertem a ordem do texto (bidi, largura zero,
 * separador de linha do Notas) aparecem como ⟨U+XXXX⟩ em vez de esconder parte do comando.
 * Quebras de linha e tabs ficam. Corta em `max` caracteres (marcador incluso). Idempotente.
 */
export function sanitizeApprovalText(raw: unknown, max = MAX_APPROVAL_DETAIL): string {
  const s = typeof raw === "string" ? raw : "";
  let out = "";
  for (const ch of s.replace(/\r\n/g, "\n")) {
    const c = ch.codePointAt(0)!;
    if (ch === "\n" || ch === "\t") out += ch;
    else if (c < 0x20) out += String.fromCodePoint(0x2400 + c);
    else if (c === 0x7f) out += "␡";
    else if (
      (c >= 0x80 && c <= 0x9f) ||
      c === 0x061c ||
      (c >= 0x200b && c <= 0x200f) ||
      (c >= 0x2028 && c <= 0x202e) ||
      (c >= 0x2060 && c <= 0x2069) ||
      c === 0xfeff
    ) {
      out += `⟨U+${c.toString(16).toUpperCase().padStart(4, "0")}⟩`;
    } else out += ch;
  }
  if (out.length <= max) return out;
  const rest = out.length;
  let marker = `… (+${rest} caracteres)`;
  let cut = Math.max(0, max - marker.length);
  marker = `… (+${rest - cut} caracteres)`;
  cut = Math.max(0, max - marker.length);
  // Não corta um emoji (par substituto) ao meio.
  if (cut > 0 && /[\uD800-\uDBFF]/.test(out[cut - 1]!)) cut--;
  return (out.slice(0, cut) + marker).slice(0, max);
}

/**
 * O que está sendo aprovado, a partir do `tool_input` do pedido: o comando (Bash, apply_patch),
 * o arquivo (Edit, Write, Read...), a URL, ou os argumentos (MCP e outros).
 */
export function describeToolInput(input: unknown): string {
  if (typeof input !== "object" || input === null) return "";
  const i = input as Record<string, unknown>;
  // snake_case: Claude, Codex e Gemini. PascalCase: agy (`CommandLine`, `Path`...).
  for (const key of [
    "command",
    "CommandLine",
    "file_path",
    "notebook_path",
    "path",
    "Path",
    "AbsolutePath",
    "TargetFile",
    "DirectoryPath",
    "url",
    "Url",
    "pattern",
  ]) {
    const v = i[key];
    if (typeof v === "string" && v) return sanitizeApprovalText(v);
    if (key === "command" && Array.isArray(v) && v.every((x) => typeof x === "string")) {
      return sanitizeApprovalText(v.join(" "));
    }
  }
  let json = "";
  try {
    json = JSON.stringify(input, null, 1) ?? "";
  } catch {
    json = "";
  }
  return sanitizeApprovalText(json);
}

/**
 * A entrada da aba é uma tecla que VOCÊ apertou (letra, número, Enter, Esc, Ctrl+C, setas,
 * colagem)? O Claude Code faz consultas ao terminal (ex.: ESC [ c) e liga mouse e foco: o
 * terminal do iPad responde sozinho, e essas respostas chegam como "entrada" sem você ter
 * respondido nada. Lista positiva: qualquer outra sequência de escape não conta. Mesma regra
 * de `public/keys.js`.
 */
/** Uma sequência de controle de tecla, âncorada no começo e de tamanho fixo (sem risco de ReDoS). */
const KEY_SEQ = /^\x1b(?:\[[ABCD]|O[ABCD]|\[[1-6]~)/;

export function isUserKeystroke(data: string): boolean {
  if (!data) return false;
  if (data === "\x1b") return true; // Esc sozinho
  // Varredura linear: antes isto era uma regex com quantificadores aninhados que travava o
  // servidor por horas com uma mensagem de ~700 bytes de `\x1b[200~…\x1b[201~` repetido (ReDoS,
  // achado 31/12/2026). Agora cada token é consumido uma vez só, e o bloco de colagem usa indexOf.
  let i = 0;
  const n = data.length;
  while (i < n) {
    if (data[i] !== "\x1b") {
      i++; // caractere comum (não-ESC)
      continue;
    }
    const rest = data.slice(i);
    const seq = KEY_SEQ.exec(rest);
    if (seq) {
      i += seq[0].length;
      continue;
    }
    if (rest.startsWith("\x1b[200~")) {
      const end = data.indexOf("\x1b[201~", i + 6);
      if (end < 0) return false; // colagem sem fim: não é só tecla
      i = end + 6;
      continue;
    }
    return false; // ESC solto ou sequência desconhecida
  }
  return true;
}

export interface ApprovalRequestBody {
  session: string;
  agent: NotifyAgent;
  tool: string;
  detail: string;
  /** Mini-diff da edição (item 13). Ausente = o pedido não grava arquivo. */
  diff?: ApprovalDiff;
}

/** Valida o corpo de `POST /api/approval`. null = inválido (400). */
export function parseApprovalRequest(body: unknown): ApprovalRequestBody | null {
  if (typeof body !== "object" || body === null) return null;
  const b = body as Record<string, unknown>;
  if (typeof b.session !== "string" || !SESSION_ID_RE.test(b.session)) return null;
  let agent: NotifyAgent = "claude";
  if (b.agent !== undefined) {
    if (typeof b.agent !== "string" || !(NOTIFY_AGENTS as readonly string[]).includes(b.agent)) return null;
    agent = b.agent as NotifyAgent;
  }
  if (b.tool !== undefined && typeof b.tool !== "string") return null;
  if (b.detail !== undefined && typeof b.detail !== "string") return null;
  // O corpo aceita mais por causa do diff; o texto do pedido continua com o limite de sempre.
  if (typeof b.detail === "string" && b.detail.length > MAX_RAW_DETAIL) return null;
  const parsed: ApprovalRequestBody = {
    session: b.session,
    agent,
    tool: sanitizeToolName(b.tool),
    detail: sanitizeApprovalText(b.detail ?? ""),
  };
  if (b.diff !== undefined) {
    const diff = parseApprovalDiff(b.diff);
    if (!diff) return null; // diff estranho: não abre cartão pela metade; a pergunta fica no terminal
    parsed.diff = diff;
  }
  return parsed;
}

/**
 * Quanto vale a ferramenta contada pelo PreToolUse do agy: a pergunta (OSC 7501) chega logo depois.
 * Mais velha que isso, o cartão não abre (a ferramenta pode ser outra).
 */
export const AGENT_PROMPT_CANDIDATE_MS = 3_000;
/**
 * No modo `auto`, o agy avalia o comando antes de perguntar (uns 6 s, visto em 2026-12-30). Até este
 * prazo o cartão ainda abre, mas só se a pergunta na tela for exatamente a do comando guardado.
 */
export const AGENT_PROMPT_SLOW_MS = 60_000;
/** Quanto esperar a pergunta ser desenhada depois do OSC 7501. */
export const AGENT_PROMPT_SCREEN_MS = 1_500;

/**
 * A última pergunta do agy na saída da aba é por este comando, igual letra por letra? Espaço conta (`"a b"` e `"ab"` são
 * alvos diferentes), então um comando quebrado em duas linhas na tela não vale: fica só o aviso, sem botões.
 */
export function agyAsksFor(output: string, detail: string): boolean {
  if (!detail.trim() || /[\r\n]/.test(detail)) return false;
  const plain = output
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, "")
    .replace(/\x1b\[(\d{0,3})C/g, (_m, n: string) => " ".repeat(Number(n) || 1))
    .replace(/\x1b\[[0-9;:]*m|\x1b\[[0-2]?K/g, "")
    // Qualquer outro controle mexe no lugar do texto: vira um sinal que nenhum comando tem.
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "\0");
  const from = plain.lastIndexOf("Requesting permission for:");
  if (from < 0) return false;
  // Antes isto era uma regex só, com `([^\r\n]*?)[ \0]*` seguido de `(?:\r?\n[ \0]*)+`, cujas
  // classes se sobrepõem e davam backtracking O(n³) — uma saída preparada travava o servidor
  // (ReDoS, achado 31/12/2026). Agora é separado em passos lineares, cada `+` ancorado por `\n`.
  const seg = plain.slice(from);
  const header = /^Requesting permission for:[ \0]*\r?\n/.exec(seg);
  if (!header) return false;
  const afterHeader = seg.slice(header[0].length);
  const nl = afterHeader.search(/\r?\n/);
  if (nl < 0) return false;
  // O comando é a primeira linha depois do cabeçalho; só os espaços/`\0` das pontas saem (os do meio ficam).
  const command = afterHeader.slice(0, nl).replace(/^[ \0]+/, "").replace(/[ \0]+$/, "");
  // Depois, uma ou mais linhas (em branco ou não) e então "Run this command?". Cada volta do `+`
  // começa obrigatoriamente por `\n`, então não há sobreposição entre as voltas.
  if (!/^(?:\r?\n[ \0]*)+Run this command\?/.test(afterHeader.slice(nl))) return false;
  return command === detail.trim();
}

/** Valida o corpo de `POST /api/agent-prompt` (só agy e Gemini). null = inválido (400). */
export function parseAgentPromptRequest(body: unknown): ApprovalRequestBody | null {
  const parsed = parseApprovalRequest(body);
  if (!parsed || !ANSWER_KEYS[parsed.agent]) return null;
  return parsed;
}

/** O que aconteceu com um pedido de aprovação, para uma linha no log do servidor. */
export interface ApprovalLogInfo {
  agent: NotifyAgent;
  /** Já passado por sanitizeToolName (só caracteres simples). */
  tool: string;
  /** "no-session" = a aba do pedido não existe mais; "no-viewer" = ninguém via a aba e o push não foi. */
  outcome: ApprovalOutcome | "no-session" | "no-viewer";
  waitedMs: number;
  /** Aparelhos com a aba aberta quando o pedido chegou. */
  viewers: number;
  push: "sent" | "disabled" | "failed" | "throttled" | "-";
}

/**
 * Linha do log de um pedido de aprovação (item 11: saber depois por que um cartão não apareceu).
 * Nunca leva o comando, o texto do pedido, a sessão nem chave alguma: só agente, ferramenta,
 * resultado, espera, aparelhos e push.
 */
export function approvalLogLine(i: ApprovalLogInfo): string {
  const tool = sanitizeToolName(i.tool);
  const secs = (Math.max(0, i.waitedMs) / 1000).toFixed(1);
  const viewers = Number.isFinite(i.viewers) ? Math.max(0, Math.floor(i.viewers)) : 0;
  return `aprovação: ${i.agent} ${tool} → ${i.outcome} em ${secs}s (aparelhos na aba: ${viewers}, push: ${i.push})`;
}

/** O que o app recebe de um pedido (nada além disso sai do servidor). */
export interface ApprovalView {
  id: string;
  agent: NotifyAgent;
  tool: string;
  detail: string;
  /** Milissegundos que faltam (o relógio do iPad pode estar diferente do Mac). */
  ms: number;
  /** true = sem botão "Permitir" (Gemini). Ausente = os dois botões. */
  noAllow?: boolean;
  diff?: ApprovalDiff;
  /** true = este pedido também sai por push (o app decide se ainda precisa da notificação local). */
  pushed?: boolean;
}

interface Pending {
  id: string;
  sessionId: string;
  agent: NotifyAgent;
  tool: string;
  detail: string;
  noAllow?: boolean;
  diff?: ApprovalDiff;
  expiresAt: number;
  timer: NodeJS.Timeout;
  onSettle: (outcome: ApprovalOutcome) => void;
}

/** Pedidos de aprovação esperando o iPad. */
export class ApprovalStore {
  private readonly pending = new Map<string, Pending>();
  private readonly maxPerSession: number;
  private readonly maxTotal: number;
  private readonly now: () => number;
  private readonly newId: () => string;

  constructor(opts: { maxPerSession?: number; maxTotal?: number; now?: () => number; newId?: () => string } = {}) {
    this.maxPerSession = opts.maxPerSession ?? MAX_PENDING_PER_SESSION;
    this.maxTotal = opts.maxTotal ?? MAX_PENDING_TOTAL;
    this.now = opts.now ?? (() => Date.now());
    this.newId = opts.newId ?? (() => randomBytes(16).toString("hex"));
  }

  /**
   * Cria um pedido que termina sozinho em `ttlMs` ("expired"). `onSettle` é chamado uma única
   * vez, com o resultado. null = limite de pedidos atingido.
   */
  create(
    sessionId: string,
    req: { agent: NotifyAgent; tool: string; detail: string; noAllow?: boolean; diff?: ApprovalDiff },
    ttlMs: number,
    onSettle: (outcome: ApprovalOutcome) => void,
  ): ApprovalView | null {
    if (this.pending.size >= this.maxTotal) return null;
    if (this.pendingFor(sessionId).length >= this.maxPerSession) return null;
    let id = this.newId();
    while (this.pending.has(id)) id = this.newId();
    const timer = setTimeout(() => this.settle(id, "expired"), Math.max(1, ttlMs));
    timer.unref();
    const p: Pending = { id, sessionId, ...req, expiresAt: this.now() + ttlMs, timer, onSettle };
    this.pending.set(id, p);
    return this.view(p);
  }

  /**
   * Decisão do iPad. Só vale para um pedido ainda aberto e DA MESMA aba; depois de usada, o ID
   * deixa de existir (repetir é rejeitado). Devolve se foi aceita.
   */
  decide(id: unknown, sessionId: string, decision: unknown): boolean {
    if (typeof id !== "string" || !APPROVAL_ID_RE.test(id)) return false;
    if (decision !== "allow" && decision !== "deny") return false;
    const p = this.pending.get(id);
    if (!p || p.sessionId !== sessionId) return false;
    if (decision === "allow" && p.noAllow) return false; // cartão sem "Permitir": nada é aprovado
    if (this.now() >= p.expiresAt) {
      this.settle(id, "expired");
      return false;
    }
    return this.settle(id, decision);
  }

  /** Encerra um pedido sem decisão (o hook desistiu, a aba fechou). */
  cancel(id: string): boolean {
    return this.settle(id, "cancelled");
  }

  /** Encerra todos os pedidos de uma aba (ela foi fechada). */
  cancelSession(sessionId: string): void {
    for (const p of [...this.pending.values()]) if (p.sessionId === sessionId) this.settle(p.id, "cancelled");
  }

  /** Pedidos abertos de uma aba, do mais antigo para o mais novo (o iPad recebe ao conectar). */
  pendingFor(sessionId: string): ApprovalView[] {
    const out: ApprovalView[] = [];
    for (const p of this.pending.values()) if (p.sessionId === sessionId) out.push(this.view(p));
    return out;
  }

  get size(): number {
    return this.pending.size;
  }

  /** Encerra tudo (servidor desligando): ninguém fica pendurado. */
  cancelAll(): void {
    for (const id of [...this.pending.keys()]) this.settle(id, "cancelled");
  }

  private view(p: Pending): ApprovalView {
    const v: ApprovalView = { id: p.id, agent: p.agent, tool: p.tool, detail: p.detail, ms: Math.max(0, p.expiresAt - this.now()) };
    if (p.noAllow) v.noAllow = true;
    if (p.diff) v.diff = p.diff;
    return v;
  }

  private settle(id: string, outcome: ApprovalOutcome): boolean {
    const p = this.pending.get(id);
    if (!p) return false;
    this.pending.delete(id);
    clearTimeout(p.timer);
    p.onSettle(outcome);
    return true;
  }
}
