/** Per-user scheduled task. All Windows operations are injectable for tests on other hosts. */
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, win32 } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadOrCreateToken, rotateToken } from './auth.ts';
import { loadConfig } from './config.ts';
import { tr } from './idioma.ts';
import { collectServiceEnv } from './launchd.ts';
import { pairingFileFor } from './pairing.ts';
import { localAddresses, printConnectionInfo } from './qr.ts';
import { detectActiveTailscaleHttpsUrl } from './tailscale-serve.ts';
import { jobCommand } from './windows-job.ts';
import { readJson, type Runtime, type WindowsServiceConfig } from './windows-supervisor.ts';
import {
  ACL_SCRIPT, buildHiddenLauncher, CURRENT_SID, matchesIdentity, PowerShell, QUERY_PROCESS, QUERY_LISTENER, STOP_TREE,
  TASK_DELETE, TASK_DISABLE, TASK_QUERY, TASK_REGISTER, TASK_START, taskNameForSid, windowsQuote, type Identity,
} from './windows-service-tools.ts';

export function windowsServiceDir(home = homedir()): string { return join(home, '.termpad', 'windows-service'); }
export function windowsConfigPath(home = homedir()): string { return join(windowsServiceDir(home), 'config.json'); }
export type TaskInfo = { state: string; execute: string; arguments: string; user: string };
export type WindowsOptions = { home?: string; project?: string; node?: string; ps?: PowerShell; sleep?: (ms: number) => Promise<void> };
export class WindowsService {
  home: string; dir: string; configPath: string; project: string; node: string; ps: PowerShell;
  sleep: (ms: number) => Promise<void>;
  constructor(options: WindowsOptions = {}) {
    this.home = options.home ?? homedir(); this.dir = windowsServiceDir(this.home);
    this.configPath = windowsConfigPath(this.home);
    this.project = options.project ?? join(dirname(fileURLToPath(import.meta.url)), '..');
    this.node = options.node ?? process.execPath; this.ps = options.ps ?? new PowerShell();
    this.sleep = options.sleep ?? (ms => new Promise(resolve => setTimeout(resolve, ms)));
  }
  identity(pid: number): Identity | null { return this.ps.json(QUERY_PROCESS, { pid }); }
  config(): WindowsServiceConfig | null { return existsSync(this.configPath) ? readJson(this.configPath) : null; }
  private(paths: string[]): void { this.ps.json(ACL_SCRIPT, { paths }); }
  preparePrivateState(): void {
    const state = join(this.home, '.termpad');
    mkdirSync(state, { recursive: true }); this.private([state]);
    mkdirSync(this.dir, { recursive: true }); this.private([this.dir]);
    // Existing token may predate Windows ACL support; inheritance alone cannot fix it.
    const token = join(state, 'token');
    if (existsSync(token)) this.private([token]);
    const existing = [
      ...['config.json', 'launch.vbs', 'runtime.json', 'runtime.json.tmp', 'bootstrap.json', 'server.json', 'stop'].map(f => join(this.dir, f)),
      ...['server.log', 'server.err.log', 'supervisor.log', 'server.log.1', 'server.err.log.1', 'supervisor.log.1'].map(f => join(state, f)),
    ].filter(p => existsSync(p));
    if (existing.length) this.private(existing);
  }
  async task(): Promise<{ name: string; info: TaskInfo | null }> {
    const sid = this.ps.json<string>(CURRENT_SID, {});
    if (!/^S-1-\d+(?:-\d+)+$/.test(sid)) throw new Error('Invalid account SID');
    const name = taskNameForSid(sid);
    const info = this.ps.json<TaskInfo | null>(TASK_QUERY, { name });
    if (info) {
      const wscript = win32.join(win32.dirname(win32.dirname(win32.dirname(this.ps.executable))), 'wscript.exe');
      if (info.execute.toLowerCase() !== wscript.toLowerCase() || info.arguments !== windowsQuote(join(this.dir, 'launch.vbs')) || info.user !== sid) {
        throw new Error(tr('Já existe uma tarefa com esse nome que pertence a outra instalação.', 'A task with this name already exists and belongs to another installation.'));
      }
    }
    return { name, info };
  }
  runtime(): Runtime | null {
    const path = join(this.dir, 'runtime.json');
    return existsSync(path) ? readJson<Runtime>(path) : null;
  }
  owns(id: Identity | null, c: WindowsServiceConfig): boolean {
    return !!id && id.executable?.toLowerCase() === c.node.toLowerCase() && matchesIdentity(id, this.identity(id.pid));
  }
  async status(): Promise<{ installed: boolean; running: boolean; state: string; pid?: number }> {
    const { info } = await this.task();
    const c = this.config();
    const r = this.runtime();
    const expected = c ?? { node: this.node } as WindowsServiceConfig;
    const alive = !!r && this.owns(r.supervisor, expected);
    const serverAlive = alive && r?.state === 'running' && this.owns(r.server, expected);
    const running = serverAlive && this.ps.json<boolean>(QUERY_LISTENER, { pid: r!.server!.pid, port: loadConfig(c?.env ?? {}, { addresses: [] }).port }) === true;
    return { installed: !!info && !!c, running, state: running ? 'running' : serverAlive ? 'starting' : alive ? r!.state : c || info ? 'stopped' : 'not-installed', pid: running ? r!.server!.pid : undefined };
  }
  /** Stop only identities recorded by our private guard. Disabled first; config stays if stop fails. */
  async stop(remove: boolean): Promise<void> {
    const { name, info } = await this.task();
    const c = this.config();
    if (existsSync(this.dir)) { this.preparePrivateState(); writeFileSync(join(this.dir, 'stop'), 'stop'); }
    if (info) this.ps.json(TASK_DISABLE, { name });
    const identities: Identity[] = [];
    const runtime = this.runtime();
    if (runtime) identities.push(runtime.supervisor, ...(runtime.server ? [runtime.server] : []));
    for (const file of ['bootstrap.json', 'server.json']) {
      const path = join(this.dir, file);
      if (existsSync(path)) identities.push(readJson<Identity>(path));
    }
    for (const id of identities) {
      if (!matchesIdentity(id, this.identity(id.pid))) continue;
      if (id.executable.toLowerCase() !== (c?.node ?? this.node).toLowerCase()) {
        throw new Error(tr('Não pude confirmar o executável do serviço; nada foi apagado.', 'Could not verify the service executable; nothing was deleted.'));
      }
      this.ps.json(STOP_TREE, id);
    }
    for (const id of identities) {
      if (matchesIdentity(id, this.identity(id.pid))) throw new Error(tr('O serviço ainda está rodando; os arquivos foram mantidos.', 'The service is still running; its files were kept.'));
    }
    if (info) {
      // WScript remains alive only while waiting for the guard. Stop it after the owned tree.
      this.ps.json(`Stop-ScheduledTask -TaskName $d.name; $true | ConvertTo-Json`, { name });
      if (remove) this.ps.json(TASK_DELETE, { name });
    }
    if (remove) {
      // A delayed guard also checks config existence before resuming its suspended child.
      for (const file of ['config.json', 'launch.vbs', 'runtime.json', 'bootstrap.json', 'server.json', 'runtime.json.tmp']) rmSync(join(this.dir, file), { force: true });
    }
  }
  async start(): Promise<void> {
    const { name, info } = await this.task();
    if (!info || !this.config()) throw new Error(tr('O serviço não está instalado.', 'The service is not installed.'));
    rmSync(join(this.dir, 'stop'), { force: true });
    this.ps.json(`Enable-ScheduledTask -TaskName $d.name | Out-Null; $true | ConvertTo-Json`, { name });
    this.ps.json(TASK_START, { name });
    for (let i = 0; i < 40; i++) {
      await this.sleep(500);
      const st = await this.status();
      if (st.running) return;
      if (st.state === 'failed') break;
    }
    throw new Error(tr('O serviço não ficou de pé. Confira os logs em ~/.termpad.', 'The service did not stay up. Check the logs in ~/.termpad.'));
  }
  async restart(): Promise<void> { await this.stop(false); await this.start(); }
  async install(serviceEnv: Record<string, string>): Promise<void> {
    // Validate collision before writing any private material or stopping anything.
    const { name } = await this.task();
    this.preparePrivateState();
    await this.stop(false);
    const sid = this.ps.json<string>(CURRENT_SID, {});
    const c: WindowsServiceConfig = {
      version: 1, taskName: name, sid, node: this.node, supervisor: join(this.project, 'src', 'windows-supervisor.ts'),
      entry: join(this.project, 'src', 'main.ts'), cwd: this.project, dir: this.dir, logDir: join(this.home, '.termpad'),
      path: process.env.PATH ?? process.env.Path ?? '', env: serviceEnv,
    };
    // The directory is already private before the first byte of TERMPAD_TOKEN is written.
    writeFileSync(this.configPath, JSON.stringify(c), { mode: 0o600 }); this.private([this.configPath]);
    const command = jobCommand({ executable: c.node, commandLine: [c.node, c.supervisor, this.configPath].map(windowsQuote).join(' '), cwd: c.cwd,
      pipe: false, record: join(this.dir, 'bootstrap.json'), stop: join(this.dir, 'stop'), config: this.configPath });
    const launcher = join(this.dir, 'launch.vbs');
    writeFileSync(launcher, Buffer.from('\uFEFF' + buildHiddenLauncher(this.ps.executable, command), 'utf16le'));
    this.private([launcher]);
    const wscript = win32.join(win32.dirname(win32.dirname(win32.dirname(this.ps.executable))), 'wscript.exe');
    this.ps.json(TASK_REGISTER, { name, sid, wscript, arguments: windowsQuote(launcher), cwd: this.project });
    await this.start();
  }
}

