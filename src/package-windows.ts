/** Windows package updates run from a private copy, owned by a scheduled task, outside the service tree.
 * Both versions and the journal survive interruption. The task retries recovery at sign-in/every five minutes.
 */
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve, win32 } from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { WindowsService } from './service-windows.ts';
import { ACL_SCRIPT, encoded, PowerShell, TASK_QUERY, windowsQuote } from './windows-service-tools.ts';
import { Maintenance } from './maintenance.ts';
import { downloadUpdate, RELEASE_URL, UpdateError } from './package-update.ts';
import { detectIdioma, savedIdioma, setIdioma, tr } from './idioma.ts';

type Service = { stop(remove: boolean): Promise<void>; start(): Promise<void> };
const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));
/** AV/indexers can briefly hold the executable or a DLL. Never retry arbitrary errors indefinitely. */
export async function retryRename(from: string, to: string, deps: { rename?: typeof renameSync; sleep?: typeof sleep } = {}): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try { (deps.rename ?? renameSync)(from, to); return; }
    catch (e) {
      if (attempt >= 39 || !['EPERM','EACCES','EBUSY','ENOTEMPTY'].includes((e as NodeJS.ErrnoException).code ?? '')) throw e;
      await (deps.sleep ?? sleep)(250);
    }
  }
}

type Transaction = { project: string; phase: 'switching' | 'committed' | 'rolled-back' };
/** Preserve both trees even on failure; no recursive deletion during the transaction. */
export async function applyWindowsUpdate(project: string, work: string, service: Service | null, log: (line: string) => void, deps: {rename?: typeof retryRename} = {}): Promise<boolean> {
  const move = deps.rename ?? retryRename;
  const next = join(work, 'termpad'), previous = join(work, 'anterior'), journal = join(work, 'transaction.json');
  const save = async (phase: Transaction['phase']) => {
    writeFileSync(journal+'.tmp', JSON.stringify({project,phase}), {mode:0o600, flush:true});
    await retryRename(journal+'.tmp', journal);
  };
  const recover = async () => {
    await service?.stop(false);
    if (existsSync(previous)) {
      if (existsSync(project)) await move(project, next);
      await move(previous, project);
    }
    if (!existsSync(project)) throw new UpdateError(tr('Recuperação pendente: mantenha as pastas da atualização.','Recovery pending: keep the update folders.'));
    await service?.start();
    await save('rolled-back');
    log(service ? tr('A versão anterior voltou e está funcionando.','The previous version is back and running.') : tr('A pasta anterior foi restaurada.','The previous folder was restored.'));
    return false;
  };
  if (existsSync(journal)) {
    const t = JSON.parse(readFileSync(journal,'utf8')) as Transaction;
    if (t.project !== project) throw new UpdateError(tr('Pasta de atualização inválida.','Invalid update folder.'));
    if (t.phase === 'committed') return true;
    if (t.phase === 'rolled-back') return false;
    return recover();
  }
  await save('switching');
  try {
    await service?.stop(false);
    await move(project, previous);
    await move(next, project);
    await service?.start();
    await save('committed');
    log(tr('✅ termpad atualizado.','✅ termpad updated.'));
    return true;
  } catch {
    log(tr('A versão nova não ligou ou a pasta está em uso. Voltando para a anterior…','The new version did not start or the folder is in use. Going back to the previous one…'));
    return recover();
  }
}

/** Há algo que o pacote antigo não trouxe, em qualquer subpasta? Sem a lista dele, compara com a versão nova. Na dúvida, sim. */
export function hasPersonalFiles(previous: string, project: string): boolean {
  let shipped: Set<string> | null = null;
  try {
    const list: unknown = JSON.parse(readFileSync(join(previous,'arquivos.json'),'utf8'));
    if (Array.isArray(list)) shipped = new Set(list.map(f => String(f).toLowerCase()));
  } catch { /* pacote sem lista */ }
  const walk = (dir: string): boolean => readdirSync(join(previous,dir),{withFileTypes:true}).some(e => {
    const path = dir ? `${dir}/${e.name}` : e.name;
    if (e.isDirectory()) return walk(path);
    return shipped ? !shipped.has(path.toLowerCase()) : !existsSync(join(project,path));
  });
  return walk('');
}

