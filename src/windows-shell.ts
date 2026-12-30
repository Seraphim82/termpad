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

/** Argumentos da aba. Outro shell escolhido em TERMPAD_SHELL (cmd, Git Bash) abre sem argumentos nossos. */
export function windowsShellArgs(shell: string): string[] {
  return isPowerShell(shell) ? ["-NoLogo", "-NoExit", "-Command", REFRESH_PATH] : [];
}
