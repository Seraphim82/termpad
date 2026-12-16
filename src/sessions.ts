/**
 * Sessões de terminal que sobrevivem à desconexão.
 *
 * O Safari do iPad derruba o WebSocket quando você troca de app ou bloqueia a tela.
 * Se o shell morresse junto, você perderia o Claude Code no meio de uma tarefa.
 * Por isso cada sessão continua viva no Mac por `ttlMs` sem ninguém conectado,
 * guarda a saída recente e a reexibe quando o iPad volta.
 *
 * O prazo conta a partir da ÚLTIMA atividade: enquanto o Claude estiver trabalhando
 * (gerando saída) com o iPad dormindo, a sessão nunca é encerrada.
 */
import { randomUUID } from "node:crypto";
import type { ApprovalOutcome, ApprovalView } from "./approvals.ts";
import type { NotifyAgent, NotifyKind } from "./notify.ts";

/** Maior atraso que o setTimeout aceita (~24,8 dias); acima disso o Node dispara na hora. */
export const MAX_TIMER_MS = 2_147_483_647;

/** O mínimo que precisamos de um pseudo-terminal (node-pty atende; os testes usam um falso). */
export interface PtyLike {
  onData(listener: (data: string) => void): unknown;
  onExit(listener: (e: { exitCode: number }) => void): unknown;
  write(data: string): void;
  resize(cols: number, rows: number): void;
  kill(): void;
}

/** Cria o pty de uma sessão. `sessionId` vai para o ambiente do shell (TERMPAD_SESSION). */
export type SpawnPty = (cols: number, rows: number, sessionId: string) => PtyLike;

/** Quem está assistindo uma sessão (um WebSocket, nos casos reais). */
export interface Viewer {
  output(data: string): void;
  exit(code: number): void;
  /** Aviso do Claude Code ou do Codex nesta sessão (terminou / pede aprovação / esperando). */
  notify?(kind: NotifyKind, agent: NotifyAgent): void;
  /** Pedido de aprovação desta sessão esperando a decisão do iPad. */
  approval?(req: ApprovalView): void;
  /** O pedido terminou (decidido, expirou, cancelado): o app esconde os botões. */
  approvalDone?(id: string, outcome: ApprovalOutcome): void;
  /**
   * O app está na tela? O iPad avisa na hora em que sai (outro app, tela bloqueada), sem esperar
   * o heartbeat derrubar a conexão (até ~60 s). Ausente = considera que está vendo.
   */
  visible?: boolean;
}

export interface SessionOptions {
  ttlMs: number;
  scrollbackChars: number;
}

export interface SessionInfo {
  id: string;
  name: string;
  viewerCount: number;
  createdAt: number;
  lastActivityAt: number;
}

export const MAX_SESSION_NAME_LEN = 40;