/** Stop the verified tree before invalidating the token; no QR is returned if restart fails. */
export async function rotateWindowsToken(service: WindowsService, generate: (file: string) => string = rotateToken, env: NodeJS.ProcessEnv = process.env): Promise<{ token: string; restarted: boolean }> {
  const c = service.config();
  if (env.TERMPAD_TOKEN?.trim() || c?.env.TERMPAD_TOKEN?.trim()) {
    throw new Error(tr('Remova TERMPAD_TOKEN antes de rotacionar.', 'Remove TERMPAD_TOKEN before rotating.'));
  }
  service.preparePrivateState();
  if (c) await service.stop(false);
  const file = join(service.home, '.termpad', 'token');
  const token = generate(file);
  service.private([file]);
  if (c) await service.start();
  return { token, restarted: !!c };
}

export async function installWindows(): Promise<void> {
  const service = new WindowsService();
  const addresses = localAddresses();
  const port = loadConfig({ ...process.env }, { addresses }).port;
  const explicit = Boolean(process.env.TERMPAD_HOST?.trim() || process.env.TERMPAD_PUBLIC_URL?.trim());
  const env = collectServiceEnv(process.env, addresses, explicit ? null : detectActiveTailscaleHttpsUrl(port), service.config()?.env);
  service.preparePrivateState();
  const config = loadConfig({ ...process.env, ...env, HOME: service.home }, { addresses });
  const token = config.token ?? loadOrCreateToken(config.tokenFile);
  if (existsSync(config.tokenFile)) service.private([config.tokenFile]);
  await service.install(env);
  console.log(tr('Serviço instalado. O TermPad liga ao entrar nesta conta do Windows.', 'Service installed. TermPad starts when you sign into this Windows account.'));
  console.log(tr('Logs em ~/.termpad. Não liga antes de entrar na conta.', 'Logs are in ~/.termpad. It does not start before sign-in.'));
  await printConnectionInfo({ host: config.host, port: config.port, token, publicUrl: config.publicUrl, pairingFile: pairingFileFor(config.tokenFile) });
}
export async function uninstallWindows(): Promise<void> {
  await new WindowsService().stop(true);
  console.log(tr('Serviço do TermPad parado e removido.', 'TermPad service stopped and removed.'));
}
export async function statusWindows(service: Pick<WindowsService, 'status'> = new WindowsService()): Promise<void> {
  const st = await service.status();
  const state = ({
    'not-installed': tr('não instalado', 'not installed'),
    stopped: tr('parado', 'stopped'),
    starting: tr('iniciando', 'starting'),
    backoff: tr('aguardando nova tentativa', 'waiting to retry'),
    failed: tr('parado após muitas quedas', 'stopped after repeated crashes'),
    stopping: tr('encerrando', 'stopping'),
  } as Record<string, string>)[st.state] ?? tr('estado desconhecido', 'unknown state');
  console.log(st.running ? tr(`Serviço do TermPad rodando (PID ${st.pid}).`, `TermPad service running (PID ${st.pid}).`) : tr(`Serviço do TermPad não está rodando (${state}).`, `TermPad service is not running (${state}).`));
  if (!st.running) process.exitCode = 1;
}
