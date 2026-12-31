/**
 * Servidor HTTP + WebSocket.
 *
 * - GET das rotas fixas em `static.ts` → interface web (pública, sem segredos).
 * - WebSocket em /ws?token=...&session=...&cols=..&rows=.. → terminal (exige token).
 */
import { createServer as createHttpServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { createReadStream, readFileSync } from "node:fs";
import type { Duplex } from "node:stream";
import { WebSocketServer, WebSocket } from "ws";
import { verifyToken } from "./auth.ts";
import { clampDim, encode, parseClientMessage, parseResumeFrom, MAX_INPUT_CHARS } from "./protocol.ts";
import { localAddresses } from "./qr.ts";
import { type Session, SessionManager, sanitizeSessionName, type SpawnPty, type Viewer } from "./sessions.ts";
import type { AgyStatus } from "./osc-status.ts";
import { applyHostMark, applyHostName, hasHostTexts, applyVersion, assetVersion, resolveRoute } from "./static.ts";
import { MAX_DOWNLOAD_BYTES, resolveSafeDownloadPath } from "./downloads.ts";
import { MAX_UPLOAD_BYTES, streamUpload } from "./uploads.ts";
import { displayPath, listDir, MAX_TEXT_BYTES, readText, undoLastSave, writeTextAtomic, type FileError } from "./files.ts";
import { resolveInsideRoot } from "./safe-path.ts";
import { GitService, type GitError } from "./git.ts";
import type { PortShares } from "./port-share.ts";
import { processCwd } from "./proc-cwd.ts";
import { resolveSessionCwd } from "./session-cwd.ts";
import type { NewProject } from "./new-project.ts";
import type { StartOption } from "./start-options.ts";
import {
  loadWorkspaces,
  parseSaveRequest,
  removeWorkspace,
  sanitizeWorkspaceDir,
  sanitizeWorkspaceName,
  saveWorkspaces,
  upsertWorkspace,
  type Workspace,
} from "./workspaces.ts";
import { TERMPAD_VERSION } from "./version.ts";
import type { UpdateAllRunner } from "./update-all.ts";
import type { RedeployRunner } from "./redeploy.ts";
import type { PushChannels } from "./push-channels.ts";
import { type Avisos, type AvisosResult, HERE, isAvisosOrigin } from "./avisos.ts";
import { createPairingCode, PAIRING_TTL_MS, redeemPairingCode } from "./pairing.ts";
import { isTailscaleIp } from "./net.ts";
import type { ApprovalDiff } from "./approval-diff.ts";
import {
  AGENT_PROMPT_CANDIDATE_MS,
  AGENT_PROMPT_SCREEN_MS,
  AGENT_PROMPT_SLOW_MS,
  agyAsksFor,
  ANSWER_KEYS,
  APPROVAL_WAIT_MS,
  type ApprovalLogInfo,
  approvalLogLine,
  type ApprovalRequestBody,
  ApprovalStore,
  isUserKeystroke,
  parseAgentPromptRequest,
  parseApprovalRequest,
} from "./approvals.ts";
import { createNotifyThrottle, type HookKind, type NotifyAgent, type NotifyKind, parseNotifyRequest, PERMISSION_REPEAT_MS, type PushResult, shouldPush, systemMark } from "./notify.ts";
import { AgentBoard, type AgentEvent } from "./agent-state.ts";
import type { AgentsRow } from "./protocol.ts";
import { emptyUsageReport, type UsageReport } from "./usage.ts";
import { continueMarks, parseMarkRequest, resendMark, sendMark } from "./mark.ts";
import { MarkStore } from "./marks.ts";

export interface ServerOptions {
  token: string;
  spawn: SpawnPty;
  sessionTtlMs: number;
  scrollbackChars: number;
  /** Prefixo do nome automático das abas (padrão "zsh"). */
  shellName?: string;
  /** Sistema informado ao app em GET /api/version (padrão: o deste computador). */
  platform?: NodeJS.Platform;
  /** Reinstalação do app iOS pelo botão do iPad (só no macOS; ausente = 503). */
  redeploy?: RedeployRunner;
  updateAll?: UpdateAllRunner;
  /** Pasta onde uploads do iPad são salvos (opcional; padrão ~/termpad-uploads). */
  uploadDir?: string;
  /** Pasta raiz permitida para downloads Mac → iPad (opcional; padrão desabilitado se omitido). */
  downloadDir?: string;
  /** Raiz permitida do navegador/editor de arquivos (ausente = rotas /api/files/* dão 503). */
  filesDir?: string;
  /** Git pelo iPad (dentro de `filesDir`). Padrão: ligado junto com os arquivos; `false` desliga. */
  git?: GitService | false;
  /** Portas abertas no Mac e liberação temporária no Tailscale. Ausente = rotas /api/ports dão 503. */
  ports?: PortShares;
  /** Pasta das versões anteriores (Desfazer). Ausente = editor só lê (gravar dá 503). */
  backupDir?: string;
  /** Arquivo dos workspaces (item 8). Ausente = rotas /api/workspaces dão 503. */
  workspacesFile?: string;
  /** Acha a pasta atual do shell da aba (para `arquivo:linha` relativo). Padrão: lsof/proc. */
  processCwd?: (pid: number | undefined) => Promise<string | null>;
  /** IAs deste computador, para o cartão da aba nova. Ausente = GET /api/start dá 503 (sem cartão). */
  startOptions?: () => Promise<StartOption[]>;
  /** Uso de cota das IAs (item 5 da 2.6). Ausente = todas "sem informação". */
  usage?: () => Promise<UsageReport>;
  /** Cria a pasta do "Novo projeto". Ausente = a opção não aparece e POST /api/projects dá 503. */
  newProject?: (name: unknown) => NewProject;
  /** O shell da aba está parado no prompt? Padrão: pergunta ao sistema (os testes trocam). */
  shellIdle?: (pid: number | undefined) => Promise<boolean>;
  frontArgs?: (pid: number | undefined) => Promise<string>;
  /** Versão dos arquivos da página (testes); padrão: `assetVersion`. */
  pageVersion?: () => string;
  /** Limite máximo em bytes por download (padrão 50 MB). */
  maxDownloadBytes?: number;
  /** Limite máximo em bytes por upload (padrão 20 MB). */
  maxUploadBytes?: number;
  /** Máximo de uploads simultâneos aceitos antes de responder 429 (padrão 5). */
  maxConcurrentUploads?: number;
  /** Intervalo do ping que detecta iPad desconectado sem aviso (ms). */
  heartbeatMs?: number;
  /** Limite máximo de sessões simultâneas (protege contra exaustão de PTYs). */
  maxSessions?: number;
  /** Máximo de falhas 401 por IP em 1 minuto antes de responder 429. */
  maxAuthFailuresPerMin?: number;
  /** Hostnames extras permitidos no header Host (anti-DNS rebinding). */
  allowedHosts?: string[];
  /** Confia em Tailscale-User-Login / X-Forwarded-For vindos de loopback (modo tailscale serve). */
  trustLoopbackProxy?: boolean;
  /**
   * Chave só para `POST /api/notify` e `POST /api/approval` (vai no ambiente dos shells como TERMPAD_NOTIFY_KEY, para o
   * hook do Claude Code). Não abre nenhuma outra rota nem o WebSocket. Ausente = só o token vale.
   */
  notifyKey?: string;
  /** Quanto um pedido de aprovação espera o iPad antes de desistir (padrão 90 s). */
  approvalWaitMs?: number;
  /** Linha de log (o que aconteceu com cada pedido de aprovação). Ausente = não registra. */
  log?: (line: string) => void;
  /** Envia o push (Web Push/ntfy) de um aviso do Claude ou do Codex. Ausente = só o aviso dentro do app. */
  push?: (kind: NotifyKind, agent: NotifyAgent) => Promise<PushResult>;
  /** Controle dos avisos pelo botão 🔔 (Web Push, ntfy, hooks). Ausente = rotas /api/push/* dão 503. */
  channels?: PushChannels;
  /** Tela do ícone "TP Avisos". Ausente = rotas /api/avisos/* dão 503. */
  avisos?: Avisos;
  /** Código de pareamento de uso único (~/.termpad/pairing.json). Ausente = /api/pair dá 503. */
  pairingFile?: string;
}

export interface TermpadServer {
  http: Server;
  sessions: SessionManager;
  close(): Promise<void>;
}

const SECURITY_HEADERS = {
  "Cache-Control": "no-store", // o app do iPad não pode guardar versão velha
  "Referrer-Policy": "no-referrer", // o token pode estar na URL
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Content-Security-Policy":
    "default-src 'self'; connect-src 'self' ws: wss:; style-src 'self' 'unsafe-inline'; img-src 'self' data:",
};

const MAX_API_BODY_BYTES = 4096;
/** Mudanças seguidas no painel dos agentes viram uma única mensagem `ag` (ms). */
const AGENTS_BROADCAST_MS = 150;
/** Salvar workspace: até 9 abas com nome e id de sessão (bem abaixo disto). */
const MAX_WORKSPACE_BODY_BYTES = 16 * 1024;
/** Pedido de aprovação: comando (2.000 caracteres) + mini-diff (24 mil caracteres, 200 linhas), já escapados pelo JSON. */
const MAX_APPROVAL_BODY_BYTES = 192 * 1024;
/** Corpo das rotas de git: mensagem de commit (10 mil caracteres) ou lista de caminhos, já escapados pelo JSON. */
const MAX_GIT_BODY_BYTES = 256 * 1024;
const DEFAULT_MAX_SESSIONS = 20;
const DEFAULT_MAX_CONCURRENT_UPLOADS = 5;
const DEFAULT_MAX_AUTH_FAILURES = 20;
const AUTH_WINDOW_MS = 60_000;
const MAX_TRACKED_IPS = 1000;

/** Limita tentativas falhas de autenticação por IP (proteção contra força bruta local). */
class AuthRateLimiter {
  private readonly hits = new Map<string, number[]>();
  private readonly maxPerMin: number;

  constructor(maxPerMin: number) {
    this.maxPerMin = maxPerMin;
  }

  private prune(ip: string, now: number): number[] {
    const list = (this.hits.get(ip) ?? []).filter((t) => now - t < AUTH_WINDOW_MS);
    if (list.length === 0) this.hits.delete(ip);
    else this.hits.set(ip, list);
    return list;
  }

  private sweepIfFull(now: number): void {
    if (this.hits.size < MAX_TRACKED_IPS) return;
    for (const ip of this.hits.keys()) this.prune(ip, now);
    if (this.hits.size >= MAX_TRACKED_IPS) {
      const oldest = this.hits.keys().next().value;
      if (oldest !== undefined) this.hits.delete(oldest);
    }
  }

  isBlocked(ip: string): boolean {
    return this.prune(ip, Date.now()).length >= this.maxPerMin;
  }

  recordFailure(ip: string): void {
    const now = Date.now();
    this.sweepIfFull(now);
    const list = this.prune(ip, now);
    list.push(now);
    this.hits.set(ip, list);
  }

  /** Acertou a chave: zera as falhas deste IP, para um erro de digitação anterior não atrapalhar. */
  clear(ip: string): void {
    this.hits.delete(ip);
  }
}

/** Extrai o hostname (sem porta) de um header Host. */
export function extractHostname(hostHeader: string | undefined): string | null {
  if (!hostHeader) return null;
  try {
    return new URL(`http://${hostHeader}`).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * Valida que o header Host pertence à máquina local, ao Tailscale (*.ts.net) ou
 * à lista explicitamente autorizada — bloqueando ataques de DNS rebinding.
 */
export function isAllowedHost(hostHeader: string | undefined, extraAllowed: Iterable<string> = []): boolean {
  const hostname = extractHostname(hostHeader);
  if (!hostname) return false;
  if (hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1" || hostname === "[::1]") {
    return true;
  }
  if (hostname.endsWith(".ts.net") && hostname.length > ".ts.net".length) {
    return true;
  }
  for (const h of extraAllowed) {
    if (h.toLowerCase() === hostname) return true;
  }
  return false;
}

/** Valida que o header Origin (quando enviado por navegadores) bate com o Host do servidor (anti-CSWSH). */
export function isAllowedOrigin(origin: string | undefined, host: string | undefined): boolean {
  if (!origin) return true; // clientes não-browser (CLI/testes) não enviam Origin
  if (!host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

/**
 * Endereço do pedido, ou null se não for um caminho comum. `//x:99999` e `http://[` fazem `new URL` lançar erro, e isso
 * acontecia antes de conferir a chave: um pedido só, sem acesso nenhum, encerrava o servidor e fechava as abas.
 */
export function requestUrl(raw: string | undefined): URL | null {
  if (!raw || raw[0] !== "/" || raw[1] === "/" || raw[1] === "\\") return null;
  try {
    return new URL(raw, "http://x");
  } catch {
    return null;
  }
}

function isLoopbackAddress(addr: string | undefined): boolean {
  return addr === "127.0.0.1" || addr === "::1" || addr === "::ffff:127.0.0.1";
}

/** Faixa IPv6 do Tailscale (fd7a:115c:a1e0::/48): o túnel WireGuard também cifra por aqui. */
function isTailscaleIpv6(addr: string): boolean {
  return addr.toLowerCase().startsWith("fd7a:115c:a1e0:");
}

/**
 * O transporte está protegido contra escuta na rede? É seguro quando a conexão vem do próprio
 * computador (loopback — mesma máquina, ou o proxy HTTPS do Tailscale, que termina o TLS em
 * 127.0.0.1), de um endereço do Tailscale (o túnel WireGuard cifra tudo, mesmo em "HTTP"), ou
 * do Host `*.ts.net` atrás do proxy confiável. Uma conexão HTTP direta numa rede local comum
 * (ex.: 192.168.x) NÃO é segura: ali a chave viajaria aberta. Serve para recusar o pareamento
 * nesse caso — defesa a mais, sem atrapalhar o uso normal por Tailscale ou localhost.
 */
export function isSecureTransport(
  req: Pick<IncomingMessage, "headers" | "socket">,
  trustLoopbackProxy = false,
): boolean {
  const remote = req.socket.remoteAddress;
  if (isLoopbackAddress(remote)) return true;
  if (remote) {
    const v4 = remote.replace(/^::ffff:/i, "");
    if (isTailscaleIp(v4) || isTailscaleIpv6(remote)) return true;
  }
  if (trustLoopbackProxy) {
    const host = extractHostname(req.headers.host);
    if (host && host.endsWith(".ts.net")) return true;
  }
  return false;
}

/**
 * Determina a chave de cliente para o AuthRateLimiter.
 * Só confia em Tailscale-User-Login / X-Forwarded-For quando `trustLoopbackProxy` está ativo
 * (modo `tailscale serve` com `TERMPAD_PUBLIC_URL`) E a conexão vem de loopback.
 */
export function resolveClientKey(
  remoteAddress: string | undefined,
  headers: Record<string, string | string[] | undefined>,
  trustLoopbackProxy = false,
): string {
  const remote = remoteAddress ?? "unknown";
  if (!trustLoopbackProxy || !isLoopbackAddress(remoteAddress)) return remote;

  const tsUser = headers["tailscale-user-login"];
  if (typeof tsUser === "string" && tsUser.trim()) {
    return `ts:${tsUser.trim().toLowerCase()}`;
  }
  const xff = headers["x-forwarded-for"];
  if (typeof xff === "string" && xff.trim()) {
    // Usa o ÚLTIMO IP da lista (acrescentado pelo proxy local), nunca o primeiro (forjável pelo cliente).
    const parts = xff
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const last = parts.at(-1);
    if (last) return `xff:${last}`;
  }
  return remote;
}

function isAuthorized(req: IncomingMessage, token: string, extraSecret?: string): boolean {
  const header = req.headers.authorization ?? "";
  if (!header.startsWith("Bearer ")) return false;
  const received = header.slice("Bearer ".length);
  // Compara com os dois sempre (tempo constante, sem atalho que revele qual segredo bateu).
  const okToken = verifyToken(received, token);
  const okExtra = extraSecret ? verifyToken(received, extraSecret) : false;
  return okToken || okExtra;
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res
    .writeHead(status, { ...SECURITY_HEADERS, "Content-Type": "application/json; charset=utf-8" })
    .end(JSON.stringify(body));
}

function readJsonBody(req: IncomingMessage, maxBytes = MAX_API_BODY_BYTES): Promise<unknown> {
  return new Promise((resolve) => {
    let total = 0;
    const chunks: Buffer[] = [];
    let aborted = false;
    req.on("data", (chunk: Buffer) => {
      total += chunk.length;
      if (total > maxBytes) {
        aborted = true;
        resolve(null);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (aborted) return;
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        resolve(null);
      }
    });
    req.on("error", () => resolve(null));
  });
}

/** Pedido feito neste computador, sem passar por proxy (o HTTPS do Tailscale acrescenta X-Forwarded-For). */
export function isSameMachine(req: Pick<IncomingMessage, "headers" | "socket">): boolean {
  const { remoteAddress, localAddress } = req.socket;
  return remoteAddress !== undefined && remoteAddress === localAddress && req.headers["x-forwarded-for"] === undefined;
}

export function createServer(opts: ServerOptions): TermpadServer {
  const maxSessions = opts.maxSessions ?? DEFAULT_MAX_SESSIONS;
  const maxUploadBytes = opts.maxUploadBytes ?? MAX_UPLOAD_BYTES;
  const maxDownloadBytes = opts.maxDownloadBytes ?? MAX_DOWNLOAD_BYTES;
  const maxConcurrentUploads = opts.maxConcurrentUploads ?? DEFAULT_MAX_CONCURRENT_UPLOADS;
  const trustLoopbackProxy = Boolean(opts.trustLoopbackProxy);
  const clientIp = (req: IncomingMessage): string =>
    resolveClientKey(req.socket.remoteAddress, req.headers, trustLoopbackProxy);
  let activeUploads = 0;
  const markStore = opts.uploadDir ? new MarkStore(opts.uploadDir) : null;
  // Telas marcadas (3.1): o que cada conversa de IA de cada aba já conhece, por tela e envio. `sent` espera a conversa se identificar.
  const markTold = new Map<string, { runs: Map<string, { known: Set<string>; offered: string[] }>; sent: Set<string> }>();
  const toldIn = (session: string) => {
    for (const id of markTold.keys()) if (!sessions.has(id)) markTold.delete(id);
    const t = markTold.get(session) ?? { runs: new Map<string, { known: Set<string>; offered: string[] }>(), sent: new Set<string>() };
    markTold.set(session, t);
    return t;
  };
  const markReminder = (session: string, run: string): string | null => {
    if (!markStore) return null;
    try {
      const t = toldIn(session);
      const open = markStore.codes(); // o que já saiu da lista não precisa ser lembrado
      const known = new Set([...(t.runs.get(run)?.known ?? []), ...t.sent].filter((c) => open.has(c)));
      t.sent.clear();
      const r = markStore.reminder(known);
      t.runs.delete(run); // volta para o fim: a mais antiga é a que sai
      t.runs.set(run, { known, offered: r?.codes ?? [] });
      if (t.runs.size > 10) t.runs.delete(t.runs.keys().next().value!);
      return r?.text ?? null;
    } catch {
      return null; // lembrete é ajuda: nunca atrapalha o pedido da pessoa
    }
  };
  /** O hook entregou o lembrete à IA. Sem esta confirmação, a próxima mensagem lembra de novo. */
  const confirmMarks = (session: string, run: string) => {
    const r = markTold.get(session)?.runs.get(run);
    for (const code of r?.offered.splice(0) ?? []) r!.known.add(code);
  };
  const expireMarks = () => {
    try { markStore?.expire(); } catch { /* sem acesso à pasta agora: tenta na próxima */ }
  };
  const markTimer = setInterval(expireMarks, 6 * 60 * 60 * 1000);
  markTimer.unref();
  const applyMarks = () => {
    try { markStore?.applyRequests(); } catch { /* sem acesso à pasta agora: tenta na próxima */ }
  };
  applyMarks(); // antes de apagar por prazo: a pessoa pode ter decidido com o servidor desligado
  expireMarks();
  const decisionTimer = setInterval(applyMarks, 500);
  decisionTimer.unref();
  const notifyThrottle = createNotifyThrottle();
  const approvals = new ApprovalStore();
  const approvalWaitMs = opts.approvalWaitMs ?? APPROVAL_WAIT_MS;
  const authLimiter = new AuthRateLimiter(opts.maxAuthFailuresPerMin ?? DEFAULT_MAX_AUTH_FAILURES);
  const sessions = new SessionManager(opts.spawn, {
    ttlMs: opts.sessionTtlMs,
    scrollbackChars: opts.scrollbackChars,
    shellName: opts.shellName,
    shellIdle: opts.shellIdle,
    frontArgs: opts.frontArgs,
  });

  // Painel dos agentes (item 9): estado de cada aba, para TODOS os aparelhos conectados.
  let agentsTimer: NodeJS.Timeout | undefined;
  const scheduleAgentsBroadcast = () => {
    if (agentsTimer) return;
    agentsTimer = setTimeout(() => {
      agentsTimer = undefined;
      const msg = encode({ t: "ag", s: agentRows() });
      for (const client of wss.clients) if (client.readyState === WebSocket.OPEN) client.send(msg);
    }, AGENTS_BROADCAST_MS);
    agentsTimer.unref();
  };
  const agents = new AgentBoard({ onChange: scheduleAgentsBroadcast });
  sessions.onChange((change) => {
    if (change.type === "closed") agents.remove(change.id);
    scheduleAgentsBroadcast();
  });
  // agy (item 2, fase B): o PreToolUse conta qual ferramenta vem a seguir (só na memória, por 3 s)
  // e o OSC 7501 `blocked:permission` diz quando o próprio agy parou para perguntar.
  const agyCandidates = new Map<string, { tool: string; detail: string; diff?: ApprovalDiff; at: number }>();
  const agyStatus = new Map<string, AgyStatus>();
  /** Muda a cada estado novo do agy e a cada tecla sua na aba: o que esperava pela pergunta anterior não vale mais. */
  const agyTurn = new Map<string, number>();
  const nextAgyTurn = (id: string): number => {
    const n = (agyTurn.get(id) ?? 0) + 1;
    agyTurn.set(id, n);
    return n;
  };
  sessions.onChange((change) => {
    if (change.type === "closed") {
      agyCandidates.delete(change.id);
      agyStatus.delete(change.id);
      agyTurn.delete(change.id);
    }
  });
  sessions.onAgyStatus((id, status) => {
    const prev = agyStatus.get(id);
    if (status === prev) return;
    agyStatus.set(id, status);
    const turn = nextAgyTurn(id);
    const type = status === "working" ? "start" : status === "done" || status === "failed" ? "stop" : status;
    // Saiu da pergunta (respondeu no terminal, o agy seguiu): o cartão perde o sentido e nada é digitado.
    // Cancela antes do estado novo para um `idle` não voltar a "rodando".
    if (prev === "permission" && status !== "permission") approvals.cancelSession(id);
    agents.apply(id, { type, agent: "agy" });
    const session = sessions.get(id);
    // Terminou, ou parou para perguntar no meio da tarefa: o mesmo aviso que o Claude e o Codex mandam pelos hooks.
    // Só saindo de "trabalhando": abrir o agy, entrar na conta ou ficar parado não avisam.
    if (session && prev === "working" && (type === "stop" || type === "waiting")) {
      deliverNotice(session, status === "failed" ? "error" : type, "agy");
    }
    if (status !== "permission" || prev === "permission") return;
    if (!session || approvals.pendingFor(id).length > 0) return;
    const cand = agyCandidates.get(id);
    agyCandidates.delete(id);
    const age = cand ? Date.now() - cand.at : Infinity;
    if (cand && age <= AGENT_PROMPT_SLOW_MS) {
      const open = () => void openKeyApproval(session, { session: id, agent: "agy", tool: cand.tool, detail: cand.detail, ...(cand.diff ? { diff: cand.diff } : {}) }, turn);
      if (age <= AGENT_PROMPT_CANDIDATE_MS) return open();
      // O agy demorou a perguntar: o cartão só abre se a tela pergunta por este mesmo comando.
      const from = session.outputEnd;
      const until = Date.now() + AGENT_PROMPT_SCREEN_MS;
      const check = () => {
        if (sessions.get(id) !== session || agyTurn.get(id) !== turn) return; // já respondeu, fechou ou é outra pergunta
        if (approvals.pendingFor(id).length > 0) return;
        if (agyAsksFor(session.outputSince(from), cand.detail)) return open();
        if (Date.now() >= until) return deliverNotice(session, "waiting", "agy");
        setTimeout(check, 100).unref();
      };
      setTimeout(check, 50).unref();
      return;
    }
    // Sem a ferramenta do hook (hook não instalado, pergunta de "confiar nesta pasta" ou um OSC
    // impresso por qualquer programa): só o aviso "esperando você", sem botões que digitam.
    deliverNotice(session, "waiting", "agy");
  });

  /** Aviso na aba + push (textos fixos), com o mesmo limite de excesso dos hooks. */
  function deliverNotice(session: Session, kind: NotifyKind, agent: NotifyAgent): void {
    // O aviso visto só na tela não gasta a vez do push: a pessoa pode bloquear o iPad logo depois.
    const push = shouldPush(kind, session.visibleViewerCount);
    if (!notifyThrottle.allow(`${agent}|${kind}|${session.id}|${push ? "push" : "aba"}`)) return;
    session.notify(kind, agent, Boolean(opts.push) && push);
    if (opts.push && push) void opts.push(kind, agent).catch(() => {});
  }

  /**
   * agy e Gemini: a pergunta já está no terminal. Abre o cartão no iPad e, se você decidir lá, digita
   * a tecla da própria pergunta (ANSWER_KEYS) na aba. Prazo vencido, pedido cancelado (tecla sua na
   * aba, a aba fechou) ou o agy que já saiu da pergunta = nada é digitado.
   */
  async function openKeyApproval(session: Session, req: ApprovalRequestBody, turn?: number): Promise<void> {
    const keys = ANSWER_KEYS[req.agent];
    if (!keys) return;
    const startedAt = Date.now();
    const viewers = session.viewerCount;
    let push: PushResult | "throttled" | "-" = "-";
    const view = approvals.create(session.id, { ...req, noAllow: keys.allow === null }, approvalWaitMs, (outcome) => {
      opts.log?.(approvalLogLine({ agent: req.agent, tool: req.tool, outcome, waitedMs: Date.now() - startedAt, viewers, push }));
      const live = sessions.get(session.id);
      if (live) {
        agents.apply(session.id, { type: "approval-done", agent: req.agent, outcome, pendingLeft: approvals.pendingFor(session.id).length });
        live.approvalDone(view!.id, outcome);
        const key = outcome === "allow" ? keys.allow : outcome === "deny" ? keys.deny : null;
        const stillAsking = req.agent !== "agy" || (agyStatus.get(session.id) === "permission" && agyTurn.get(session.id) === turn);
        if (key && stillAsking) live.write(key);
      }
    });
    if (!view) return;
    agents.apply(session.id, hookEvent("permission", req.agent));
    const pushed = Boolean(opts.push) && notifyThrottle.allow(`${req.agent}|permission|${session.id}`, PERMISSION_REPEAT_MS);
    session.requestApproval({ ...view, pushed });
    if (!opts.push) push = "disabled";
    else if (pushed) {
      push = await opts.push("permission", req.agent).catch((): PushResult => "failed");
    } else push = "throttled";
  }

  /** `np`: o próximo aviso também sai por push. Leva os ícones ligados agora, lidos na hora. */
  function pushedMark(): string {
    let i: string[] = [];
    try {
      i = opts.avisos?.icons().flatMap((x) => (x.on ? [x.id] : [])) ?? [];
    } catch {} // sem a lista o app pode repetir o aviso, nunca perder
    return encode(i.length ? { t: "np", i } : { t: "np" });
  }

  /** Todas as abas do Mac com o estado da IA (só tipo do estado e qual IA; nada do que ela escreveu). */
  function agentRows(): AgentsRow[] {
    return sessions.list().map((info) => {
      const v = agents.view(info.id);
      return v ? { id: info.id, name: info.name, agent: v.agent, state: v.state, ago: v.ago } : { id: info.id, name: info.name };
    });
  }

  /** Evento do painel a partir de um aviso do hook. */
  const hookEvent = (kind: HookKind, agent: NotifyAgent): AgentEvent => ({ type: kind, agent });

  /** `extraSecret`: segredo adicional aceito só pela rota que o passar (ex.: chave de avisos). */
  function checkHttpAuth(req: IncomingMessage, res: ServerResponse, extraSecret?: string): boolean {
    return passAuth(req, res, () => isAuthorized(req, opts.token, extraSecret));
  }

  /** Porta única das rotas com segredo: limite de tentativas por IP e 401 iguais para todas. */
  function passAuth(req: IncomingMessage, res: ServerResponse, authorized: () => boolean): boolean {
    const ip = clientIp(req);
    if (authLimiter.isBlocked(ip)) {
      res.writeHead(429, SECURITY_HEADERS).end();
      return false;
    }
    if (!authorized()) {
      authLimiter.recordFailure(ip);
      res.writeHead(401, SECURITY_HEADERS).end();
      return false;
    }
    authLimiter.clear(ip);
    return true;
  }

  const extraAllowedHosts = (opts.allowedHosts ?? []).map((h) => h.toLowerCase());
  function checkAllowedHost(req: IncomingMessage): boolean {
    return isAllowedHost(req.headers.host, [...extraAllowedHosts, ...localAddresses()]);
  }

  // Nenhum pedido pode encerrar o servidor: ele leva junto todas as abas abertas.
  const http = createHttpServer((req, res) => {
    try {
      handleRequest(req, res);
    } catch (err) {
      console.error("[termpad] erro ao atender um pedido:", err instanceof Error ? err.message : "desconhecido");
      if (!res.headersSent) sendJson(res, 500, { error: "internal_error" });
      else res.destroy();
    }
  });

  function handleRequest(req: IncomingMessage, res: ServerResponse): void {
    if (!checkAllowedHost(req)) {
      res.writeHead(403, SECURITY_HEADERS).end("forbidden");
      return;
    }
    const parsedUrl = requestUrl(req.url);
    if (!parsedUrl) {
      req.resume();
      res.writeHead(400, SECURITY_HEADERS).end();
      return;
    }
    const pathname = parsedUrl.pathname;

    // O app pergunta "meu token vale?" para distinguir token errado de Mac fora do ar.
    if (req.method === "POST" && pathname === "/auth") {
      if (!checkHttpAuth(req, res)) return;
      res.writeHead(204, SECURITY_HEADERS).end();
      return;
    }

    if (pathname === "/api/update-all" && req.method === "POST") {
      if (!checkHttpAuth(req, res)) return;
      req.resume();
      if (!opts.updateAll) { sendJson(res, 503, { error: "update_unavailable" }); return; }
      void opts.updateAll.start().then((r) => {
        if (r.started) sendJson(res, 202, { status: "started" });
        else if (r.reason === "cooldown") sendJson(res, 429, { retryAfterSec: r.retryAfterSec });
        else sendJson(res, r.reason === "spawn_failed" ? 500 : 409, { error: r.reason });
      }).catch(() => sendJson(res, 500, { error: "update_failed" }));
      return;
    }
    // Consumir exige POST: ler/revalidar uma página não deve apagar um resultado.
    if (pathname === "/api/update-all/result" && req.method === "POST") {
      if (!checkHttpAuth(req, res)) return;
      req.resume();
      if (!opts.updateAll) { sendJson(res, 503, { error: "update_unavailable" }); return; }
      sendJson(res, 200, { result: opts.updateAll.takeResult() });
      return;
    }

    // Reinstala o app iOS (assinatura de 7 dias perto de vencer): comando fixo, um por vez + cooldown.
    if (pathname === "/api/redeploy" && req.method === "POST") {
      if (!checkHttpAuth(req, res)) return;
      req.resume();
      if (!opts.redeploy) {
        sendJson(res, 503, { error: "redeploy_unavailable" });
        return;
      }
      const r = opts.redeploy.start(clientIp(req));
      console.log(`[reinstalar] ${new Date().toISOString()} pedido recebido: ${r.started ? "iniciado" : r.reason}`);
      if (r.started) sendJson(res, 202, { status: "started" });
      else if (r.reason === "cooldown") sendJson(res, 429, { error: "cooldown", retryAfterSec: r.retryAfterSec });
      else if (r.reason === "spawn_failed") sendJson(res, 500, { error: "spawn_failed" });
      else sendJson(res, 409, { error: r.reason });
      return;
    }

    // Status da última reinstalação do app iOS (permite ao iPad avisar se o build falhou).
    if (pathname === "/api/redeploy/status" && req.method === "GET") {
      if (!checkHttpAuth(req, res)) return;
      if (!opts.redeploy) {
        sendJson(res, 503, { error: "redeploy_unavailable" });
        return;
      }
      sendJson(res, 200, opts.redeploy.status());
      return;
    }

    // Aviso do Claude Code ou do Codex (hook): entrega à aba aberta e, se ninguém estiver olhando, manda push.
    if (pathname === "/api/notify" && req.method === "POST") {
      if (!checkHttpAuth(req, res, opts.notifyKey)) return;
      void readJsonBody(req)
        .then((body) => {
          const parsed = parseNotifyRequest(body);
          if (!parsed) {
            sendJson(res, 400, { error: "invalid_notify" });
            return;
          }
          const session = parsed.session ? sessions.get(parsed.session) : undefined;
          // "start" (você mandou um pedido à IA): só muda o painel dos agentes. Nunca aviso nem push.
          if (parsed.kind === "start") {
            if (parsed.told) {
              if (session && parsed.run && isSameMachine(req)) confirmMarks(session.id, parsed.run);
              sendJson(res, 202, { delivered: 0, push: false });
              return;
            }
            // O agy já conta o próprio estado pelo terminal; dele, aqui só vem a consulta das telas marcadas.
            if (session && parsed.agent !== "agy") agents.apply(session.id, hookEvent("start", parsed.agent));
            // O lembrete traz anotações e caminhos: só para o hook deste computador, não para quem tem a chave de avisos na rede.
            const context = session && parsed.run && isSameMachine(req) ? markReminder(session.id, parsed.run) : null;
            sendJson(res, 202, { delivered: 0, push: false, ...(context ? { context } : {}) });
            return;
          }
          // Terminou ou está esperando você: nenhuma pergunta daquela aba continua aberta.
          if (session && parsed.kind !== "permission") approvals.cancelSession(session.id);
          // O painel anda mesmo quando o aviso é segurado (o limite é contra excesso de avisos e push).
          if (session) agents.apply(session.id, hookEvent(parsed.kind, parsed.agent));
          // Aprovações seguidas precisam chegar todas; só a duplicata imediata é segurada.
          const windowMs = parsed.kind === "permission" ? PERMISSION_REPEAT_MS : undefined;
          if (!notifyThrottle.allow(`${parsed.agent}|${parsed.kind}|${parsed.session ?? "-"}`, windowMs)) {
            sendJson(res, 429, { error: "too_many_notifications" });
            return;
          }
          const willPush = Boolean(opts.push) && shouldPush(parsed.kind, session?.visibleViewerCount ?? 0);
          const delivered = session ? session.notify(parsed.kind, parsed.agent, willPush) : 0;
          if (willPush) void opts.push!(parsed.kind, parsed.agent).catch(() => {});
          sendJson(res, 202, { delivered, push: willPush });
        })
        .catch(() => {
          if (!res.headersSent) sendJson(res, 500, { error: "internal_error" });
        });
      return;
    }

    // Pedido de aprovação do Claude Code ou do Codex (hook `approve`): mostra no iPad e ESPERA a
    // decisão. Responde { decision: "allow" | "deny" | "none" }; "none" = a IA pergunta no terminal.
    if (pathname === "/api/approval" && req.method === "POST") {
      if (!checkHttpAuth(req, res, opts.notifyKey)) return;
      void readJsonBody(req, MAX_APPROVAL_BODY_BYTES)
        .then(async (body) => {
          const parsed = parseApprovalRequest(body);
          // agy e Gemini não têm hook que espera: vão por /api/agent-prompt (resposta com tecla).
          if (!parsed || ANSWER_KEYS[parsed.agent]) {
            sendJson(res, 400, { error: "invalid_approval" });
            return;
          }
          const startedAt = Date.now();
          const logApproval = (outcome: ApprovalLogInfo["outcome"], viewers: number, push: ApprovalLogInfo["push"]): void => {
            opts.log?.(approvalLogLine({ agent: parsed.agent, tool: parsed.tool, outcome, waitedMs: Date.now() - startedAt, viewers, push }));
          };
          const session = sessions.get(parsed.session);
          if (!session) {
            logApproval("no-session", 0, "-");
            sendJson(res, 200, { decision: "none" });
            return;
          }
          const viewers = session.viewerCount;
          let push: PushResult | "throttled" | "-" = "-";
          let noViewer = false;
          let finished = false;
          const view = approvals.create(session.id, parsed, approvalWaitMs, (outcome) => {
            finished = true;
            logApproval(noViewer ? "no-viewer" : outcome, viewers, push);
            if (sessions.has(session.id)) {
              agents.apply(session.id, {
                type: "approval-done",
                agent: parsed.agent,
                outcome,
                pendingLeft: approvals.pendingFor(session.id).length,
              });
            }
            sessions.get(session.id)?.approvalDone(view!.id, outcome);
            if (!res.headersSent && !res.destroyed) {
              sendJson(res, 200, { decision: outcome === "allow" || outcome === "deny" ? outcome : "none" });
            }
          });
          if (!view) {
            sendJson(res, 429, { error: "too_many_approvals" });
            return;
          }
          // O hook desistiu (a IA o matou, a pessoa respondeu no terminal): o iPad esconde o pedido.
          res.on("close", () => {
            if (!finished) approvals.cancel(view.id);
          });
          agents.apply(session.id, hookEvent("permission", parsed.agent));
          const pushed = Boolean(opts.push) && notifyThrottle.allow(`${parsed.agent}|permission|${session.id}`, PERMISSION_REPEAT_MS);
          session.requestApproval({ ...view, pushed });
          // Push só com o texto fixo de sempre ("precisa da sua aprovação"); nunca o comando.
          if (!opts.push) {
            push = "disabled";
          } else if (pushed) {
            push = await opts.push("permission", parsed.agent).catch((): PushResult => "failed");
          } else {
            push = "throttled";
          }
          // Ninguém vai ver o pedido (sem aba aberta e sem push): não faz a IA esperar à toa.
          // A pergunta fica no terminal, então o painel mostra "esperando você".
          noViewer = !finished && push !== "sent" && session.viewerCount === 0;
          if (noViewer && approvals.cancel(view.id)) {
            if (sessions.has(session.id) && approvals.pendingFor(session.id).length === 0) {
              agents.apply(session.id, hookEvent("waiting", parsed.agent));
            }
          }
        })
        .catch(() => {
          if (!res.headersSent) sendJson(res, 500, { error: "internal_error" });
        });
      return;
    }

    // agy (PreToolUse: a ferramenta que vem a seguir) ou Gemini (Notification: a pergunta já está no
    // terminal). Nunca espera a decisão: responde na hora. Quem decide é a tecla na aba.
    if (pathname === "/api/agent-prompt" && req.method === "POST") {
      if (!checkHttpAuth(req, res, opts.notifyKey)) return;
      void readJsonBody(req, MAX_APPROVAL_BODY_BYTES)
        .then((body) => {
          const parsed = parseAgentPromptRequest(body);
          if (!parsed) {
            sendJson(res, 400, { error: "invalid_agent_prompt" });
            return;
          }
          const session = sessions.get(parsed.session);
          if (!session) {
            sendJson(res, 202, { shown: false });
            return;
          }
          if (parsed.agent === "agy") {
            agyCandidates.set(session.id, { tool: parsed.tool, detail: parsed.detail, ...(parsed.diff ? { diff: parsed.diff } : {}), at: Date.now() });
            sendJson(res, 202, { shown: false });
            return;
          }
          const fresh = approvals.pendingFor(session.id).length === 0;
          if (fresh) void openKeyApproval(session, parsed);
          sendJson(res, 202, { shown: fresh });
        })
        .catch(() => {
          if (!res.headersSent) sendJson(res, 500, { error: "internal_error" });
        });
      return;
    }

    // Pareamento: troca o código de uso único do QR (3 min) pelo token. É a única rota de API
    // sem token, de propósito (o aparelho ainda não tem um); usa o mesmo limite de tentativas
    // (AuthRateLimiter) e o código tem 128 bits, vale uma vez e expira.
    if (pathname === "/api/pair" && req.method === "POST") {
      const ip = clientIp(req);
      // A chave não pode sair por um transporte que alguém na rede consiga escutar.
      if (!isSecureTransport(req, trustLoopbackProxy)) {
        req.resume();
        sendJson(res, 403, { error: "insecure_transport" });
        return;
      }
      if (authLimiter.isBlocked(ip)) {
        req.resume();
        res.writeHead(429, SECURITY_HEADERS).end();
        return;
      }
      if (!opts.pairingFile) {
        req.resume();
        sendJson(res, 503, { error: "pairing_unavailable" });
        return;
      }
      const pairingFile = opts.pairingFile;
      void readJsonBody(req)
        .then((body) => {
          // Reconfere o limite depois de ler o corpo: uma rajada de pedidos simultâneos passa
          // pela primeira conferência antes de qualquer falha ser contada; aqui cada um reconta.
          if (authLimiter.isBlocked(ip)) {
            res.writeHead(429, SECURITY_HEADERS).end();
            return;
          }
          const code = typeof body === "object" && body !== null ? (body as { code?: unknown }).code : undefined;
          if (!redeemPairingCode(pairingFile, code)) {
            authLimiter.recordFailure(ip);
            sendJson(res, 401, { error: "pairing_invalid" });
            return;
          }
          authLimiter.clear(ip);
          sendJson(res, 200, { token: opts.token });
        })
        .catch(() => {
          if (!res.headersSent) sendJson(res, 500, { error: "internal_error" });
        });
      return;
    }

    // Novo código de pareamento a partir de um aparelho já conectado (ex.: levar o acesso do
    // Safari para o ícone da Tela de Início, que tem armazenamento separado). Exige o token.
    if (pathname === "/api/pair/new" && req.method === "POST") {
      if (!checkHttpAuth(req, res)) return;
      req.resume();
      // O código gerado leva ao token: não sai por um transporte que a rede consiga escutar.
      if (!isSecureTransport(req, trustLoopbackProxy)) {
        sendJson(res, 403, { error: "insecure_transport" });
        return;
      }
      if (!opts.pairingFile) {
        sendJson(res, 503, { error: "pairing_unavailable" });
        return;
      }
      const { code } = createPairingCode(opts.pairingFile);
      sendJson(res, 201, { code, expiresInSec: PAIRING_TTL_MS / 1000 });
      return;
    }

    // Ícone "TP Avisos". Criar o código exige o token; o resto usa a chave limitada do ícone, que não abre
    // nenhuma outra rota (e o token não serve aqui: cada ícone cuida só dos próprios avisos).
    if (pathname.startsWith("/api/avisos/")) {
      const avisos = opts.avisos;
      if (!avisos) {
        req.resume();
        sendJson(res, 503, { error: "avisos_unavailable" });
        return;
      }
      const route = `${req.method} ${pathname}`;
      const ip = clientIp(req);
      // O ícone aberto por outro computador pode usar estas rotas; gerar código (token), nunca.
      if (pathname !== "/api/avisos/code" && isAvisosOrigin(req.headers.origin)) {
        res.setHeader("Access-Control-Allow-Origin", req.headers.origin);
        res.setHeader("Vary", "Origin");
        if (req.method === "OPTIONS") {
          res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
          res.setHeader("Access-Control-Allow-Methods", "GET, POST");
          res.setHeader("Access-Control-Max-Age", "600");
          res.writeHead(204, SECURITY_HEADERS).end();
          return;
        }
      }
      const field = (body: unknown, name: string): unknown =>
        typeof body === "object" && body !== null ? (body as Record<string, unknown>)[name] : undefined;
      const withBody = (fn: (body: unknown) => void | Promise<void>) =>
        void readJsonBody(req)
          .then(fn)
          .catch(() => {
            if (!res.headersSent) sendJson(res, 500, { error: "internal_error" });
          });
      if (route === "POST /api/avisos/code") {
        if (!checkHttpAuth(req, res)) return;
        req.resume();
        sendJson(res, 201, { code: avisos.newCode().code, expiresInSec: PAIRING_TTL_MS / 1000 });
        return;
      }
      if (route === "POST /api/avisos/pair") {
        if (authLimiter.isBlocked(ip)) {
          req.resume();
          res.writeHead(429, SECURITY_HEADERS).end();
          return;
        }
        withBody((body) => {
          const key = avisos.redeem(field(body, "code"));
          if (key) return sendJson(res, 200, { key });
          authLimiter.recordFailure(ip);
          sendJson(res, 401, { error: "pairing_invalid" });
        });
        return;
      }
      const icon = avisos.icon(/^Bearer (.+)$/.exec(req.headers.authorization ?? "")?.[1] ?? "");
      if (!passAuth(req, res, () => icon !== null) || !icon) return;
      const reply = (r: AvisosResult) => {
        if (r.ok) sendJson(res, 200, { systems: avisos.systems(icon) });
        else sendJson(res, r.error === "unknown_system" ? 404 : r.error === "off" ? 409 : r.error === "failed" ? 502 : 400, { error: r.error });
      };
      switch (route) {
        case "GET /api/avisos/systems":
          reply({ ok: true });
          return;
        case "POST /api/avisos/on":
          withBody((body) => reply(avisos.turnOn(icon, field(body, "system"), field(body, "subscription"))));
          return;
        case "POST /api/avisos/off":
          withBody((body) => reply(avisos.turnOff(icon, field(body, "system"))));
          return;
        case "POST /api/avisos/test":
          withBody(async (body) => {
            if (!notifyThrottle.allow(`avisos-test|${icon}`, 3_000)) return sendJson(res, 429, { error: "too_many_notifications" });
            reply(await avisos.test(icon, field(body, "system")));
          });
          return;
        default:
          req.resume();
          sendJson(res, 404, { error: "not_found" });
          return;
      }
    }

    // Botão 🔔: configuração dos avisos. Só o token principal (a chave de avisos não serve aqui).
    if (pathname.startsWith("/api/push/")) {
      if (!checkHttpAuth(req, res)) return;
      const ch = opts.channels;
      if (!ch) {
        sendJson(res, 503, { error: "push_unavailable" });
        return;
      }
      const route = `${req.method} ${pathname}`;
      const withBody = (fn: (body: unknown) => void | Promise<void>) =>
        void readJsonBody(req)
          .then(fn)
          .catch(() => {
            if (!res.headersSent) sendJson(res, 500, { error: "internal_error" });
          });
      try {
        switch (route) {
          case "GET /api/push/config":
            sendJson(res, 200, { ...ch.config(), icons: opts.avisos?.icons() ?? [], pausedIcons: opts.avisos?.pausedIcons() ?? [], oldIcons: opts.avisos?.oldIcons() ?? 0 });
            return;
          case "POST /api/push/subscribe":
            withBody((body) => {
              const r = ch.subscribe(body);
              if (r.ok) sendJson(res, 201, { devices: r.devices });
              else sendJson(res, 400, { error: "invalid_subscription" });
            });
            return;
          case "POST /api/push/unsubscribe":
            withBody((body) => {
              const endpoint = typeof body === "object" && body !== null ? (body as { endpoint?: unknown }).endpoint : null;
              sendJson(res, 200, { removed: ch.unsubscribe(endpoint) });
            });
            return;
          case "POST /api/push/hooks":
            req.resume();
            sendJson(res, 200, ch.installHooks());
            return;
          case "POST /api/push/ntfy":
            req.resume();
            sendJson(res, 200, ch.enableNtfy());
            return;
          case "DELETE /api/push/ntfy":
            req.resume();
            sendJson(res, 200, { disabled: ch.disableNtfy() });
            return;
          // Ícone "TP Avisos" visto pelo 🔔: testar um só (para saber se é deste iPad), desligar e religar.
          case "POST /api/push/icon/test":
          case "POST /api/push/icon/on":
          case "POST /api/push/icon/off":
            withBody(async (body) => {
              const id = typeof body === "object" && body !== null ? (body as { id?: unknown }).id : null;
              const icon = opts.avisos?.iconById(id);
              if (!opts.avisos || !icon) return sendJson(res, 404, { error: "unknown_icon" });
              if (!route.endsWith("/off") && !notifyThrottle.allow(`avisos-test|${icon}`, 3_000)) return sendJson(res, 429, { error: "too_many_notifications" });
              if (route.endsWith("/off")) {
                opts.avisos.pause(icon);
                return sendJson(res, 200, { icons: opts.avisos.icons(), pausedIcons: opts.avisos.pausedIcons() });
              }
              const r = route.endsWith("/on") ? await opts.avisos.resume(icon) : await opts.avisos.test(icon, HERE);
              if (r.ok) sendJson(res, 200, { icons: opts.avisos.icons() });
              else sendJson(res, r.error === "off" ? 409 : 502, { error: r.error });
            });
            return;
          case "POST /api/push/old/off":
            req.resume();
            sendJson(res, 200, { removed: opts.avisos?.turnOffOld() ?? 0 });
            return;
          case "POST /api/push/test":
            req.resume();
            if (!notifyThrottle.allow("test|-")) {
              sendJson(res, 429, { error: "too_many_notifications" });
              return;
            }
            void ch
              .test()
              .then((r) => sendJson(res, 200, r))
              .catch(() => {
                if (!res.headersSent) sendJson(res, 500, { error: "internal_error" });
              });
            return;
          default:
            sendJson(res, 404, { error: "not_found" });
            return;
        }
      } catch (err) {
        // Ex.: settings.json do Claude com formato estranho — nada é alterado.
        const message = err instanceof Error && err.name === "SettingsFormatError" ? err.message : null;
        sendJson(res, message ? 409 : 500, message ? { error: "settings_format", message } : { error: "internal_error" });
        return;
      }
    }

    // Versão do servidor (o app iOS avisa quando está desatualizado em relação ao Mac).
    if (pathname === "/api/version" && req.method === "GET") {
      if (!checkHttpAuth(req, res)) return;
      // O sistema vai no cabeçalho: o corpo continua igual para o app antigo.
      res.setHeader("X-Termpad-Platform", opts.platform ?? process.platform);
      sendJson(res, 200, { version: TERMPAD_VERSION });
      return;
    }

    // Download seguro de arquivo do Mac para o iPad (com bloqueio de traversal/symlinks/segredos).
    if (pathname === "/api/download" && req.method === "GET") {
      if (!checkHttpAuth(req, res)) return;
      if (!opts.downloadDir) {
        sendJson(res, 503, { error: "downloads_disabled" });
        return;
      }
      const reqUrl = new URL(req.url ?? "/", "http://x");
      const resolved = resolveSafeDownloadPath(opts.downloadDir, reqUrl.searchParams.get("path"), maxDownloadBytes);
      if (!resolved.ok) {
        sendJson(res, resolved.status, { error: resolved.error });
        return;
      }
      res.writeHead(200, {
        ...SECURITY_HEADERS,
        "Content-Type": "application/octet-stream",
        "Content-Length": String(resolved.bytes),
        "Content-Disposition": `attachment; filename="${resolved.filename}"`,
      });
      createReadStream(resolved.path)
        .on("error", () => res.destroy())
        .pipe(res);
      return;
    }

    // Upload seguro de arquivo/print do iPad para a pasta do Mac.
    if (pathname === "/api/upload" && req.method === "POST") {
      if (!checkHttpAuth(req, res)) return;
      if (!opts.uploadDir) {
        sendJson(res, 503, { error: "uploads_disabled" });
        return;
      }
      const uploadDir = opts.uploadDir;
      const rawHeader = typeof req.headers["x-filename"] === "string" ? req.headers["x-filename"] : "upload.bin";
      let filename = "upload.bin";
      try {
        filename = decodeURIComponent(rawHeader);
      } catch {
        filename = rawHeader;
      }
      if (activeUploads >= maxConcurrentUploads) {
        req.resume();
        sendJson(res, 429, { error: "too_many_uploads" });
        return;
      }
      activeUploads++;
      void streamUpload(req, uploadDir, filename, maxUploadBytes)
        .then((result) => {
          if (!result.ok) {
            if (result.reason === "too_large") {
              sendJson(res, 413, { error: "file_too_large" });
            } else if (result.reason === "empty_body") {
              sendJson(res, 400, { error: "empty_body" });
            } else {
              sendJson(res, 500, { error: "upload_failed" });
            }
            return;
          }
          sendJson(res, 201, result.saved);
        })
        .catch(() => {
          if (!res.headersSent) sendJson(res, 500, { error: "upload_failed" });
        })
        .finally(() => {
          activeUploads--;
        });
      return;
    }

    // Navegador e editor de arquivos (raiz permitida, só texto, troca atômica com conferência e backup).
    if (pathname.startsWith("/api/files/")) {
      if (!checkHttpAuth(req, res)) return;
      handleFiles(req, res, pathname);
      return;
    }

    // Git e diff (item 5): status, diff, preparar, commit e push do repositório da aba.
    if (pathname.startsWith("/api/git/")) {
      if (!checkHttpAuth(req, res)) return;
      handleGit(req, res, pathname);
      return;
    }

    // Painel de portas (item 6): listar, liberar no Tailscale por um tempo e fechar.
    if (pathname === "/api/ports" || pathname.startsWith("/api/ports/")) {
      if (!checkHttpAuth(req, res)) return;
      handlePorts(req, res, pathname);
      return;
    }

    // Workspaces (item 8): listar, salvar as abas abertas e apagar. Restaurar é no app (só abre abas).
    if (pathname === "/api/workspaces") {
      if (!checkHttpAuth(req, res)) return;
      handleWorkspaces(req, res, new URL(req.url ?? "/", "http://x"));
      return;
    }

    // Painel dos agentes (item 9): todas as abas do Mac, estado da IA e a pasta (só o último nome,
    // e só se estiver dentro da raiz dos arquivos). Nada do que a IA escreveu, nenhum comando.
    if (pathname === "/api/agents" && req.method === "GET") {
      if (!checkHttpAuth(req, res)) return;
      const rows = agentRows();
      void Promise.all(rows.map((r) => sessionCwd(r.id).then((cwd) => folderName(cwd))))
        .then((folders) => sendJson(res, 200, { agents: rows.map((r, i) => ({ ...r, folder: folders[i] })) }))
        .catch(() => {
          if (!res.headersSent) sendJson(res, 500, { error: "internal_error" });
        });
      return;
    }

    // Relógio de uso de cada IA (item 5 da 2.6): só números, rótulos curtos e horários.
    if (pathname === "/api/usage" && req.method === "GET") {
      if (!checkHttpAuth(req, res)) return;
      req.resume();
      void (opts.usage ? opts.usage() : Promise.resolve(emptyUsageReport()))
        .then((report) => sendJson(res, 200, report))
        .catch(() => {
          if (!res.headersSent) sendJson(res, 500, { error: "internal_error" });
        });
      return;
    }

    // Cartão "Como você quer trabalhar?" da aba nova: IAs instaladas, modelo, esforço e a pasta da aba.
    // Nenhum comando sai daqui: a página tem a lista fechada.
    if (pathname === "/api/start" && req.method === "GET") {
      if (!checkHttpAuth(req, res)) return;
      if (!opts.startOptions) return sendJson(res, 503, { error: "start_disabled" });
      const session = new URL(req.url ?? "/", "http://x").searchParams.get("session");
      const idle = (session ? sessions.get(session)?.isIdle() : undefined) ?? Promise.resolve(false);
      void Promise.all([opts.startOptions(), sessionCwd(session), idle])
        .then(([list, cwd, isIdle]) =>
          sendJson(res, 200, {
            agents: list,
            folder: workspaceDir(cwd),
            idle: isIdle,
            // Por enquanto só o Claude Code conduz a entrevista e a montagem.
            project: Boolean(opts.newProject) && list.some((a) => a.id === "claude"),
          }),
        )
        .catch(() => {
          if (!res.headersSent) sendJson(res, 500, { error: "internal_error" });
        });
      return;
    }

    // "Novo projeto": cria a pasta com as instruções. Quem abre a IA é a página, no terminal da pessoa.
    if (pathname === "/api/projects" && req.method === "POST") {
      if (!checkHttpAuth(req, res)) return;
      const create = opts.newProject;
      if (!create) return sendJson(res, 503, { error: "projects_disabled" });
      void readJsonBody(req).then((body) => {
        if (res.destroyed) return;
        const r = create((body as { name?: unknown } | null)?.name);
        if (r.ok) sendJson(res, 200, { path: r.path, folder: r.folder });
        else sendJson(res, r.error === "invalid_name" ? 400 : r.error === "exists" ? 409 : 500, { error: r.error });
      });
      return;
    }

    // Cartão "Enquanto você saiu" (item 14): estado atual + o que terminou ou venceu, com há quanto
    // tempo. Só lê a memória do Mac: nenhum texto da IA, comando ou caminho.
    if (pathname === "/api/agents/history" && req.method === "GET") {
      if (!checkHttpAuth(req, res)) return;
      const rows = agentRows().map((r) => (agents.get(r.id)?.finished ? { ...r, finished: true } : r));
      sendJson(res, 200, { agents: rows, events: agents.history() });
      return;
    }

    // "Marcar na tela" (3.1): a imagem já subiu por /api/upload; aqui a anotação vira um pedido para a IA da aba.
    // /api/marks: as telas guardadas até a pessoa aprovar.
    if (pathname === "/api/mark" || pathname === "/api/marks" || pathname === "/api/marks/image") {
      if (!checkHttpAuth(req, res)) return;
      const { uploadDir } = opts;
      if (!uploadDir || !markStore) return sendJson(res, 503, { error: "uploads_disabled" });
      const store = markStore;
      if (pathname === "/api/marks/image" && req.method === "GET") {
        const file = store.imagePath(new URL(req.url ?? "/", "http://x").searchParams.get("id") ?? "");
        if (!file) return sendJson(res, 404, { error: "no_image" });
        res.writeHead(200, { ...SECURITY_HEADERS, "Content-Type": file.endsWith(".png") ? "image/png" : "image/jpeg", "Cache-Control": "no-store" });
        res.end(readFileSync(file));
        return;
      }
      if (pathname === "/api/marks" && req.method === "GET") {
        // Sem caminhos: a página só precisa saber o que mostrar.
        sendJson(res, 200, { projects: store.list().map((p) => ({ key: p.key, name: p.name, marks: p.marks.map(({ id, mode, note, page, at, approved, sends }) => ({ id, mode, note, page, at, approved, version: sends })) })) });
        return;
      }
      if (pathname === "/api/marks/image" || req.method !== "POST") return sendJson(res, 405, { error: "method_not_allowed" });
      const delivery = (id: string) => ({
        store,
        onSent: (codes: string[]) => { const t = toldIn(id); const open = store.codes(); t.sent = new Set([...t.sent, ...codes].filter((c) => open.has(c))); },
        questionOpen: () => {
          const s = agents.get(id);
          // "waiting" depois de terminar é só a IA parada, pronta para um pedido novo.
          return approvals.pendingFor(id).length > 0 || s?.state === "permission" || (s?.state === "waiting" && !s.finished);
        },
      });
      void readJsonBody(req, 32 * 1024)
        .then(async (body) => {
          if (res.destroyed) return;
          let r;
          if (pathname === "/api/mark") {
            const mark = parseMarkRequest(body);
            if (!mark) return sendJson(res, 400, { error: "invalid_request" });
            const cwd = (await sessionCwd(mark.session)) ?? "";
            r = await sendMark(sessions.get(mark.session), mark, { ...delivery(mark.session), uploadDir, cwd });
          } else {
            const b = (typeof body === "object" && body !== null ? body : {}) as Record<string, unknown>;
            const { action, id, project, session, version } = b;
            if ((action === "approve" || action === "discard") && typeof id === "string") {
              if (typeof version !== "number") return sendJson(res, 400, { error: "invalid_request" });
              const done = store[action](id, version);
              return done === "ok" ? sendJson(res, 200, { ok: true }) : sendJson(res, done === "no_mark" ? 404 : 409, { error: done });
            }
            if (typeof session !== "string") return sendJson(res, 400, { error: "invalid_request" });
            if (action === "resend" && typeof id === "string") r = await resendMark(sessions.get(session), id, delivery(session));
            else if (action === "continue" && typeof project === "string") r = await continueMarks(sessions.get(session), project, delivery(session));
            else return sendJson(res, 400, { error: "invalid_request" });
          }
          if (r.ok) sendJson(res, 200, { started: r.started });
          else sendJson(res, r.error === "no_session" || r.error === "no_image" ? 404 : 409, { error: r.error });
        })
        .catch(() => {
          if (!res.headersSent) sendJson(res, 500, { error: "internal_error" });
        });
      return;
    }

    // API autenticada de sessões (para listar, renomear e fechar abas no iPad).
    if (pathname === "/api/sessions" && req.method === "GET") {
      if (!checkHttpAuth(req, res)) return;
      // `max`: quantas abas o Mac aceita (restaurar workspace abre só o que couber).
      sendJson(res, 200, { sessions: sessions.list(), max: maxSessions });
      return;
    }

    if (pathname.startsWith("/api/sessions/")) {
      if (!checkHttpAuth(req, res)) return;
      let id: string;
      try {
        id = decodeURIComponent(pathname.slice("/api/sessions/".length));
      } catch {
        res.writeHead(400, SECURITY_HEADERS).end();
        return;
      }
      if (!id || id.includes("/")) {
        res.writeHead(404, SECURITY_HEADERS).end();
        return;
      }
      if (req.method === "DELETE") {
        res.writeHead(sessions.kill(id) ? 204 : 404, SECURITY_HEADERS).end();
        return;
      }
      if (req.method === "PATCH") {
        void readJsonBody(req)
          .then((body) => {
            const rawName =
              typeof body === "object" && body !== null && "name" in body && typeof body.name === "string"
                ? body.name
                : null;
            if (rawName === null || !sanitizeSessionName(rawName)) {
              sendJson(res, 400, { error: "invalid_name" });
              return;
            }
            const updated = sessions.rename(id, rawName);
            if (!updated) {
              res.writeHead(404, SECURITY_HEADERS).end();
              return;
            }
            sendJson(res, 200, { session: updated });
          })
          .catch(() => {
            if (!res.headersSent) sendJson(res, 500, { error: "internal_error" });
          });
        return;
      }
      res.writeHead(405, SECURITY_HEADERS).end();
      return;
    }

    const file = req.method === "GET" ? resolveRoute(req.url) : undefined;
    if (!file) {
      res.writeHead(404, SECURITY_HEADERS).end("not found");
      return;
    }
    const csp = SECURITY_HEADERS["Content-Security-Policy"];
    res.writeHead(200, {
      ...SECURITY_HEADERS,
      ...(file.connect ? { "Content-Security-Policy": csp.replace("connect-src 'self' ws: wss:", `connect-src 'self' ${file.connect}`) } : {}),
      "Content-Type": file.type,
    });
    if (file.template || (process.platform !== "darwin" && hasHostTexts(file))) {
      const text = applyHostName(readFileSync(file.path, "utf8"));
      res.end(file.template ? applyHostMark(applyVersion(text, (opts.pageVersion ?? assetVersion)()), systemMark(opts.platform)) : text);
      return;
    }
    createReadStream(file.path)
      .on("error", () => res.destroy())
      .pipe(res);
  }

  const findCwd = opts.processCwd ?? ((pid: number | undefined) => processCwd(pid));

  /**
   * `base`: pasta atual da aba (relativa à raiz) quando o pedido veio de uma aba e ela está dentro da raiz.
   * Serve para o iPad explicar "não encontrado a partir da pasta X" (link antigo, de antes de um `cd`).
   */
  function sendFileError(res: ServerResponse, err: FileError, base?: string): void {
    const body: Record<string, string> = { error: err.error };
    if (err.version) body.version = err.version;
    if (base !== undefined) body.base = base;
    sendJson(res, err.status, body);
  }

  /** Pasta da aba no formato guardado no workspace (`~` ou `~/proj`); fora da raiz/protegida = null. */
  function workspaceDir(cwd: string | null): string | null {
    if (!cwd || !opts.filesDir) return null;
    const r = resolveInsideRoot(opts.filesDir, cwd, { allowRoot: true });
    if (!r.ok) return null;
    return sanitizeWorkspaceDir(r.rel === "" ? "~" : `~/${displayPath(r.rel)}`);
  }

  /** Rotas /api/workspaces (já autenticadas). Arquivo ilegível: lê vazio, não grava por cima (409). */
  function handleWorkspaces(req: IncomingMessage, res: ServerResponse, reqUrl: URL): void {
    const file = opts.workspacesFile;
    if (!file) {
      req.resume();
      sendJson(res, 503, { error: "workspaces_unavailable" });
      return;
    }
    if (req.method === "GET") {
      req.resume();
      const r = loadWorkspaces(file);
      sendJson(res, 200, r.ok ? { workspaces: r.workspaces } : { workspaces: [], unreadable: true });
      return;
    }
    if (req.method === "DELETE") {
      req.resume();
      const name = sanitizeWorkspaceName(reqUrl.searchParams.get("name") ?? "");
      if (!name) {
        sendJson(res, 400, { error: "invalid_request" });
        return;
      }
      const r = loadWorkspaces(file);
      if (!r.ok) {
        sendJson(res, 409, { error: "unreadable" });
        return;
      }
      const next = removeWorkspace(r.workspaces, name);
      if (!next) {
        sendJson(res, 404, { error: "not_found" });
        return;
      }
      try {
        saveWorkspaces(file, next);
      } catch {
        sendJson(res, 500, { error: "save_failed" });
        return;
      }
      sendJson(res, 200, { workspaces: next });
      return;
    }
    if (req.method === "PUT") {
      void readJsonBody(req, MAX_WORKSPACE_BODY_BYTES)
        .then(async (body) => {
          const save = parseSaveRequest(body);
          if (!save) {
            sendJson(res, 400, { error: "invalid_request" });
            return;
          }
          const dirs = await Promise.all(save.tabs.map((t) => sessionCwd(t.session).then(workspaceDir)));
          const ws: Workspace = {
            name: save.name,
            tabs: save.tabs.map((t, i) => ({ name: t.name, dir: dirs[i] ?? null })),
            active: save.active,
            pairs: save.pairs,
          };
          // Ler e gravar no mesmo passo síncrono: dois "salvar" juntos não se atropelam.
          const r = loadWorkspaces(file);
          if (!r.ok) {
            sendJson(res, 409, { error: "unreadable" });
            return;
          }
          const next = upsertWorkspace(r.workspaces, ws);
          if (!next) {
            sendJson(res, 409, { error: "too_many" });
            return;
          }
          try {
            saveWorkspaces(file, next);
          } catch {
            sendJson(res, 500, { error: "save_failed" });
            return;
          }
          sendJson(res, 200, { workspace: ws, workspaces: next });
        })
        .catch(() => {
          if (!res.headersSent) sendJson(res, 500, { error: "internal_error" });
        });
      return;
    }
    req.resume();
    sendJson(res, 405, { error: "method_not_allowed" });
  }

  /** Pasta atual do shell da aba `sessionId` (null se não houver aba ou não der para saber). */
  function sessionCwd(sessionId: string | null): Promise<string | null> {
    const session = sessionId ? sessions.get(sessionId) : undefined;
    if (session?.reportedCwd) return Promise.resolve(session.reportedCwd);
    const pid = session?.pid;
    return (pid ? findCwd(pid) : Promise.resolve(null)).catch(() => null);
  }

  /** Último nome da pasta da aba ("~" na raiz); null fora da raiz, protegida ou sem arquivos ligados. */
  function folderName(cwd: string | null): string | null {
    if (!cwd || !opts.filesDir) return null;
    const r = resolveInsideRoot(opts.filesDir, cwd, { allowRoot: true });
    if (!r.ok) return null;
    if (r.rel === "") return "~";
    const parts = displayPath(r.rel).split("/").filter(Boolean);
    return parts[parts.length - 1] ?? null;
  }

  /** Pasta da aba relativa à raiz, só se estiver dentro dela (e fora dos itens protegidos). */
  function baseInsideRoot(filesDir: string, cwd: string | null): string | undefined {
    if (!cwd) return undefined;
    const r = resolveInsideRoot(filesDir, cwd, { allowRoot: true });
    return r.ok ? displayPath(r.rel) : undefined;
  }

  /** Rotas /api/files/* (já autenticadas). */
  function handleFiles(req: IncomingMessage, res: ServerResponse, pathname: string): void {
    const filesDir = opts.filesDir;
    if (!filesDir) {
      req.resume();
      sendJson(res, 503, { error: "files_disabled" });
      return;
    }
    const reqUrl = new URL(req.url ?? "/", "http://x");
    const route = `${req.method} ${pathname}`;

    if (route === "GET /api/files/list") {
      const rawPath = reqUrl.searchParams.get("path");
      void sessionCwd(reqUrl.searchParams.get("session")).then((cwd) => {
        const r = listDir(filesDir, rawPath, { baseDir: cwd ?? undefined });
        if (r.ok) sendJson(res, 200, { path: r.path, entries: r.entries, truncated: r.truncated });
        else sendFileError(res, r, baseInsideRoot(filesDir, cwd));
      });
      return;
    }

    if (route === "GET /api/files/read") {
      const rawPath = reqUrl.searchParams.get("path");
      void sessionCwd(reqUrl.searchParams.get("session"))
        .then((cwd) => {
          const r = readText(filesDir, rawPath, { baseDir: cwd ?? undefined });
          if (r.ok) {
            sendJson(res, 200, {
              path: r.path,
              text: r.text,
              version: r.version,
              bytes: r.bytes,
              readOnly: r.readOnly || !opts.backupDir,
            });
          } else sendFileError(res, r, baseInsideRoot(filesDir, cwd));
        });
      return;
    }

    if (route === "PUT /api/files/write" || route === "POST /api/files/undo") {
      const isWrite = route === "PUT /api/files/write";
      if (!opts.backupDir) {
        req.resume();
        sendJson(res, 503, { error: "backup_unavailable" });
        return;
      }
      const backupDir = opts.backupDir;
      // JSON do maior texto permitido, mesmo com escapes (\u001b = 6 bytes por caractere).
      const maxBody = isWrite ? MAX_TEXT_BYTES * 6 + 4096 : MAX_API_BODY_BYTES;
      const declared = Number(req.headers["content-length"] ?? "0");
      if (Number.isFinite(declared) && declared > maxBody) {
        req.resume();
        sendJson(res, 413, { error: "file_too_large" });
        return;
      }
      void readJsonBody(req, maxBody).then((body) => {
        if (res.headersSent) return;
        const b = (typeof body === "object" && body !== null ? body : {}) as Record<string, unknown>;
        const path = typeof b.path === "string" ? b.path : null;
        const version = typeof b.version === "string" ? b.version : "";
        if (path === null || (isWrite && typeof b.text !== "string")) {
          sendJson(res, 400, { error: "invalid_request" });
          return;
        }
        const r = isWrite
          ? writeTextAtomic(filesDir, path, b.text as string, version, { backupDir })
          : undoLastSave(filesDir, path, version, { backupDir });
        if (r.ok) sendJson(res, 200, { path: r.path, version: r.version, bytes: r.bytes, warnings: r.warnings });
        else sendFileError(res, r);
      });
      return;
    }

    req.resume();
    res.writeHead(404, SECURITY_HEADERS).end();
  }

  /** Rotas /api/ports (já autenticadas). A pasta só aparece se estiver dentro da raiz de arquivos. */
  function handlePorts(req: IncomingMessage, res: ServerResponse, pathname: string): void {
    const svc = opts.ports;
    if (!svc) {
      req.resume();
      sendJson(res, 503, { error: "ports_unavailable" });
      return;
    }
    const route = `${req.method} ${pathname}`;
    const internalError = () => {
      if (!res.headersSent) sendJson(res, 500, { error: "internal_error" });
    };

    if (route === "GET /api/ports") {
      void svc
        .view()
        .then(({ tailscale, ports }) => {
          sendJson(res, 200, {
            tailscale,
            ports: ports.map(({ cwd, ...p }) => ({
              ...p,
              project: (opts.filesDir && baseInsideRoot(opts.filesDir, cwd)) || null,
            })),
          });
        })
        .catch(() => {
          if (!res.headersSent) sendJson(res, 500, { error: "ports_failed" });
        });
      return;
    }

    if (route === "POST /api/ports/share" || route === "POST /api/ports/unshare") {
      void readJsonBody(req)
        .then(async (body) => {
          const b = (typeof body === "object" && body !== null ? body : {}) as Record<string, unknown>;
          if (route === "POST /api/ports/share") {
            const r = await svc.share(b.port, b.id);
            if (r.ok) sendJson(res, 200, { url: r.url, expiresAt: r.expiresAt });
            else sendJson(res, r.status, { error: r.error });
            return;
          }
          const r = await svc.unshare(b.port, b.id);
          if (r.ok) sendJson(res, 200, { ok: true });
          else sendJson(res, r.status, { error: r.error });
        })
        .catch(internalError);
      return;
    }

    req.resume();
    res.writeHead(404, SECURITY_HEADERS).end();
  }

  const git = opts.git === false ? undefined : (opts.git ?? (opts.filesDir ? new GitService(opts.filesDir) : undefined));

  function sendGitError(res: ServerResponse, err: GitError): void {
    const body: Record<string, unknown> = { error: err.error };
    if (err.detail) body.detail = err.detail;
    if (err.keys) body.keys = err.keys;
    sendJson(res, err.status, body);
  }

  /** Rotas /api/git/* (já autenticadas). O repositório vem como caminho relativo à raiz (o que o status devolveu). */
  function handleGit(req: IncomingMessage, res: ServerResponse, pathname: string): void {
    if (!git) {
      req.resume();
      sendJson(res, 503, { error: "git_disabled" });
      return;
    }
    const svc = git;
    const reqUrl = new URL(req.url ?? "/", "http://x");
    const route = `${req.method} ${pathname}`;
    const repoFrom = async (rel: unknown) => {
      if (typeof rel !== "string") return { ok: false as const, status: 400 as const, error: "invalid_request" };
      const r = await svc.findRepo(rel === "" ? "~" : `~/${rel}`);
      if (r.ok && r.repo.rel !== rel) return { ok: false as const, status: 409 as const, error: "repo_changed" };
      return r;
    };

    if (route === "GET /api/git/status") {
      void sessionCwd(reqUrl.searchParams.get("session")).then(async (cwd) => {
        const found = await svc.findRepo(reqUrl.searchParams.get("path"), cwd ?? undefined);
        if (!found.ok) return sendGitError(res, found);
        const st = await svc.status(found.repo);
        if (!st.ok) return sendGitError(res, st);
        sendJson(res, 200, {
          repo: found.repo.rel,
          branch: st.branch,
          entries: st.entries,
          truncated: st.truncated,
          stagedPrint: st.stagedPrint,
          remote: st.remote,
        });
      });
      return;
    }

    if (route === "GET /api/git/diff") {
      void repoFrom(reqUrl.searchParams.get("repo")).then(async (found) => {
        if (!found.ok) return sendGitError(res, found);
        const staged = reqUrl.searchParams.get("staged") === "1";
        const d = await svc.diff(found.repo, reqUrl.searchParams.get("path") ?? "", staged);
        if (!d.ok) return sendGitError(res, d);
        sendJson(res, 200, { diff: d.diff, truncated: d.truncated, binary: d.binary });
      });
      return;
    }

    const post = ["POST /api/git/stage", "POST /api/git/unstage", "POST /api/git/commit", "POST /api/git/push"];
    if (post.includes(route)) {
      const maxBody = MAX_GIT_BODY_BYTES;
      const declared = Number(req.headers["content-length"] ?? "0");
      if (Number.isFinite(declared) && declared > maxBody) {
        req.resume();
        sendJson(res, 413, { error: "body_too_large" });
        return;
      }
      void readJsonBody(req, maxBody).then(async (body) => {
        if (res.headersSent) return;
        const b = (typeof body === "object" && body !== null ? body : {}) as Record<string, unknown>;
        const found = await repoFrom(b.repo);
        if (!found.ok) return sendGitError(res, found);
        const repo = found.repo;
        if (route === "POST /api/git/stage" || route === "POST /api/git/unstage") {
          const r = route === "POST /api/git/stage" ? await svc.stage(repo, b.paths) : await svc.unstage(repo, b.paths);
          return r.ok ? sendJson(res, 200, { ok: true }) : sendGitError(res, r);
        }
        if (route === "POST /api/git/commit") {
          const r = await svc.commit(repo, b.message, b.expect);
          return r.ok ? sendJson(res, 200, { oid: r.oid, summary: r.summary }) : sendGitError(res, r);
        }
        const r = await svc.push(repo, b.branch, b.oid, b.remoteUrl);
        return r.ok ? sendJson(res, 200, { remote: r.remote, ref: r.ref, output: r.output }) : sendGitError(res, r);
      });
      return;
    }

    req.resume();
    res.writeHead(404, SECURITY_HEADERS).end();
  }

  // Proteção anti-Slowloris / conexões HTTP penduradas.
  http.headersTimeout = 10_000;
  http.requestTimeout = 30_000;
  http.maxHeadersCount = 64;

  // maxPayload: JSON da maior colagem permitida + folga para o escape.
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_INPUT_CHARS * 6 + 1024 });

  http.on("upgrade", (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    // Quem desliga no meio da resposta gera um erro no socket; sem ouvinte, ele encerraria o servidor.
    const drop = () => socket.destroy();
    socket.on("error", drop);
    try {
      handleUpgrade(req, socket, head);
    } catch (err) {
      console.error("[termpad] erro ao abrir uma conexão:", err instanceof Error ? err.message : "desconhecido");
      drop();
    }
  });

  function handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): void {
    const ip = clientIp(req);
    const url = requestUrl(req.url);
    if (!url) {
      socket.end("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
      return;
    }
    if (url.pathname !== "/ws") {
      socket.end("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
      return;
    }
    if (!checkAllowedHost(req) || !isAllowedOrigin(req.headers.origin, req.headers.host)) {
      socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
      return;
    }
    if (authLimiter.isBlocked(ip)) {
      socket.end("HTTP/1.1 429 Too Many Requests\r\nConnection: close\r\n\r\n");
      return;
    }
    if (!verifyToken(url.searchParams.get("token"), opts.token)) {
      authLimiter.recordFailure(ip);
      socket.end("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
      return;
    }
    authLimiter.clear(ip);
    const requestedId = url.searchParams.get("session");
    const isExisting = requestedId ? sessions.has(requestedId) : false;
    if (!isExisting && sessions.size >= maxSessions) {
      socket.end("HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n");
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => onConnection(ws, url));
  }

  function onConnection(ws: WebSocket, url: URL): void {
    const requested = url.searchParams.get("session");
    // Pediu uma sessão que já não existe (expirou, foi fechada ou o Mac reiniciou o termpad)?
    const lost = Boolean(requested) && !sessions.has(requested!);
    // Pasta inicial (workspaces): só para sessão que vai nascer agora; conferida dentro da raiz.
    const isNew = !requested || lost;
    const startCwd = isNew ? resolveSessionCwd(opts.filesDir, url.searchParams.get("cwd")) : { kind: "none" as const };
    const session = sessions.getOrCreate(
      requested,
      clampDim(url.searchParams.get("cols"), 80),
      clampDim(url.searchParams.get("rows"), 24),
      startCwd.kind === "ok" ? startCwd.cwd : undefined,
    );
    const send = (data: string) => {
      if (ws.readyState === WebSocket.OPEN) ws.send(data);
    };
    const viewer: Viewer = {
      output: (d, n) => send(encode(n === undefined ? { t: "o", d } : { t: "o", d, n })),
      // Sai antes do histórico: o app sabe se apaga a tela (conexão nova) ou só continua.
      resumed: (plan) => {
        const head = {
          t: "s" as const,
          id: session.id,
          name: session.name,
          bk: session.blocksNonce,
          ...(startCwd.kind === "refused" ? { cw: "refused" as const } : {}),
        };
        if (lost) send(encode({ ...head, lost: true }));
        else if (plan.mode === "resume") send(encode({ ...head, r: "resume" }));
        else if (plan.mode === "gap") send(encode({ ...head, r: "gap", gap: plan.lost }));
        else send(encode(head));
      },
      exit: (code) => {
        send(encode({ t: "x", code }));
        ws.close(1000, "shell exited");
      },
      // Claude sem `agent` (como sempre foi); Codex leva o nome para o iPad usar as teclas certas.
      history: () => send(encode({ t: "h" })),
      agentLeft: () => send(encode({ t: "q" })),
      agentFresh: (on) => send(encode({ t: "f", on })),
      notify: (kind, agent, pushed) => {
        if (pushed) send(pushedMark());
        send(encode(agent === "claude" ? { t: "n", kind } : { t: "n", kind, agent }));
      },
      approval: (a) => {
        if (a.pushed) send(pushedMark());
        send(encode({ t: "a", id: a.id, agent: a.agent, tool: a.tool, detail: a.detail, ms: a.ms, ...(a.noAllow ? { noAllow: true as const } : {}), ...(a.diff ? { diff: a.diff } : {}) }));
      },
      approvalDone: (id, r) => send(encode({ t: "ad", id, r })),
    };

    // Só se retoma a sessão que o app pediu e ainda existe: sessão nova ou perdida não tem o que
    // continuar (a posição seria de outra sessão) e recebe o histórico inteiro.
    const resumable = Boolean(requested) && !lost;
    session.attach(viewer, resumable ? parseResumeFrom(url.searchParams.get("from")) : null);
    // Pedidos que chegaram com o iPad longe (tocou no push, desbloqueou): aparecem ao conectar.
    for (const a of approvals.pendingFor(session.id)) viewer.approval!(a);
    // Painel dos agentes: o aparelho recebe o estado de todas as abas logo ao conectar.
    send(encode({ t: "ag", s: agentRows() }));
    // Página aberta desde antes de uma atualização: ela compara e oferece recarregar.
    try {
      send(encode({ t: "pv", v: (opts.pageVersion ?? assetVersion)() }));
    } catch {} // arquivo sendo trocado agora: a próxima conexão avisa

    // Sem este tratador, um quadro de WebSocket malformado ou uma mensagem acima do limite faz o
    // `ws` emitir 'error' sem ouvinte — e aí o Node encerra o processo inteiro, fechando todas as
    // abas. Com ele, a conexão ruim cai sozinha e o servidor continua de pé (achado 31/12/2026).
    ws.on("error", () => {
      try {
        ws.terminate();
      } catch {
        // já estava sendo fechada
      }
    });

    let alive = true;
    ws.on("pong", () => (alive = true));
    const heartbeat = setInterval(() => {
      if (!alive) return ws.terminate();
      alive = false;
      ws.ping();
    }, opts.heartbeatMs ?? 30_000);

    ws.on("message", (raw, isBinary) => {
      if (isBinary) return;
      const msg = parseClientMessage(raw.toString());
      if (msg?.t === "i") {
        // A pergunta também aparece no terminal: tecla digitada na aba = respondeu lá. O pedido
        // no iPad perde o sentido (o hook sai sem decidir; quem vale é a resposta do terminal).
        if (isUserKeystroke(msg.d)) {
          approvals.cancelSession(session.id);
          if (agyTurn.has(session.id)) nextAgyTurn(session.id);
        }
        session.write(msg.d);
      }
      else if (msg?.t === "r") session.resize(msg.cols, msg.rows);
      else if (msg?.t === "v") viewer.visible = msg.visible;
      else if (msg?.t === "d" && !approvals.decide(msg.id, session.id, msg.decision)) {
        // Repetida, expirada, de outra aba ou desconhecida: nada é aprovado; o app esconde o pedido.
        send(encode({ t: "ad", id: msg.id, r: "invalid" }));
      }
    });
    ws.on("close", () => {
      clearInterval(heartbeat);
      session.detach(viewer);
    });
  }

  return {
    http,
    sessions,
    close: async () => {
      const portsClosed = opts.ports?.close();
      await new Promise<void>((resolve) => {
        clearTimeout(agentsTimer);
        clearInterval(markTimer);
        clearInterval(decisionTimer);
        approvals.cancelAll();
        for (const client of wss.clients) client.terminate();
        sessions.disposeAll();
        wss.close();
        http.close(() => resolve());
      });
      await portsClosed;
    },
  };
}