/** Limpa caracteres de controle/ANSI e limita o nome de uma sessão; retorna null se ficar vazio. */
export function sanitizeSessionName(raw: string): string | null {
  const clean = raw
    .replace(/\x1b\[[0-9;]*[A-Za-z]/g, "")
    .replace(/[\x00-\x1f\x7f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_SESSION_NAME_LEN);
  return clean.length > 0 ? clean : null;
}

/** Guarda só o final da saída, até `max` caracteres. */
export class Scrollback {
  private text = "";
  private readonly max: number;

  constructor(max: number) {
    this.max = max;
  }

  push(data: string): void {
    this.text += data;
    if (this.text.length > this.max) {
      // Corta numa quebra de linha quando possível, para não reabrir no meio de uma linha.
      let cut = this.text.length - this.max;
      const nl = this.text.indexOf("\n", cut);
      if (nl !== -1 && nl - cut < 4096) cut = nl + 1;
      this.text = this.text.slice(cut);
    }
  }

  get value(): string {
    return this.text;
  }
}

export class Session {
  readonly id: string;
  readonly createdAt = Date.now();
  private _name: string;
  private _lastActivityAt = this.createdAt;
  private readonly viewers = new Set<Viewer>();
  private readonly scrollback: Scrollback;
  private idleTimer: NodeJS.Timeout | undefined;
  private exited = false;
  private readonly pty: PtyLike;
  private readonly opts: SessionOptions;
  private readonly onDispose: (s: Session) => void;

  constructor(
    pty: PtyLike,
    opts: SessionOptions,
    onDispose: (s: Session) => void,
    name = "zsh",
    id: string = randomUUID(),
  ) {
    this.id = id;
    this.pty = pty;
    this.opts = opts;
    this.onDispose = onDispose;
    this._name = sanitizeSessionName(name) ?? "zsh";
    this.scrollback = new Scrollback(opts.scrollbackChars);
    pty.onData((data) => {
      this._lastActivityAt = Date.now();
      this.scrollback.push(data);
      for (const v of this.viewers) v.output(data);
      // Ninguém olhando, mas o shell está trabalhando: o prazo recomeça daqui.
      if (this.viewers.size === 0 && !this.exited) this.armIdleTimer();
    });
    pty.onExit(({ exitCode }) => {
      this.exited = true;
      for (const v of this.viewers) v.exit(exitCode);
      this.dispose();
    });
    this.armIdleTimer();
  }

  get name(): string {
    return this._name;
  }

  setName(raw: string): boolean {
    const clean = sanitizeSessionName(raw);
    if (!clean) return false;
    this._name = clean;
    return true;
  }

  get lastActivityAt(): number {
    return this._lastActivityAt;
  }

  info(): SessionInfo {
    return {
      id: this.id,
      name: this._name,
      viewerCount: this.viewers.size,
      createdAt: this.createdAt,
      lastActivityAt: this._lastActivityAt,
    };
  }

  /** Conecta um visualizador; ele recebe primeiro o histórico recente. */
  attach(viewer: Viewer): void {
    this.clearIdleTimer();
    this.viewers.add(viewer);
    const history = this.scrollback.value;
    if (history) viewer.output(history);
  }

  detach(viewer: Viewer): void {
    this.viewers.delete(viewer);
    if (this.viewers.size === 0) this.armIdleTimer();
  }

  write(data: string): void {
    if (!this.exited) {
      this._lastActivityAt = Date.now();
      this.pty.write(data);
    }
  }

  resize(cols: number, rows: number): void {
    if (!this.exited) this.pty.resize(cols, rows);
  }

  /** Entrega um aviso a quem está assistindo esta sessão; devolve quantos receberam. */
  notify(kind: NotifyKind, agent: NotifyAgent = "claude"): number {
    let delivered = 0;
    for (const v of this.viewers) {
      if (v.notify) {
        v.notify(kind, agent);
        delivered++;
      }
    }
    return delivered;
  }

  /** Mostra um pedido de aprovação a quem está assistindo; devolve quantos receberam. */
  requestApproval(req: ApprovalView): number {
    let delivered = 0;
    for (const v of this.viewers) {
      if (v.approval) {
        v.approval(req);
        delivered++;
      }
    }
    return delivered;
  }

  /** Avisa todos os aparelhos que o pedido terminou (quem não decidiu também esconde). */
  approvalDone(id: string, outcome: ApprovalOutcome): void {
    for (const v of this.viewers) v.approvalDone?.(id, outcome);
  }

  /** Quantos estão com o termpad NA TELA agora (decide se "terminou" vira push). */
  get visibleViewerCount(): number {
    let n = 0;
    for (const v of this.viewers) if (v.visible !== false) n++;
    return n;
  }

  get viewerCount(): number {
    return this.viewers.size;
  }

  /** Encerra o shell e libera a sessão. Seguro chamar mais de uma vez. */
  dispose(): void {
    this.clearIdleTimer();
    if (!this.exited) {
      this.exited = true;
      this.pty.kill();
      for (const v of this.viewers) v.exit(0);
    }
    this.viewers.clear();
    this.onDispose(this);
  }

  private armIdleTimer(): void {
    this.clearIdleTimer();
    const ms = Math.min(Math.max(1, this.opts.ttlMs), MAX_TIMER_MS);
    this.idleTimer = setTimeout(() => this.dispose(), ms);
    this.idleTimer.unref();
  }

  private clearIdleTimer(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = undefined;
  }
}

export class SessionManager {
  private readonly sessions = new Map<string, Session>();
  private readonly spawn: SpawnPty;
  private readonly opts: SessionOptions;

  constructor(spawn: SpawnPty, opts: SessionOptions) {
    this.spawn = spawn;
    this.opts = opts;
  }

  /** Devolve a sessão `id` se ela ainda existir; senão cria uma nova. */
  getOrCreate(id: string | null, cols: number, rows: number): Session {
    const existing = id ? this.sessions.get(id) : undefined;
    if (existing) {
      existing.resize(cols, rows);
      return existing;
    }
    const name = `zsh ${this.lowestFreeNumber()}`;
    // O id nasce antes do shell para ir no ambiente dele (o hook do Claude avisa qual aba é).
    const newId = randomUUID();
    const session = new Session(this.spawn(cols, rows, newId), this.opts, (s) =>
      this.sessions.delete(s.id), name, newId,
    );
    this.sessions.set(session.id, session);
    return session;
  }

  /**
   * Menor número livre entre as abas "zsh N" abertas: fechou a zsh 2 e abriu outra,
   * ela volta a ser zsh 2 (em vez de contar para sempre: zsh 6, 7, 11…).
   * Abas renomeadas não ocupam número.
   */
  private lowestFreeNumber(): number {
    const used = new Set<number>();
    for (const s of this.sessions.values()) {
      const m = /^zsh ([1-9]\d{0,5})$/.exec(s.name);
      if (m) used.add(Number(m[1]));
    }
    let n = 1;
    while (used.has(n)) n++;
    return n;
  }

  get(id: string): Session | undefined {
    return this.sessions.get(id);
  }

  has(id: string): boolean {
    return this.sessions.has(id);
  }

  list(): SessionInfo[] {
    return [...this.sessions.values()].map((s) => s.info());
  }

  rename(id: string, name: string): SessionInfo | null {
    const s = this.sessions.get(id);
    if (!s || !s.setName(name)) return null;
    return s.info();
  }

  kill(id: string): boolean {
    const s = this.sessions.get(id);
    if (!s) return false;
    s.dispose();
    return true;
  }

  get size(): number {
    return this.sessions.size;
  }

  disposeAll(): void {
    for (const s of [...this.sessions.values()]) s.dispose();
  }
}
