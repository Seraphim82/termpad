/** Windows service primitives. No localized command output is interpreted. */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { win32 } from 'node:path';
import { tr } from './idioma.ts';

export type Identity = { pid: number; executable: string; started: string };
type Result = { status: number | null; stdout: string | null; stderr: string | null; error?: Error };
type Execute = (file: string, args: string[], options: { encoding: 'utf8'; input: string; windowsHide: boolean; shell: false; timeout: number; maxBuffer: number; env: NodeJS.ProcessEnv }) => Result;
/** Erro não tratado sai só como código e linha do script (`TPERR:`), nunca com o texto, que pode ter caminhos. */
export const PS_PREFIX = `$ErrorActionPreference='Stop'; trap { [Console]::Error.WriteLine('TPERR:'+$_.FullyQualifiedErrorId+':'+$_.InvocationInfo.ScriptLineNumber); exit 1 } [Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); $reader=[IO.StreamReader]::new([Console]::OpenStandardInput(),[Text.UTF8Encoding]::new($false)); $d=($reader.ReadToEnd() | ConvertFrom-Json);\n`;
export function encoded(script: string): string { return Buffer.from(script, 'utf16le').toString('base64'); }
/**
 * Prazo de cada passo. Medido numa máquina de 2 núcleos: 1,6 s calma e 4,2 s com quatro ao mesmo tempo; 6 s ficavam perto demais.
 */
export const POWERSHELL_TIMEOUT_MS = 20_000;
/** Motivo curto de uma falha: só o código do erro, com caracteres simples. */
export function powerShellReason(r: Result, timeout: number): string {
  if ((r.error as NodeJS.ErrnoException | undefined)?.code === 'ETIMEDOUT') return tr(`passou de ${timeout / 1000} s`, `took over ${timeout / 1000} s`);
  const id = /TPERR:([A-Za-z0-9 ,._-]{1,120}):(\d{1,5})/.exec(r.stderr ?? '');
  return id ? `${id[1]}, ${tr('linha', 'line')} ${id[2]}` : tr(`saída ${r.status}`, `exit ${r.status}`);
}
/**
 * Aberto a partir do PowerShell 7, o termpad herda os módulos dele em `PSModulePath`, e o PowerShell 5.1 do Windows tenta
 * carregá-los e falha (`Get-Acl`: CouldNotAutoloadMatchingModule). Sem a variável, cada PowerShell monta a sua lista.
 */
export function windowsPowerShellEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(env).filter(([k]) => k.toLowerCase() !== 'psmodulepath'));
}
export class PowerShell {
  executable: string;
  execute: Execute;
  constructor(systemRoot: string = process.env.SystemRoot ?? 'C:\\Windows', execute: Execute = spawnSync) {
    this.executable = win32.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    this.execute = execute;
  }
  json<T = unknown>(script: string, data: unknown, timeout = POWERSHELL_TIMEOUT_MS): T {
    const limit = script.includes('WaitForExit(') ? Math.max(timeout, 35000) : timeout;
    const r = this.execute(this.executable, ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', encoded(PS_PREFIX + script)], {
      encoding: 'utf8', input: JSON.stringify(data), windowsHide: true, shell: false, timeout: limit, maxBuffer: 4 * 1024 * 1024, env: windowsPowerShellEnv(),
    });
    // Do not expose stderr: it may include PowerShell input (including private paths/data).
    if (r.status !== 0) throw new Error(tr(`O Windows não concluiu a operação do serviço (${powerShellReason(r, limit)}).`, `Windows could not complete the service operation (${powerShellReason(r, limit)}).`));
    try { return JSON.parse((r.stdout ?? '').replace(/^\uFEFF/, '').trim()) as T; }
    catch { throw new Error(tr('O Windows devolveu uma resposta inválida.', 'Windows returned an invalid response.')); }
  }
}
export function windowsQuote(value: string): string {
  if (/[\0\r\n]/.test(value)) throw new Error('Invalid Windows argument');
  return '"' + value.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1') + '"';
}
export function taskNameForSid(sid: string): string {
  return 'TermPad-' + createHash('sha256').update(sid).digest('hex').slice(0, 24);
}
export function matchesIdentity(expected: Identity, actual: Identity | null): boolean {
  return !!actual && Number.isSafeInteger(expected.pid) && expected.pid > 0 && expected.pid === actual.pid &&
    !!expected.started && expected.started === actual.started && !!expected.executable &&
    expected.executable.toLowerCase() === actual.executable?.toLowerCase();
}
export const IDENTITY_FUNCTION = `
function Identity($pidValue) {
  $p=Get-CimInstance Win32_Process -Filter ("ProcessId="+[int]$pidValue)
  if ($null -eq $p) { return $null }
  if (!$p.ExecutablePath -or !$p.CreationDate) { throw 'Process identity unavailable' }
  return @{pid=[int]$p.ProcessId; executable=$p.ExecutablePath; started=$p.CreationDate.ToUniversalTime().ToString('o')}
}
`;
export const QUERY_PROCESS = IDENTITY_FUNCTION + `ConvertTo-Json -Compress -InputObject (Identity $d.pid)`;
/**
 * A new DACL, protected against inheritance, grants only the current account. No translated names.
 * `SetAccessControl` grava só as permissões; o `Set-Acl` do PowerShell 5.1 exige privilégio de administrador quando a
 * pasta já estava fechada, e a atualização falhava. Quem abre a pasta: a proteção do Codex no Windows dá às contas
 * dela permissão em tudo dentro da pasta onde ele roda, inclusive `~/.termpad`, onde fica a chave (2026-12-30).
 */
