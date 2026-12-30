/** Small bounded supervisor, launched inside a kill-on-close Windows job. */
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { rotateLogIfOversized } from './launchd.ts';
import { tr } from './idioma.ts';
import { readFrame, validRequest, portAccepts } from './windows-control.ts';
import { PowerShell, QUERY_PROCESS, matchesIdentity, windowsQuote, type Identity } from './windows-service-tools.ts';

export function servicePlatform(platform: string): 'windows' | 'linux' | 'mac' | 'unsupported' {
  return platform === 'win32' ? 'windows' : platform === 'linux' ? 'linux' : platform === 'darwin' ? 'mac' : 'unsupported';
}
export function restartDelay(failures: number, uptime: number): number | null {
  if (uptime >= 120_000) return 1000;
  return failures >= 8 ? null : Math.min(30_000, 1000 * 2 ** failures);
}
export type WindowsServiceConfig = {
  secret: string; pipe: string; version: 1; taskName: string; sid: string; node: string; supervisor: string; entry: string;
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
  const c = readJson<WindowsServiceConfig>(configPath);
  const ps = new PowerShell();
  const self = ps.json<Identity>(QUERY_PROCESS, { pid: process.pid });
  const runtime: Runtime = { supervisor: self, server: null, state: 'starting' };
  const publish = () => saveRuntime(join(c.dir, 'runtime.json'), runtime);
  let child: ReturnType<typeof spawn> | null = null;
  let stopping = false; let failures = 0; let timer: NodeJS.Timeout | undefined;
  const log = (message: string) => {
    const file = join(c.logDir, 'supervisor.log'); rotateLogIfOversized(file);
    appendFileSync(file, new Date().toISOString() + ' ' + message + '\n');
  };
  const stop = () => {
    if (stopping) return;
    stopping = true; clearTimeout(timer); runtime.state = 'stopping'; publish();
    if (child?.connected) child.disconnect();
    const finish = () => { lock.close(); process.exit(0); };
    if (!child || child.exitCode !== null) finish();
    else child.once('exit', finish);
  };
  const lock = createServer(socket => {
    readFrame(socket, value => {
      if (!validRequest(value, c.secret)) { socket.destroy(); return; }
      if (value.command === 'stop') { socket.end(JSON.stringify({stopping: true, pid: process.pid}) + '\n'); stop(); }
      else void (async () => {
        const alive = !!child && child.exitCode === null && !!child.pid;
        const running = alive && await portAccepts(c.env.TERMPAD_HOST || '127.0.0.1', Number(c.env.TERMPAD_PORT || 7681));
        socket.end(JSON.stringify({installed: true, running, state: running ? 'running' : runtime.state === 'running' ? 'starting' : runtime.state, pid: child?.pid, supervisorPid: process.pid}) + '\n');
      })().catch(() => socket.destroy());
    });
  });
  lock.maxConnections = 16;
  await new Promise<void>((resolve,reject) => { lock.once('error', reject); lock.listen(c.pipe, resolve); });
  process.on('SIGTERM', stop); process.on('SIGINT', stop);
  const launch = () => {
    if (stopping) return;
    const started = Date.now(); runtime.state = 'starting'; runtime.server = null; publish();
    child = spawn(c.node, ['--import', pathToFileURL(join(dirname(c.supervisor), 'windows-parent.ts')).href, c.entry], {
      cwd: c.cwd, windowsHide: true, shell: false, stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
      env: {...process.env, ...c.env, PATH: c.path, USERPROFILE: dirname(c.logDir), TERMPAD_DAEMON: '1'},
    });
    for (const [stream, name] of [[child.stdout, 'server.log'], [child.stderr, 'server.err.log']] as const) {
      stream?.on('data', chunk => { const file = join(c.logDir,name); rotateLogIfOversized(file); appendFileSync(file,chunk); });
    }
    if (child.pid) { try { runtime.server = ps.json<Identity>(QUERY_PROCESS, {pid: child.pid}); } catch { /* already exited; backoff handles it */ } runtime.state = 'running'; publish(); }
    let finished = false;
    const exited = () => {
      if (finished) return; finished = true;
      if (stopping) return;
      const uptime = Date.now() - started; const delay = restartDelay(failures,uptime);
      failures = uptime >= 120000 ? 0 : failures + 1;
      runtime.server = null; runtime.state = delay === null ? 'failed' : 'backoff'; publish();
      if (delay === null) { log(tr('Muitas quedas; serviço parado. Confira server.err.log.', 'Too many crashes; service stopped. Check server.err.log.')); lock.close(); }
      else { log(tr('Servidor caiu; aguardando nova tentativa.', 'Server exited; waiting to retry.')); timer = setTimeout(launch,delay); }
    };
    child.once('error',exited); child.once('exit',exited);
  };
  launch();
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try { await supervise(process.argv[2]!); }
  catch { process.exitCode = 1; }
}
