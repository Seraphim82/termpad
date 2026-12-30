/** Per-user scheduled task. All Windows operations are injectable for tests on other hosts. */
import { existsSync, rmSync, writeFileSync } from 'node:fs';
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
import { randomBytes, createHash } from 'node:crypto';
import { controlRequest } from './windows-control.ts';
import { readJson, type Runtime, type WindowsServiceConfig } from './windows-supervisor.ts';
import {
  ACL_SCRIPT, PowerShell, STOP_TREE, QUERY_PROCESS,
  IDENTITY_FUNCTION, TASK_QUERY, TASK_REGISTER, TASK_VALIDATE, TASK_RESTORE, TASK_START, windowsQuote, type Identity,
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
  private(paths: string[]): void { this.ps.json(ACL_SCRIPT+'$true | ConvertTo-Json', { paths }); }
  preparePrivateState(): void {
    const paths = [join(this.home,'.termpad'), this.dir];
    for (const file of [this.configPath,join(this.home,'.termpad','token')]) if (existsSync(file)) paths.push(file);
    this.ps.json(ACL_SCRIPT + '$true | ConvertTo-Json', {paths});
  }
  async task(): Promise<{name: string; info: TaskInfo | null}> {
    const c=this.config();
    if (!c) return {name:'',info:null};
    return {name:c.taskName, info:this.ps.json(TASK_QUERY,{name:c.taskName})};
  }
  runtime(): Runtime | null {
    const file=join(this.dir,'runtime.json'); return existsSync(file) ? readJson(file) : null;
  }
  async status(): Promise<{installed:boolean; running:boolean; state:string; pid?:number; supervisorPid?:number}> {
    const c=this.config();
    if (!c) return {installed:false,running:false,state:'not-installed'};
    try { return await controlRequest(c.pipe,c.secret,'status'); }
    catch { return {installed:true,running:false,state:'unavailable'}; }
  }
  async stop(remove:boolean): Promise<void> {
    const c=this.config(); if (!c) return;
    if (existsSync(this.dir)) writeFileSync(join(this.dir,'stop'),'stop');
    let stopped=false; let absent=false;
    try {
      const reply=await controlRequest<{pid:number}>(c.pipe,c.secret,'stop');
      for (let i=0;i<15;i++) {
        await this.sleep(100);
        try { process.kill(reply.pid,0); } catch (e) { if ((e as NodeJS.ErrnoException).code==='ESRCH') { stopped=true; break; } }
      }
    } catch (error) { absent=['ENOENT','ECONNREFUSED'].includes((error as NodeJS.ErrnoException).code ?? ''); }
    const r=this.runtime();
    const ids=r ? [r.supervisor,...(r.server?[r.server]:[])] : [];
    let script='';
    if (!stopped) {
      if (!r && !absent) throw new Error(tr('Parada: identidade indisponível; arquivos mantidos.', 'Stop: identity unavailable; files kept.'));
      for (const id of ids) {
        if (id.executable.toLowerCase()!==c.node.toLowerCase()) throw new Error('Stop: executable mismatch');
        script += `& { $d=($payload.ids[${ids.indexOf(id)}]); ${STOP_TREE} } | Out-Null\n`;
      }
    }
    const verify=IDENTITY_FUNCTION + `foreach ($id in $payload.ids) { $p=Identity $id.pid; if ($p -and $p.executable -ieq $id.executable -and $p.started -ceq $id.started) { throw 'Still running' } }`;
    this.ps.json('$payload=$d;\n'+script+'\n'+verify+ (remove ? `
$t=Get-ScheduledTask | Where-Object { $_.TaskPath -eq '\\' -and $_.TaskName -eq $payload.name }
if ($t) { Stop-ScheduledTask -TaskName $payload.name; Unregister-ScheduledTask -TaskName $payload.name -Confirm:$false }
` : '')+'\n$true | ConvertTo-Json',{name:c.taskName,ids});
    if (remove) for (const f of ['config.json','runtime.json','launch.vbs','bootstrap.json','server.json','stop']) rmSync(join(this.dir,f),{force:true});
  }
  async waitStarted(): Promise<void> {
    const deadline=Date.now()+12000;
    while (Date.now()<deadline) {
      const s=await this.status(); if(s.running) return;
      if(s.state==='failed') break;
      await this.sleep(100);
    }
    throw new Error(tr('Início: servidor indisponível. Veja ~/.termpad/server.err.log e supervisor.log.', 'Start: server unavailable. See ~/.termpad/server.err.log and supervisor.log.'));
  }
  async start(): Promise<void> {
    const c=this.config(); if(!c) throw new Error('Start: not installed');
    rmSync(join(this.dir,'stop'),{force:true});
    this.ps.json(TASK_START,{name:c.taskName}); await this.waitStarted();
  }
  async restart():Promise<void> { await this.stop(false); await this.start(); }
  async install(serviceEnv:Record<string,string>):Promise<void> {
    const previous=this.config();
    const c:WindowsServiceConfig={version:1,taskName:'',sid:'',secret:randomBytes(32).toString('hex'),
      pipe:'\\\\.\\pipe\\TermPad-'+createHash('sha256').update(this.home.toLowerCase()).digest('hex').slice(0,24),
      node:this.node,supervisor:join(this.project,'src','windows-supervisor.ts'),entry:join(this.project,'src','main.ts'),
      cwd:this.project,dir:this.dir,logDir:join(this.home,'.termpad'),path:process.env.PATH??'',env:serviceEnv};
    const paths=[c.logDir,c.dir];
    for(const file of [this.configPath,join(c.logDir,'token')]) if(existsSync(file)) paths.push(file);
    const conhost=win32.join(win32.dirname(win32.dirname(win32.dirname(this.ps.executable))),'conhost.exe');
    const args='--headless '+[c.node,c.supervisor,this.configPath].map(windowsQuote).join(' ');
    const data={paths,config:c,configPath:this.configPath,conhost,arguments:args,previousCwd:previous?.cwd,
      previousArguments:previous ? '--headless '+[previous.node,previous.supervisor,this.configPath].map(windowsQuote).join(' ') : null,
      legacyArgs:windowsQuote(join(this.dir,'launch.vbs'))};
    // Check collision while the old service is still available. Keep the exact task XML for rollback.
    const backup=this.ps.json<{xml:string|null;name:string}>(TASK_VALIDATE,{...data});
    if(previous) await this.stop(false);
    try { this.ps.json(ACL_SCRIPT+TASK_REGISTER,data); }
    catch (error) {
      // Mensagem fixa do PowerShell.json: nunca leva o texto do Windows.
      const why=error instanceof Error ? `\n   ${error.message}` : '';
      if(previous) {
        writeFileSync(this.configPath,JSON.stringify(previous),{mode:0o600});
        rmSync(join(this.dir,'stop'),{force:true});
        try { this.ps.json(TASK_RESTORE,backup); }
        catch { throw new Error(tr('Instalação falhou; configuração anterior restaurada, mas não consegui religar. Veja os logs.', 'Install failed; previous configuration restored, but restart failed. Check logs.')); }
      }
      throw new Error(tr('Instalação: falha ao registrar tarefa; configuração anterior preservada.', 'Install: registration failed; previous configuration preserved.')+why);
    }
    for (const file of ['launch.vbs','bootstrap.json','server.json','stop']) rmSync(join(this.dir,file),{force:true});
    await this.waitStarted();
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
  const config = loadConfig({ ...process.env, ...env, USERPROFILE: service.home }, { addresses });
  await service.install(env);
  const token = config.token ?? loadOrCreateToken(config.tokenFile);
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
  if (st.state === 'unavailable') { console.log(tr('Estado: supervisor não respondeu; execução não confirmada.', 'Status: supervisor did not respond; execution not confirmed.')); process.exitCode=1; return; }
  console.log(st.running ? tr(`Serviço do TermPad rodando (PID ${st.pid}).`, `TermPad service running (PID ${st.pid}).`) : tr(`Serviço do TermPad não está rodando (${state}).`, `TermPad service is not running (${state}).`));
  if (!st.running) process.exitCode = 1;
}
