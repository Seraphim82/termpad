/** Small bounded supervisor, launched inside a kill-on-close Windows job. */
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { rotateLogIfOversized } from './launchd.ts';
import { tr } from './idioma.ts';
import { jobCommand } from './windows-job.ts';
import { PowerShell, QUERY_PROCESS, matchesIdentity, windowsQuote, type Identity } from './windows-service-tools.ts';

export function servicePlatform(platform: string): 'windows' | 'linux' | 'mac' | 'unsupported' {
  return platform === 'win32' ? 'windows' : platform === 'linux' ? 'linux' : platform === 'darwin' ? 'mac' : 'unsupported';
}
export function restartDelay(failures: number, uptime: number): number | null {
  if (uptime >= 120_000) return 1000;
  return failures >= 8 ? null : Math.min(30_000, 1000 * 2 ** failures);
}
export type WindowsServiceConfig = {
  version: 1; taskName: string; sid: string; node: string; supervisor: string; entry: string;
  cwd: string; dir: string; logDir: string; path: string; env: Record<string, string>;
};
export type Runtime = { supervisor: Identity; server: Identity | null; state: 'starting' | 'running' | 'backoff' | 'failed' | 'stopping' };
export function readJson<T>(path: string): T {
  try { return JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, '')) as T; }
  catch { throw new Error(tr('Não foi possível ler o estado do serviço.', 'Could not read the service state.')); }
}
export function saveRuntime(path: string, runtime: Runtime): void {
  writeFileSync(path + '.tmp', JSON.stringify(runtime), { mode: 0o600 });
  renameSync(path + '.tmp', path);
}

export async function supervise(configPath: string): Promise<void> {
  if (process.platform !== 'win32') throw new Error('Windows only');
  const c = readJson<WindowsServiceConfig>(configPath);
  const ps = new PowerShell();
  const self = ps.json<Identity>(QUERY_PROCESS, { pid: process.pid });
  const bootstrap = readJson<Identity>(join(c.dir, 'bootstrap.json'));
  if (!matchesIdentity(bootstrap, self)) throw new Error('Supervisor must be started by its job guard');
  const runtimePath = join(c.dir, 'runtime.json');
  const record = join(c.dir, 'server.json');
  const lock = createServer(socket => socket.destroy());
  // Kernel owns this lock. No stale lock file after a crash. Per-account, across copies and sessions.
  await new Promise<void>((resolve, reject) => {
    lock.once('error', reject);
    lock.listen('\\\\.\\pipe\\' + c.taskName, resolve);
  });
  let guardian: ReturnType<typeof spawn> | null = null;
  let timer: NodeJS.Timeout | undefined;
  let stopping = false;
  let failures = 0;
  const runtime: Runtime = { supervisor: self, server: null, state: 'starting' };
  const publish = () => saveRuntime(runtimePath, runtime);
  const log = (message: string) => {
    const path = join(c.logDir, 'supervisor.log');
    rotateLogIfOversized(path);
    appendFileSync(path, new Date().toISOString() + ' ' + message + '\n');
  };
  const stop = () => {
    if (stopping) return;
    stopping = true;
    clearTimeout(timer);
    runtime.state = 'stopping'; publish();
    // Parent guard closes the enclosing job when this supervisor exits, including a stuck guardian.
    guardian?.kill();
    lock.close();
    process.exitCode = 0;
  };
  process.on('SIGTERM', stop); process.on('SIGINT', stop);
  publish();
  const launch = () => {
    if (stopping) return;
    runtime.server = null; runtime.state = 'starting'; publish();
    rmSync(record, { force: true });
    for (const file of ['server.log', 'server.err.log']) rotateLogIfOversized(join(c.logDir, file));
    const started = Date.now();
    guardian = spawn(ps.executable, ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', jobCommand({
      executable: c.node, commandLine: [c.node, c.entry].map(windowsQuote).join(' '), cwd: c.cwd, record, pipe: true,
    })], {
      windowsHide: true, shell: false, cwd: c.cwd,
      env: { ...process.env, ...c.env, PATH: c.path, HOME: dirname(c.logDir), TERMPAD_DAEMON: '1' }, stdio: ['ignore', 'pipe', 'pipe'],
    });
    // Append each chunk afresh so rotation can truncate an open log without a stale file offset.
    // The guard catches errors and emits only a fixed message; server stderr remains available.
    guardian.stdout?.on('data', chunk => { rotateLogIfOversized(join(c.logDir, 'server.log')); appendFileSync(join(c.logDir, 'server.log'), chunk); });
    guardian.stderr?.on('data', chunk => { rotateLogIfOversized(join(c.logDir, 'server.err.log')); appendFileSync(join(c.logDir, 'server.err.log'), chunk); });
    const poll = setInterval(() => {
      if (!existsSync(record)) return;
      try {
        const server = readJson<Identity>(record);
        if (!matchesIdentity(server, ps.json<Identity | null>(QUERY_PROCESS, { pid: server.pid }))) return;
        runtime.server = server; runtime.state = 'running'; publish();
        clearInterval(poll);
      } catch { /* incomplete record or transient CIM failure: never claim running */ }
    }, 250);
    let finished = false;
    const exited = () => {
      if (finished) return; finished = true; clearInterval(poll);
      if (stopping) return;
      const uptime = Date.now() - started;
      const delay = restartDelay(failures, uptime);
      failures = uptime >= 120_000 ? 0 : failures + 1;
      runtime.server = null; runtime.state = delay === null ? 'failed' : 'backoff'; publish();
      if (delay === null) {
        log(tr('Muitas quedas seguidas. Serviço parado; confira server.log e reinstale o serviço.', 'Too many crashes in a row. Service stopped; check server.log and reinstall the service.'));
        // Intentional crash-loop cutoff is a successful task exit: scheduler must not reset the budget.
        lock.close(); process.exitCode = 0;
      } else {
        log(tr(`Servidor caiu; nova tentativa em ${delay} ms.`, `Server exited; retrying in ${delay} ms.`));
        timer = setTimeout(launch, delay);
      }
    };
    guardian.once('error', exited); guardian.once('exit', exited);
  };
  launch();
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try { await supervise(process.argv[2]!); }
  catch { process.exitCode = 1; }
}
