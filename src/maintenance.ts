/** Bloqueio em disco comum à atualização e à reinstalação, inclusive após reiniciar o HTTP. */
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { redactForDisplay, type RedeployStartResult } from './redeploy.ts';

type RecordState = { finishedAt?: number; pid?: number; startedAt?: number };
export class Maintenance {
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
  acquire(): RedeployStartResult {
    try { mkdirSync(join(this.dir, 'maintenance.lock'), { mode: 0o700 }); }
    catch { return { started: false, reason: 'already_running' }; }
    const last = this.read();
    const remaining = 60_000 - (this.now() - (last.finishedAt ?? -Infinity));
    if (remaining > 0) {
      rmSync(join(this.dir, 'maintenance.lock'), { recursive: true, force: true });
      return { started: false, reason: 'cooldown', retryAfterSec: Math.ceil(remaining / 1000) };
    }
    this.save({ startedAt: this.now() });
    return { started: true };
  }
  claim() { this.save({ startedAt: this.now(), pid: process.pid }); }
  finish(message?: string) {
    if (message) {
      const tmp = join(this.dir, `result-${randomUUID()}.tmp`);
      writeFileSync(tmp, JSON.stringify({ message: redactForDisplay(message), finishedAt: this.now() }), { mode: 0o600 });
      renameSync(tmp, join(this.dir, 'update-all-result.json'));
    }
    this.save({ finishedAt: this.now() });
    rmSync(join(this.dir, 'maintenance.lock'), { recursive: true, force: true });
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
