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
import { randomBytes, randomUUID } from "node:crypto";
import { type ApprovalOutcome, type ApprovalView, isUserKeystroke } from "./approvals.ts";
import { ShellMarks } from "./shell-marks.ts";
import { ForegroundWatch, frontArgs, isAgentProgram, launchedWithRequest, shellIdle } from "./foreground.ts";
import type { NotifyAgent, NotifyKind } from "./notify.ts";
import { type AgyStatus, createOscStatusReader } from "./osc-status.ts";

/** Maior atraso que o setTimeout aceita (~24,8 dias); acima disso o Node dispara na hora. */
export const MAX_TIMER_MS = 2_147_483_647;

/** O mínimo que precisamos de um pseudo-terminal (node-pty atende; os testes usam um falso). */
export interface PtyLike {
  onData(listener: (data: string) => void): unknown;
  onExit(listener: (e: { exitCode: number }) => void): unknown;
  write(data: string): void;
  resize(cols: number, rows: number): void;
  kill(): void;
  /** Pid do shell (node-pty informa; usado para achar a pasta atual da aba ao abrir `arquivo:linha`). */
  readonly pid?: number;
  /** Nome do programa em primeiro plano na aba (node-pty informa). */
  readonly process?: string;
}

/**
 * Cria o pty de uma sessão. `sessionId` vai para o ambiente do shell (TERMPAD_SESSION) e
 * `blocksNonce` também (TERMPAD_BLOCKS_NONCE: chave dos marcadores dos blocos de comando).
 */
export type SpawnPty = (cols: number, rows: number, sessionId: string, blocksNonce?: string, cwd?: string) => PtyLike;

/** Chave dos blocos de comando: 32 hex, nova a cada sessão. */
export function newBlocksNonce(): string {
  return randomBytes(16).toString("hex");
}

/** Quem está assistindo uma sessão (um WebSocket, nos casos reais). */
export interface Viewer {
  /**
   * Saída do terminal. `n` = posição no fluxo da sessão logo depois deste trecho (conta em
   * caracteres desde que a sessão nasceu); o app guarda e pede "continue a partir de n" ao voltar.
   */
  output(data: string, n?: number): void;
  /** Antes do histórico: como esta conexão retoma a saída (ver `ResumePlan`). */
  resumed?(plan: ResumePlan): void;
  exit(code: number): void;
  /** Aviso do Claude Code ou do Codex nesta sessão (terminou / pede aprovação / esperando). */
  notify?(kind: NotifyKind, agent: NotifyAgent, pushed: boolean): void;
  /** O próximo `output` é histórico reenviado, não saída de agora. */
  history?(): void;
  /** A pessoa saiu de uma IA e a aba voltou para o terminal. */
  agentLeft?(): void;
  /** true = há uma IA aberta e ninguém pediu nada a ela ainda; false = já pediram, ou ela fechou. */
  agentFresh?(on: boolean): void;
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

/**
 * Como uma conexão retoma a saída:
 * - "resume": o app já tem tudo até `from`; vai só o que falta, sem apagar a tela.
 * - "gap": o trecho depois de `from` já saiu da memória; vai o histórico que sobrou e
 *   `lost` diz quantos caracteres se perderam (o app avisa em vez de fingir).
 * - "full": conexão nova ou sem posição válida; vai o histórico inteiro (como sempre foi).
 */
export type ResumePlan =
  | { mode: "resume" }
  | { mode: "gap"; lost: number }
  | { mode: "full" };

export interface SessionOptions {
  ttlMs: number;
  scrollbackChars: number;
  /** Prefixo do nome automático da aba ("bash" → "bash 1"); ausente = "zsh". */
  shellName?: string;
  /** O shell está em primeiro plano? Padrão: pergunta ao sistema (os testes trocam). */
  shellIdle?: (pid: number | undefined) => Promise<boolean>;
  /** Linha de comando do programa em primeiro plano (os testes trocam). */
  frontArgs?: (pid: number | undefined) => Promise<string>;
  /** O próprio shell conta se está parado, o que roda e onde está. Padrão: só no Windows. */
  shellMarks?: boolean;
}

export interface SessionInfo {
  id: string;
  name: string;
  viewerCount: number;
  createdAt: number;
  lastActivityAt: number;
}

/** O que mudou na lista de abas do Mac. */
export type SessionChange = { type: "opened" | "closed" | "renamed"; id: string };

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

/**
 * Guarda só o final da saída, até `max` caracteres, sabendo a posição de cada trecho no
 * fluxo completo (`start` = posição do primeiro caractere guardado; `end` = total já emitido).
 */
export class Scrollback {
  private text = "";
  private readonly max: number;
  private _start = 0;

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
      this._start += cut;
    }
  }

  get value(): string {
    return this.text;
  }

  get start(): number {
    return this._start;
  }

  get end(): number {
    return this._start + this.text.length;
  }

  /**
   * O que o app precisa receber para continuar de `from`. Posição ausente ou maior que o
   * total (de outra sessão, inventada) = histórico inteiro, como uma conexão nova.
   */
  since(from: number | null | undefined): { plan: ResumePlan; data: string } {
    if (from == null || !Number.isSafeInteger(from) || from < 0 || from > this.end) {
      return { plan: { mode: "full" }, data: this.text };
    }
    if (from < this._start) {
      return { plan: { mode: "gap", lost: this._start - from }, data: this.text };
    }
    return { plan: { mode: "resume" }, data: this.text.slice(from - this._start) };
  }
}

