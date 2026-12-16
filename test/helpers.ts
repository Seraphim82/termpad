/** Pseudo-terminal falso para testar sem abrir um shell de verdade. */
import type { PtyLike } from "../src/sessions.ts";

export class FakePty implements PtyLike {
  written: string[] = [];
  size: [number, number];
  killed = false;
  private dataListeners: ((d: string) => void)[] = [];
  private exitListeners: ((e: { exitCode: number }) => void)[] = [];

  constructor(cols = 80, rows = 24) {
    this.size = [cols, rows];
  }
  onData(l: (d: string) => void) { this.dataListeners.push(l); }
  onExit(l: (e: { exitCode: number }) => void) { this.exitListeners.push(l); }
  write(d: string) {
    this.written.push(d);
    this.emit(`echo:${d}`); // simula o eco do shell
  }
  resize(cols: number, rows: number) { this.size = [cols, rows]; }
  kill() { this.killed = true; }

  emit(d: string) { for (const l of this.dataListeners) l(d); }
  exit(code: number) { for (const l of this.exitListeners) l({ exitCode: code }); }
}

/** O que o terminal do iPad manda sozinho (nunca é resposta sua). */
export const AUTOMATIC = [
  "\x1b[<35;10;5M", "\x1b[<0;1;1m", "\x1b[<35;10;5M\x1b[<35;11;5M", "\x1b[M #!", "\x1b[32;10;5M", // mouse
  "\x1b[I", "\x1b[O", // foco
  "\x1b[?1;2c", "\x1b[>0;276;0c", // resposta ao ESC [ c (o Claude Code pergunta isso)
  "\x1b]7501;x\x07", "\x1b]11;rgb:0000/0000/0000\x1b\\", // resposta a OSC
  "\x1b[12;5R", "\x1b[?2004;1$y", "\x1b[8;30;100t", "\x1bP1$r0m\x1b\\", // posição, modos, janela, DCS
  "\x1b[<35;10;5M1", "", // misturado ou vazio
];
/** Teclas de verdade. */
export const KEYS = ["1", "y", "n", "\x1b", "\r", "\x03", "\x1b[A", "\x1bOB", "\x1b[3~", "ls\r", "\x1b[200~colado\nlinha\x1b[201~"];

/**
 * Ambiente que impede qualquer teste de usar o Tailscale de verdade do Mac. O desinstalador
 * acha o `tailscale` por caminho fixo e, sem isto, rodava `serve --https=443 off` no Mac real
 * (o HTTPS do termpad sumia a cada npm test).
 */
export const NO_REAL_TAILSCALE = { TERMPAD_TAILSCALE_CLI: "/nonexistent/termpad-test-tailscale" } as const;
