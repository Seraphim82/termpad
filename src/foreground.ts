/**
 * O que está em primeiro plano numa aba (roteiro 2.6, item 9): serve para a pergunta "Como você quer
 * trabalhar?" voltar quando a pessoa sai de uma IA, e nunca aparecer por cima de um programa rodando.
 */
import { execFile } from "node:child_process";

/** Nomes com que cada IA aparece no sistema (o agy do Mac é um atalho para `agy-bin`). */
const AGENT_PROGRAMS = new Set(["codex", "claude", "agy", "agy-bin", "opencode"]);

/** O próprio shell está em primeiro plano, sem nenhum programa na frente? Na dúvida, não. */
export function shellIdle(pid: number | undefined): Promise<boolean> {
  if (!pid) return Promise.resolve(false);
  return new Promise((resolve) => {
    execFile("/bin/ps", ["-o", "pgid=,tpgid=", "-p", String(pid)], { timeout: 1_500 }, (err, out) => {
      const [pgid, front] = String(out).trim().split(/\s+/);
      resolve(!err && Boolean(pgid) && pgid === front && pgid === String(pid));
    });
  });
}

export interface ForegroundOptions {
  program: () => string | undefined;
  idle: () => Promise<boolean>;
  onLeft: () => void;
  /** Uma IA acabou de ficar em primeiro plano. */
  onEnter?: () => void;
  /** Espera depois da saída do terminal antes de olhar (ms). */
  delayMs?: number;
  /** A IA precisa ter ficado aberta este tempo (`claude --version` não conta). */
  minRunMs?: number;
}

/** Tentativas até o shell assentar (o prompt pode rodar programas rápidos, como o git). */
const SETTLE_TRIES = 6;

/**
 * Percebe a saída de uma IA sem ficar perguntando ao sistema: só olha pouco depois de o terminal escrever
 * alguma coisa, e quem sai de um programa sempre recebe o prompt de volta.
 */
export class ForegroundWatch {
  private readonly o: ForegroundOptions;
  private timer: NodeJS.Timeout | undefined;
  private since: number | null = null;
  private tries = 0;
  private stopped = false;

  constructor(o: ForegroundOptions) {
    this.o = o;
  }

  output(): void {
    if (this.timer || this.stopped) return;
    this.timer = setTimeout(() => void this.look(), this.o.delayMs ?? 300);
    this.timer.unref();
  }

  stop(): void {
    this.stopped = true;
    clearTimeout(this.timer);
  }

  private async look(): Promise<void> {
    let name: string | undefined;
    try {
      name = this.o.program();
    } catch { /* o terminal fechou agora */ }
    if (name && AGENT_PROGRAMS.has(name.split("/").at(-1)!)) {
      if (this.since === null) {
        this.since = Date.now();
        this.o.onEnter?.();
      }
      this.tries = 0;
    } else if (this.since !== null) {
      if (Date.now() - this.since < (this.o.minRunMs ?? 3_000)) this.since = null;
      else if (await this.o.idle()) {
        this.since = null;
        this.tries = 0;
        if (!this.stopped) this.o.onLeft();
      } else if (++this.tries >= SETTLE_TRIES) {
        // Outro programa entrou no lugar (`claude && npm test`): não foi uma volta ao terminal.
        this.since = null;
        this.tries = 0;
      }
    }
    this.timer = undefined;
    if (this.since !== null && this.tries > 0) this.output();
  }
}
