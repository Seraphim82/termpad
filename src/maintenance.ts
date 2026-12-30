/** Bloqueio em disco comum à atualização e à reinstalação, inclusive após reiniciar o HTTP. */
import { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { DEFAULT_REDEPLOY_COOLDOWN_MS, DEFAULT_REDEPLOY_FAILURE_COOLDOWN_MS, redactForDisplay, type RedeployStartResult } from './redeploy.ts';

type RecordState = { owner?: string; finishedAt?: number; failed?: boolean; pid?: number; startedAt?: number };
export class Maintenance {
  owner?: string;
  dir: string;
  now: () => number;
  constructor(dir: string, now = Date.now) { this.dir = dir; this.now = now; mkdirSync(dir, { recursive: true, mode: 0o700 }); }
  private read(): RecordState {
    try { return JSON.parse(readFileSync(join(this.dir, 'maintenance.json'), 'utf8')); } catch { return {}; }
  }
  private save(value: RecordState) {
    const tmp = join(this.dir, `maintenance-${randomUUID()}.tmp`);
    writeFileSync(tmp, JSON.stringify(value), { mode: 0o600 });
    renameSync(tmp, join(this.dir, 'maintenance.json'));
  }
  /** Gerações mortas ficam como cerca: dois recuperadores disputam a mesma geração seguinte. */
  private enterGuard(): string | null {
    for (let generation = 0; generation < 128; generation++) {
      const path = join(this.dir, `maintenance.guard-${generation}`);
      try {
        mkdirSync(path);
        writeFileSync(join(path, 'pid'), String(process.pid), { mode: 0o600 });
        return path;
      } catch {
        try {
          const age = Date.now() - statSync(path).mtimeMs;
          let pid = 0;
          try { pid = Number(readFileSync(join(path, 'pid'), 'utf8')); } catch {}
          if (age > 3600000) continue;
          if (!pid) { if (age > 120000) continue; return null; }
          try { process.kill(pid, 0); return null; }
          catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ESRCH') return null; }
        } catch { return null; }
      }
    }
    return null;
  }
  acquire(): RedeployStartResult {
    const guard = this.enterGuard();
    if (!guard) return { started: false, reason: 'already_running' };
    try {
      const last = this.read();
      let alive = false;
      if (last.pid) { try { process.kill(last.pid, 0); alive = true; } catch (e) { alive = (e as NodeJS.ErrnoException).code !== 'ESRCH'; } }
      if (last.owner && this.now() - (last.startedAt ?? 0) < 3600000 &&
          (last.pid ? alive : this.now() - (last.startedAt ?? 0) < 120000)) return { started: false, reason: 'already_running' };
      const wait = last.failed ? DEFAULT_REDEPLOY_FAILURE_COOLDOWN_MS : DEFAULT_REDEPLOY_COOLDOWN_MS;
      const remaining = wait - (this.now() - (last.finishedAt ?? -Infinity));
      if (remaining > 0) return { started: false, reason: 'cooldown', retryAfterSec: Math.ceil(remaining / 1000) };
      this.owner = randomUUID();
      this.save({ owner: this.owner, startedAt: this.now() });
      return { started: true };
    } finally { rmSync(guard, { recursive: true, force: true }); }
  }
  claim(pid = process.pid) {
    // Outro processo segura a guarda por milissegundos: sem o pid gravado, um trabalho em andamento pareceria morto.
    let guard = this.enterGuard();
    for (let i = 0; !guard && i < 40; i++) {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
      guard = this.enterGuard();
    }
    if (!guard) throw new Error('Outro pedido está conferindo o bloqueio. Tente novamente.');
    try {
      const last = this.read();
      this.owner ??= last.owner;
      if (last.owner !== this.owner) throw new Error('Bloqueio pertence a outro pedido.');
      this.save({ ...last, pid });
    } finally { rmSync(guard, { recursive: true, force: true }); }
  }
  finish(message?: string, failed = false) {
    const guard = this.enterGuard();
    if (!guard) { setTimeout(() => this.finish(message, failed), 25); return; }
    try {
      if (!this.owner || this.read().owner !== this.owner) return;
      if (message) {
        const tmp = join(this.dir, `result-${randomUUID()}.tmp`);
        writeFileSync(tmp, JSON.stringify({ message: redactForDisplay(message), finishedAt: this.now() }), { mode: 0o600 });
        renameSync(tmp, join(this.dir, 'update-all-result.json'));
      }
      this.save({ finishedAt: this.now(), failed });
    } finally { rmSync(guard, { recursive: true, force: true }); }
  }
  takeResult(): { message: string; finishedAt: number } | null {
    const taken = join(this.dir, `taken-${randomUUID()}.json`);
    try {
      renameSync(join(this.dir, 'update-all-result.json'), taken);
      return JSON.parse(readFileSync(taken, 'utf8'));
    } catch { return null; }
    finally { rmSync(taken, { force: true }); }
  }
}