export class Session {
  readonly id: string;
  /**
   * Chave dos marcadores OSC 133 desta sessão (item 7). Vai ao shell pelo ambiente e ao app no
   * { t: "s" }: marcador sem ela (um `cat` de arquivo) não vira card. Nunca vai para log.
   */
  readonly blocksNonce: string;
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
  /** Estado do agy achado na saída (OSC 7501); quem ouve é o painel dos agentes. */
  onAgyStatus?: (status: AgyStatus) => void;
  private readonly oscStatus = createOscStatusReader();
  private readonly marks: ShellMarks | null;
  private readonly foreground: ForegroundWatch;
  private agentIsFresh = false;
  /** O último Enter foi dado com a IA já em primeiro plano: é um pedido, mesmo antes de a abertura dela ser percebida. */
  private askedAgent = false;
  private _typed = false;
  private _inputs = 0;

  constructor(
    pty: PtyLike,
    opts: SessionOptions,
    onDispose: (s: Session) => void,
    name = "zsh",
    id: string = randomUUID(),
    blocksNonce: string = newBlocksNonce(),
  ) {
    this.id = id;
    this.blocksNonce = blocksNonce;
    this.pty = pty;
    this.opts = opts;
    this.onDispose = onDispose;
    this._name = sanitizeSessionName(name) ?? "zsh";
    this.scrollback = new Scrollback(opts.scrollbackChars);
    this.marks = opts.shellMarks ?? process.platform === "win32" ? new ShellMarks(blocksNonce, isAgentProgram) : null;
    this.foreground = new ForegroundWatch({
      program: () => (this.marks ? this.marks.program : pty.process),
      idle: () => this.atPrompt(),
      onEnter: () => {
        void (this.marks ? Promise.resolve(this.marks.command) : (opts.frontArgs ?? frontArgs)(pty.pid)).then((args) => {
          if (!this.exited && !this.askedAgent && isAgentProgram(this.program()) && !launchedWithRequest(args)) this.setAgentFresh(true);
        });
      },
      onLeft: () => {
        this.setAgentFresh(false);
        for (const v of this.viewers) v.agentLeft?.();
      },
    });
    pty.onData((data) => {
      this._lastActivityAt = Date.now();
      this.marks?.feed(data);
      this.foreground.output();
      if (this.onAgyStatus) for (const st of this.oscStatus.feed(data)) this.onAgyStatus(st);
      this.scrollback.push(data);
      const n = this.scrollback.end;
      for (const v of this.viewers) v.output(data, n);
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

  /** Pid do shell da aba, se o pty informar. */
  get pid(): number | undefined {
    return this.pty.pid;
  }

  /** O shell está parado, esperando um comando, sem nada escrito na linha? Na dúvida, não. */
  async isIdle(): Promise<boolean> {
    if (this.exited || this._typed) return false;
    const idle = await this.atPrompt();
    return idle && !this.exited && !this._typed;
  }

  private atPrompt(): Promise<boolean> {
    return this.marks ? Promise.resolve(this.marks.idle) : (this.opts.shellIdle ?? shellIdle)(this.pty.pid);
  }

  /** Pasta que o próprio shell informou (Windows); null = perguntar ao sistema. */
  get reportedCwd(): string | null {
    return this.marks?.cwd ?? null;
  }

  get lastActivityAt(): number {
    return this._lastActivityAt;
  }

  /** Posição atual no fluxo de saída (dentro de `onAgyStatus`, o começo do trecho que trouxe o estado). */
  get outputEnd(): number {
    return this.scrollback.end;
  }

  /** Saída desta aba a partir de `from`, só para conferir a pergunta do agy: nunca é gravada nem enviada. */
  outputSince(from: number): string {
    return this.scrollback.since(from).data;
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

  /**
   * Conecta um visualizador. Ele recebe primeiro o plano de retomada e depois o histórico:
   * só o que falta desde `from` (reconexão) ou o histórico recente inteiro (conexão nova).
   * Só saída é reenviada; entrada nunca é repetida.
   */
  attach(viewer: Viewer, from?: number | null): ResumePlan {
    this.clearIdleTimer();
    this.viewers.add(viewer);
    const { plan, data } = this.scrollback.since(from);
    viewer.resumed?.(plan);
    if (this.agentIsFresh) viewer.agentFresh?.(true);
    if (data) {
      viewer.history?.();
      viewer.output(data, this.scrollback.end);
    }
    return plan;
  }

  private program(): string | undefined {
    if (this.marks) return this.marks.program;
    try {
      return this.pty.process;
    } catch {
      return undefined; // o terminal fechou agora
    }
  }

  get closed(): boolean {
    return this.exited;
  }

  /** Há com certeza uma IA em primeiro plano nesta aba? Na dúvida, não. */
  async agentInFront(): Promise<boolean> {
    if (this.exited) return false;
    const name = this.program();
    if (this.marks) return this.marks.single && isAgentProgram(name);
    if (isAgentProgram(name)) return true;
    if (name?.split("/").at(-1) !== "node") return false;
    // IA instalada pelo npm aparece como "node /caminho/codex".
    const args = await (this.opts.frontArgs ?? frontArgs)(this.pty.pid);
    return !this.exited && isAgentProgram(args.split(/\s+/)[1]);
  }

  /** Pode haver texto da pessoa ainda não enviado. */
  get hasDraft(): boolean {
    return this._typed;
  }

  /** Quantas vezes alguém digitou nesta aba. */
  get inputs(): number {
    return this._inputs;
  }

  private setAgentFresh(on: boolean): void {
    if (this.agentIsFresh === on) return;
    this.agentIsFresh = on;
    for (const v of this.viewers) v.agentFresh?.(on);
  }

  detach(viewer: Viewer): void {
    this.viewers.delete(viewer);
    if (this.viewers.size === 0) this.armIdleTimer();
  }

  write(data: string): void {
    if (!this.exited) {
      this._lastActivityAt = Date.now();
      // Enter, Ctrl+C, Ctrl+D e Ctrl+U deixam a linha vazia; qualquer outra tecla pode ter escrito nela.
      if (isUserKeystroke(data)) {
        this._inputs++;
        this._typed = !/[\r\n\x03\x04\x15]$/.test(data);
        if (/[\r\n]/.test(data)) {
          this.askedAgent = isAgentProgram(this.program());
          this.setAgentFresh(false);
        }
      }
      this.pty.write(data);
    }
  }

  resize(cols: number, rows: number): void {
    if (!this.exited) this.pty.resize(cols, rows);
  }

  /** Entrega um aviso a quem está assistindo esta sessão; devolve quantos receberam. */
  notify(kind: NotifyKind, agent: NotifyAgent = "claude", pushed = false): number {
    let delivered = 0;
    for (const v of this.viewers) {
      if (v.notify) {
        v.notify(kind, agent, pushed);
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
    this.foreground.stop();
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
  private readonly listeners = new Set<(change: SessionChange) => void>();
  private readonly agyListeners = new Set<(sessionId: string, status: AgyStatus) => void>();

  private readonly shellName: string;

  constructor(spawn: SpawnPty, opts: SessionOptions) {
    this.spawn = spawn;
    this.opts = opts;
    this.shellName = opts.shellName ?? "zsh";
  }

  /** Avisa quando uma aba abre, fecha ou muda de nome (painel dos agentes, item 9). */
  onChange(listener: (change: SessionChange) => void): void {
    this.listeners.add(listener);
  }

  /** Avisa o estado do agy (OSC 7501) achado na saída de qualquer aba. */
  onAgyStatus(listener: (sessionId: string, status: AgyStatus) => void): void {
    this.agyListeners.add(listener);
  }

  private emit(change: SessionChange): void {
    for (const l of this.listeners) {
      try {
        l(change);
      } catch {
        // Um ouvinte com erro não impede a aba de abrir ou fechar.
      }
    }
  }

  /**
   * Devolve a sessão `id` se ela ainda existir; senão cria uma nova. `cwd` (já conferido pelo
   * servidor) só vale para a sessão nova: a que já existe continua onde está.
   */
  getOrCreate(id: string | null, cols: number, rows: number, cwd?: string): Session {
    const existing = id ? this.sessions.get(id) : undefined;
    if (existing) {
      existing.resize(cols, rows);
      return existing;
    }
    const name = `${this.shellName} ${this.lowestFreeNumber()}`;
    // O id nasce antes do shell para ir no ambiente dele (o hook do Claude avisa qual aba é).
    const newId = randomUUID();
    const nonce = newBlocksNonce();
    const session = new Session(this.spawn(cols, rows, newId, nonce, cwd), this.opts, (s) => {
      if (this.sessions.delete(s.id)) this.emit({ type: "closed", id: s.id });
    }, name, newId, nonce);
    session.onAgyStatus = (status) => {
      for (const l of this.agyListeners) {
        try {
          l(session.id, status);
        } catch {
          // Um ouvinte com erro não atrapalha a saída do terminal.
        }
      }
    };
    this.sessions.set(session.id, session);
    this.emit({ type: "opened", id: session.id });
    return session;
  }

  /**
   * Menor número livre entre as abas "zsh N" (ou "bash N", conforme o shell) abertas: fechou a zsh 2 e abriu outra,
   * ela volta a ser zsh 2 (em vez de contar para sempre: zsh 6, 7, 11…).
   * Abas renomeadas não ocupam número.
   */
  private lowestFreeNumber(): number {
    const used = new Set<number>();
    for (const s of this.sessions.values()) {
      const [shell, number, ...rest] = s.name.split(" ");
      if (shell === this.shellName && rest.length === 0 && /^[1-9]\d{0,5}$/.test(number ?? "")) used.add(Number(number));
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
    this.emit({ type: "renamed", id: s.id });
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