/** Depois do fim, apaga a versão que sobrou. Arquivo que a pessoa guardou na pasta fica, ao lado da instalação.
 * Troca sem fim registrado não é tocada: as duas versões servem à recuperação.
 * O instalador de uma linha, que não usa o registro, chama com `done` depois que a versão nova ligou. */
export function discardLeftover(project: string, work: string, log: (line: string) => void, done?: 'committed'): void {
  let phase: string | undefined = done;
  if (!phase) try { phase = (JSON.parse(readFileSync(join(work,'transaction.json'),'utf8')) as Transaction).phase; } catch { return; }
  if (phase !== 'committed' && phase !== 'rolled-back') return;
  const previous = join(work,'anterior');
  try {
    if (phase === 'committed' && existsSync(previous) && hasPersonalFiles(previous, project)) {
      let kept = `${project}-anterior`;
      for (let i = 2; existsSync(kept); i++) kept = `${project}-anterior-${i}`;
      renameSync(previous, kept);
      log(tr(`Havia arquivos seus na pasta. Guardei a pasta antiga em ${kept}`,`Your own files were in the folder. I kept the old folder at ${kept}`));
    }
    rmSync(work,{recursive:true,force:true,maxRetries:20,retryDelay:250});
  } catch { log(tr(`Não deu para apagar ${work}. Pode apagar essa pasta à mão.`,`Could not delete ${work}. You can delete that folder by hand.`)); }
}

/** The scheduler creates a separate process tree, so taskkill /T on the service cannot kill the updater.
 * The SYSTEM binaries are absolute; paths/data never pass through cmd.exe or interpolation into script.
 */
export const UPDATE_TASK = `
$sid=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$a=New-ScheduledTaskAction -Execute $d.conhost -Argument $d.arguments -WorkingDirectory $d.cwd
$p=New-ScheduledTaskPrincipal -UserId $sid -LogonType Interactive -RunLevel Limited
$t=New-ScheduledTaskTrigger -AtLogOn -User $sid
$r=New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(5) -RepetitionInterval (New-TimeSpan -Minutes 5)
$s=New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 25) -MultipleInstances IgnoreNew
Register-ScheduledTask -TaskName $d.name -Action $a -Trigger @($t,$r) -Principal $p -Settings $s | Out-Null
Start-ScheduledTask -TaskName $d.name
$true | ConvertTo-Json
`;
/** Outer system PowerShell waits for the copied Node to exit before deleting it. Interrupted jobs retain recovery. */
export const UPDATE_WRAPPER = `
$ErrorActionPreference='Stop'
try {
 & $job.node (Join-Path $job.worker 'src\\package-windows.ts') '--worker' $job.worker *>> $job.log
} finally {
 if (Test-Path -LiteralPath (Join-Path $job.worker 'done')) {
  Unregister-ScheduledTask -TaskName $job.name -Confirm:$false
  for ($i=0; $i -lt 40; $i++) {
   try { Remove-Item -LiteralPath $job.worker -Recurse -Force; Remove-Item -LiteralPath $job.lock -Force; break }
   catch { Start-Sleep -Milliseconds 250 }
  }
 }
}
`;
interface Job { project: string; worker: string; node: string; name: string; log: string; lock: string; work?: string; state?: string; owner?: string; base: string; lang?: string }
/** Copies every dependency (no link back into the installed tree). Caller must exit to release its own node.exe. */
export function launchWindowsUpdate(project: string, opts: { work?: string; state?: string; owner?: string } = {}, deps: {home?: string; ps?: PowerShell} = {}): void {
  project = resolve(project);
  const ps = deps.ps ?? new PowerShell();
  const state = join(deps.home ?? homedir(), '.termpad');
  mkdirSync(state,{recursive:true});
  ps.json(ACL_SCRIPT+'$true | ConvertTo-Json', {paths:[state]});
  const lock = join(dirname(project), '.'+win32.basename(project)+'.update-lock');
  // Exclusive file also prevents a CLI update racing with Atualizar tudo.
  try { writeFileSync(lock,'pending',{flag:'wx',mode:0o600}); }
  catch { throw new UpdateError(tr('Já há uma atualização ou recuperação pendente. Veja ~/.termpad/update.log.','An update or recovery is already pending. See ~/.termpad/update.log.')); }
  let worker: string | undefined;
  let taskName: string | undefined;
  try {
    worker = mkdtempSync(join(state,'package-worker-'));
    ps.json(ACL_SCRIPT+'$true | ConvertTo-Json', {paths:[worker]});
    cpSync(join(project,'src'),join(worker,'src'),{recursive:true});
    cpSync(join(project,'node_modules'),join(worker,'node_modules'),{recursive:true});
    cpSync(join(project,'runtime','node.exe'),join(worker,'node.exe'));
    writeFileSync(join(worker,'package.json'),'{"type":"module"}');
    const job: Job = {project,worker,node:join(worker,'node.exe'),lock,name:'TermPad-Update-'+randomUUID(),log:join(state,'update.log'),...opts,base:process.env.TERMPAD_PACOTE_URL || RELEASE_URL,lang:process.env.TERMPAD_LANG};
    taskName = job.name;
    writeFileSync(join(worker,'job.json'),JSON.stringify(job),{mode:0o600});
    const payload = Buffer.from(JSON.stringify(job)).toString('base64');
    const script = `$job=([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${payload}')) | ConvertFrom-Json);\n`+UPDATE_WRAPPER;
    const conhost = win32.join(win32.dirname(win32.dirname(win32.dirname(ps.executable))),'conhost.exe');
    const args = '--headless '+[ps.executable,'-NoLogo','-NoProfile','-NonInteractive','-EncodedCommand',encoded(script)].map(windowsQuote).join(' ');
    ps.json(UPDATE_TASK,{worker,cwd:state,name:job.name,conhost,arguments:args});
  } catch (e) {
    // If registration/start partially succeeded, retain the worker for its scheduled recovery.
    // Removing an unstarted worker would leave a registered task pointing into nothing.
    let registered = false;
    try { registered = !!taskName && ps.json(TASK_QUERY,{name:taskName}) !== null; }
    catch { registered = true; } // uncertain registration: keep recovery material
    if (!registered) {
      if(worker) rmSync(worker,{recursive:true,force:true});
      rmSync(lock,{force:true});
    }
    throw e;
  }
}

