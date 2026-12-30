/**
 * PowerShell das abas no Windows (roteiro 3.0, item 1, fase A).
 *
 * O PATH do serviço é o de quando ele ligou: um programa instalado depois não apareceria nas abas novas.
 * Por isso cada aba completa o PATH com o que está gravado no Windows agora. O texto passado ao PowerShell é
 * fixo: nada da pessoa, da página ou do repositório entra nele.
 */
import { existsSync } from "node:fs";
import { win32 } from "node:path";

type Env = Record<string, string | undefined>;

/** PowerShell 7, se instalado para todos; senão o 5.1, que vem no Windows. Nunca procura na pasta atual nem no PATH. */
export function windowsShell(env: Env = process.env, exists: (p: string) => boolean = existsSync): string {
  const pwsh = win32.join(env.ProgramFiles ?? "C:\\Program Files", "PowerShell", "7", "pwsh.exe");
  if (exists(pwsh)) return pwsh;
  return win32.join(env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
}

export const isPowerShell = (shell: string): boolean => /^(powershell|pwsh)(\.exe)?$/i.test(win32.basename(shell));

/** Acrescenta no fim do PATH as pastas gravadas no Windows que faltam; as que já estão ficam na mesma ordem. */
export const REFRESH_PATH = [
  "try {",
  "$tpHave = @($env:Path -split ';');",
  "foreach ($tpScope in 'Machine','User') {",
  "foreach ($tpDir in ([Environment]::GetEnvironmentVariable('Path', $tpScope) -split ';')) {",
  "if ($tpDir -and ($tpHave -notcontains $tpDir)) { $tpHave += $tpDir } } }",
  "$env:Path = ($tpHave | Where-Object { $_ }) -join ';'",
  "} catch { }",
  "Remove-Variable tpHave, tpScope, tpDir -ErrorAction SilentlyContinue",
].join(" ");

/**
 * Marcadores do PowerShell (OSC 133), no mesmo formato de shell/termpad-blocks.zsh, mais `d` (pasta, em base64) e `r=1` (sabe avisar
 * quando um comando começa). Vai na linha de comando, e não num .ps1, porque o Windows de fábrica não roda scripts, e o TermPad não
 * mexe nessa proteção. O prompt e o PSReadLine da pessoa continuam funcionando: são chamados por dentro.
 */
export const SHELL_MARKS = [
  "if ($global:__tpKey -match '^[0-9a-f]{32}$') { try {",
  "$global:__tp = @{ k = $global:__tpKey; e = [string][char]27 + ']133;'; b = [string][char]7; run = $false; r = 0; read = $null; sw = $null; err = $null; prompt = $function:prompt };",
  "function global:prompt {",
  // Erro novo do PowerShell = 1; sem erro novo, quem falhou foi um programa, e vale o código dele (que fica guardado do anterior).
  "$tpOk = $?; $tpCode = $global:LASTEXITCODE; $tp = $global:__tp; $tpEnd = ';k=' + $tp.k;",
  // O PSReadLine só existe depois que o PowerShell termina de abrir: por isso o encaixe é no primeiro prompt.
  "if (-not $tp.read -and (Test-Path Function:\\PSConsoleHostReadLine)) {",
  "$tp.read = $function:PSConsoleHostReadLine; $tp.r = 1;",
  "function global:PSConsoleHostReadLine {",
  "$tpLine = & $global:__tp.read;",
  "if (([string]$tpLine).Trim()) {",
  "$tpCmd = [string]$tpLine; if ($tpCmd.Length -gt 2000) { $tpCmd = $tpCmd.Substring(0, 2000) };",
  "$tpCmd = [regex]::Replace($tpCmd, '[%;\\x00-\\x1f\\x7f-\\x9f]', { param($m) '%{0:X2}' -f [int][char]$m.Value });",
  "$global:__tp.run = $true; $global:__tp.err = $global:Error[0]; $global:__tp.sw = [Diagnostics.Stopwatch]::StartNew();",
  "$Host.UI.Write($global:__tp.e + 'C;k=' + $global:__tp.k + ';cmd=' + $tpCmd + $global:__tp.b) };",
  "$tpLine } };",
  "$tpOut = '';",
  "if ($tp.run) { $tp.run = $false; $tpExit = 0;",
  "if (-not $tpOk) { $tpExit = 1; if ([object]::ReferenceEquals($tp.err, $global:Error[0]) -and $tpCode -ge 1 -and $tpCode -le 255) { $tpExit = $tpCode } };",
  "$tpOut = $tp.e + 'D;' + $tpExit + $tpEnd + ';ms=' + $tp.sw.ElapsedMilliseconds + $tp.b };",
  "$tpDir = ''; if ($PWD.Provider.Name -eq 'FileSystem') { $tpDir = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($PWD.ProviderPath)) };",
  "$Host.UI.Write($tpOut + $tp.e + 'A' + $tpEnd + ';r=' + $tp.r + ';d=' + $tpDir + $tp.b);",
  // O prompt da pessoa pode mostrar o resultado do último comando: devolve `$?` e o código como estavam.
  "$global:LASTEXITCODE = $tpCode; if (-not $tpOk) { Write-Error 'x' -ErrorAction Ignore };",
  "$tpText = (& $tp.prompt) -join ''; $global:LASTEXITCODE = $tpCode;",
  "if (-not $tpText) { $tpText = 'PS> ' };",
  "$tpText + $tp.e + 'B' + $tpEnd + $tp.b }",
  "} catch { } }; Remove-Variable __tpKey -Scope Global -ErrorAction SilentlyContinue",
].join(" ");

/** Tira a chave dos marcadores do ambiente antes de qualquer programa abrir, inclusive os do perfil da pessoa. */
export const TAKE_KEY = "$global:__tpKey = $env:TERMPAD_BLOCKS_NONCE; Remove-Item Env:TERMPAD_BLOCKS_NONCE -ErrorAction SilentlyContinue";

/**
 * O perfil da pessoa, na ordem do PowerShell. Quem carrega somos nós (`-NoProfile`), porque o PowerShell o carregaria antes de
 * TAKE_KEY. A política de execução continua valendo: se ela barra o perfil, aparece o mesmo erro de sempre.
 */
export const LOAD_PROFILE = [
  "foreach ($tpFile in $PROFILE.AllUsersAllHosts, $PROFILE.AllUsersCurrentHost, $PROFILE.CurrentUserAllHosts, $PROFILE.CurrentUserCurrentHost) {",
  "if ($tpFile -and (Test-Path -LiteralPath $tpFile -PathType Leaf)) { . $tpFile } };",
  "Remove-Variable tpFile -ErrorAction SilentlyContinue",
].join(" ");

/** Argumentos da aba. Outro shell escolhido em TERMPAD_SHELL (cmd, Git Bash) abre sem argumentos nossos. */
export function windowsShellArgs(shell: string): string[] {
  return isPowerShell(shell) ? ["-NoLogo", "-NoProfile", "-NoExit", "-Command", [TAKE_KEY, REFRESH_PATH, LOAD_PROFILE, SHELL_MARKS].join("; ")] : [];
}
