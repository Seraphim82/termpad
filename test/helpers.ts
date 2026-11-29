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