if (process.argv[2] === '--worker' && process.argv[1] === fileURLToPath(import.meta.url)) {
  const worker = dirname(dirname(fileURLToPath(import.meta.url)));
  const job = JSON.parse(readFileSync(join(worker,'job.json'),'utf8')) as Job;
  let work = job.work;
  let terminal = false;
  const maintenance = job.state ? new Maintenance(job.state) : null;
  setIdioma(detectIdioma({TERMPAD_LANG:job.lang},savedIdioma()));
  try {
    if(maintenance) { maintenance.owner=job.owner; maintenance.claim(); }
    if (!work) {
      work = (await downloadUpdate(job.project,job.base,console.log)) ?? undefined;
      job.work=work;
      writeFileSync(join(worker,'job.json.tmp'),JSON.stringify(job),{mode:0o600,flush:true});
      await retryRename(join(worker,'job.json.tmp'),join(worker,'job.json'));
    }
    const service = new WindowsService({project:job.project});
    const config=service.config();
    if (config && resolve(config.cwd).toLowerCase() !== resolve(job.project).toLowerCase()) throw new UpdateError(tr('O serviço pertence a outra pasta. Nada foi alterado.','The service belongs to another folder. Nothing was changed.'));
    if (job.state && !config) throw new UpdateError(tr('Este servidor foi aberto à mão. Atualize pelo computador.','This server was started by hand. Update it on the computer.'));
    const ok = !work || await applyWindowsUpdate(job.project,work,config ? service : null,console.log);
    terminal=true;
    if (work) discardLeftover(job.project,work,console.log);
    maintenance?.finish(ok ? 'Servidor atualizado. O app do iPad é reinstalado pelo Mac.' : 'A versão nova não ligou, então o TermPad ficou na versão anterior. Pode continuar usando e tentar de novo mais tarde.',!ok);
    if(!ok) process.exitCode=1;
  } catch {
    console.log(tr('Não foi possível concluir a atualização. Se a troca começou, o termpad tenta recuperar em até cinco minutos ou quando você entrar na conta.','Could not finish the update. If the switch had started, termpad tries to recover within five minutes or when you sign in.'));
    terminal = !work || !existsSync(join(work,'transaction.json'));
    if(terminal) maintenance?.finish('A atualização falhou. Nada foi alterado.',true);
    process.exitCode=1;
  } finally {
    if(terminal) writeFileSync(join(worker,'done'),'done');
  }
}