export const ACL_SCRIPT = `
$sid=[Security.Principal.WindowsIdentity]::GetCurrent().User
$allowed=@($sid.Value,'S-1-5-18','S-1-5-32-544')
$closed=0
foreach ($path in $d.paths) {
 if (!(Test-Path -LiteralPath $path)) { New-Item -ItemType Directory -Path $path -Force | Out-Null }
 $item=Get-Item -LiteralPath $path -Force
 if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Reparse point' }
 $acl=Get-Acl -LiteralPath $path
 $unsafe=@($acl.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier]) | Where-Object { $_.AccessControlType -eq 'Allow' -and $_.IdentityReference.Value -notin $allowed })
 if ($unsafe.Count -gt 0) {
  if ($item.PSIsContainer) {
   $acl=[Security.AccessControl.DirectorySecurity]::new()
   $rule=[Security.AccessControl.FileSystemAccessRule]::new($sid,'FullControl','ContainerInherit,ObjectInherit','None','Allow')
  } else {
   $acl=[Security.AccessControl.FileSecurity]::new()
   $rule=[Security.AccessControl.FileSystemAccessRule]::new($sid,'FullControl','Allow')
  }
  $acl.SetAccessRuleProtection($true,$false); $acl.AddAccessRule($rule); $item.SetAccessControl($acl); $closed++
 }
}
`;
const TASK_CHECK = `
$sid=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$sha=[Security.Cryptography.SHA256]::Create()
$name='TermPad-'+([BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($sid))).Replace('-','').ToLower().Substring(0,24))
$d.config.taskName=$name; $d.config.sid=$sid
$old=Get-ScheduledTask | Where-Object { $_.TaskPath -eq '\\' -and $_.TaskName -eq $name }
if ($old) {
 $uid=$old.Principal.UserId
 if ($uid -notmatch '^S-1-') { $uid=([Security.Principal.NTAccount]::new($uid)).Translate([Security.Principal.SecurityIdentifier]).Value }
 $current=$old.Actions[0].Execute -ieq $d.conhost -and $old.Actions[0].Arguments -ceq $d.arguments -and $old.Actions[0].WorkingDirectory -ceq $d.config.cwd
 $legacy=$old.Actions[0].Execute -ieq ($env:SystemRoot+'\\System32\\wscript.exe') -and $old.Actions[0].Arguments -ceq $d.legacyArgs
 $previous=$d.previousArguments -and $old.Actions[0].Execute -ieq $d.conhost -and $old.Actions[0].Arguments -ceq $d.previousArguments -and $old.Actions[0].WorkingDirectory -ceq $d.previousCwd
 if ($old.Actions.Count -ne 1 -or $uid -ne $sid -or (!$current -and !$legacy -and !$previous)) { throw 'Task collision' }
}
`;
export const TASK_VALIDATE = TASK_CHECK + `
@{xml=$(if ($old) { Export-ScheduledTask -TaskName $name } else { $null });name=$name} | ConvertTo-Json -Compress
`;
export const TASK_RESTORE = `
if ($d.xml) { Register-ScheduledTask -TaskName $d.name -Xml $d.xml -Force | Out-Null; Start-ScheduledTask -TaskName $d.name }
$true | ConvertTo-Json
`;
export const TASK_REGISTER = TASK_CHECK + `
[IO.File]::WriteAllText($d.configPath,($d.config | ConvertTo-Json -Depth 8),[Text.UTF8Encoding]::new($false))
$a=New-ScheduledTaskAction -Execute $d.conhost -Argument $d.arguments -WorkingDirectory $d.config.cwd
$t=New-ScheduledTaskTrigger -AtLogOn -User $sid
$repeat=New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(5) -RepetitionInterval (New-TimeSpan -Minutes 5)
$p=New-ScheduledTaskPrincipal -UserId $sid -LogonType Interactive -RunLevel Limited
$s=New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew
Register-ScheduledTask -TaskName $name -Action $a -Trigger @($t,$repeat) -Principal $p -Settings $s -Force | Out-Null
Start-ScheduledTask -TaskName $name
$true | ConvertTo-Json
`;
/** Absence is distinct from access/provider failures. Never SilentlyContinue for queries. */
export const TASK_QUERY = `
$t=@(Get-ScheduledTask | Where-Object { $_.TaskPath -eq '\\' -and $_.TaskName -eq $d.name })
if ($t.Count -eq 0) { 'null' } else {
  $uid=$t[0].Principal.UserId
  if ($uid -notmatch '^S-1-') { $uid=([Security.Principal.NTAccount]::new($uid)).Translate([Security.Principal.SecurityIdentifier]).Value }
  @{state=[string]$t[0].State; execute=$t[0].Actions[0].Execute; arguments=$t[0].Actions[0].Arguments; user=$uid} | ConvertTo-Json -Compress
}
`;
export const TASK_START = `Start-ScheduledTask -TaskName $d.name; $true | ConvertTo-Json`;
/** Keep a handle open between validation and taskkill: PID cannot be recycled in that interval. */
export const STOP_TREE = IDENTITY_FUNCTION + `
$held=$null
try {
  $held=[Diagnostics.Process]::GetProcessById([int]$d.pid)
  $handle=$held.Handle
  $p=Identity $d.pid
  if ($null -ne $p -and $p.executable -ieq $d.executable -and $p.started -ceq $d.started) {
    & ($env:SystemRoot+'\\System32\\taskkill.exe') /PID ([string]$d.pid) /T /F | Out-Null
    if ($LASTEXITCODE -ne 0 -and !$held.HasExited) { throw 'taskkill failed' }
    if (!$held.WaitForExit(15000)) { throw 'Process did not stop' }
  }
} catch [ArgumentException] { } finally { if ($null -ne $held) { $held.Dispose() } }
$true | ConvertTo-Json
`;
