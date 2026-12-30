/** Windows service primitives. No localized command output is interpreted. */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { win32 } from 'node:path';
import { tr } from './idioma.ts';

export type Identity = { pid: number; executable: string; started: string };
type Result = { status: number | null; stdout: string | null; stderr: string | null };
type Execute = (file: string, args: string[], options: { encoding: 'utf8'; input: string; windowsHide: boolean; shell: false; timeout: number; maxBuffer: number }) => Result;
export const PS_PREFIX = `$ErrorActionPreference='Stop'; [Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); $reader=[IO.StreamReader]::new([Console]::OpenStandardInput(),[Text.UTF8Encoding]::new($false)); $d=($reader.ReadToEnd() | ConvertFrom-Json);\n`;
export function encoded(script: string): string { return Buffer.from(script, 'utf16le').toString('base64'); }
export class PowerShell {
  executable: string;
  execute: Execute;
  constructor(systemRoot: string = process.env.SystemRoot ?? 'C:\\Windows', execute: Execute = spawnSync) {
    this.executable = win32.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    this.execute = execute;
  }
  json<T = unknown>(script: string, data: unknown): T {
    const r = this.execute(this.executable, ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', encoded(PS_PREFIX + script)], {
      encoding: 'utf8', input: JSON.stringify(data), windowsHide: true, shell: false, timeout: 6000, maxBuffer: 4 * 1024 * 1024,
    });
    // Do not expose stderr: it may include PowerShell input (including private paths/data).
    if (r.status !== 0) throw new Error(tr('O Windows não concluiu a operação do serviço.', 'Windows could not complete the service operation.'));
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
/** Injectable reference algorithm, also enforced atomically with a held process handle in STOP_TREE. */
export function stopOwnedTree(id: Identity, query: (pid: number) => Identity | null, kill: (pid: number) => void): void {
  if (!matchesIdentity(id, query(id.pid))) return;
  kill(id.pid);
  if (matchesIdentity(id, query(id.pid))) throw new Error(tr('Não foi possível parar o serviço.', 'Could not stop the service.'));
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
export const QUERY_LISTENER = `
$found=@(Get-NetTCPConnection | Where-Object { $_.State -eq 'Listen' -and $_.OwningProcess -eq $d.pid -and $_.LocalPort -eq $d.port })
($found.Count -gt 0) | ConvertTo-Json -Compress
`;
export const CURRENT_SID = `[Security.Principal.WindowsIdentity]::GetCurrent().User.Value | ConvertTo-Json -Compress`;
/** A new DACL, protected against inheritance, grants only the current account. No translated names. */
export const ACL_SCRIPT = `
$sid=[Security.Principal.WindowsIdentity]::GetCurrent().User
$allowed=@($sid.Value,'S-1-5-18','S-1-5-32-544')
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
  $acl.SetAccessRuleProtection($true,$false); $acl.AddAccessRule($rule); Set-Acl -LiteralPath $path -AclObject $acl
 }
}
`;
export const TASK_REGISTER = `
$sid=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$sha=[Security.Cryptography.SHA256]::Create()
$name='TermPad-'+([BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($sid))).Replace('-','').ToLower().Substring(0,24))
$d.config.taskName=$name; $d.config.sid=$sid
$old=Get-ScheduledTask | Where-Object { $_.TaskPath -eq '\\' -and $_.TaskName -eq $name }
if ($old) {
 $uid=$old.Principal.UserId
 if ($uid -notmatch '^S-1-') { $uid=([Security.Principal.NTAccount]::new($uid)).Translate([Security.Principal.SecurityIdentifier]).Value }
 $current=$old.Actions[0].Execute -ieq $d.conhost -and $old.Actions[0].Arguments -ceq $d.arguments
 $legacy=$old.Actions[0].Execute -ieq ($env:SystemRoot+'\\System32\\wscript.exe') -and $old.Actions[0].Arguments -ceq $d.legacyArgs
 if ($uid -ne $sid -or (!$current -and !$legacy)) { throw 'Task collision' }
}
[IO.File]::WriteAllText($d.configPath,($d.config | ConvertTo-Json -Depth 8),[Text.UTF8Encoding]::new($false))
$a=New-ScheduledTaskAction -Execute $d.conhost -Argument $d.arguments -WorkingDirectory $d.config.cwd
$t=New-ScheduledTaskTrigger -AtLogOn -User $sid
$p=New-ScheduledTaskPrincipal -UserId $sid -LogonType Interactive -RunLevel Limited
$s=New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew
Register-ScheduledTask -TaskName $name -Action $a -Trigger $t -Principal $p -Settings $s -Force | Out-Null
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
export const TASK_DISABLE = `Disable-ScheduledTask -TaskName $d.name | Out-Null; $true | ConvertTo-Json`;
export const TASK_DELETE = `Unregister-ScheduledTask -TaskName $d.name -Confirm:$false; $true | ConvertTo-Json`;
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
