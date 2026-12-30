/**
 * `termpad` em qualquer janela do Windows: põe ou tira a pasta da instalação no PATH da conta (nunca no da máquina).
 * O registro é lido sem expandir `%VARIÁVEIS%` e gravado com o mesmo tipo, para não estragar as outras entradas. Criar e apagar
 * uma variável vazia avisa os programas abertos; as abas do termpad já leem o PATH novo sozinhas.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { PowerShell } from "./windows-service-tools.ts";

export const USER_PATH = `
$key=[Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment',$true)
try {
 $names=$key.GetValueNames()
 $old=''; $kind=[Microsoft.Win32.RegistryValueKind]::ExpandString
 if ($names -contains 'Path') { $old=[string]$key.GetValue('Path','',[Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames); $kind=$key.GetValueKind('Path') }
 $same={ param($p) [Environment]::ExpandEnvironmentVariables($p).Trim().TrimEnd('\\') -ieq $d.dir.TrimEnd('\\') }
 $has=@($old -split ';' | Where-Object { $_ -and (& $same $_) }).Count -gt 0
 $new=$old
 if ($d.add -and !$has) { $new=$(if ($old -and !$old.EndsWith(';')) { $old+';' } else { $old })+$d.dir }
 if (!$d.add) {
  $list=[Collections.Generic.List[string]]($old -split ';'); $at=$list.LastIndexOf($d.dir)
  if ($at -ge 0) { $list.RemoveAt($at); $new=$list -join ';' }
 }
 if ($new -cne $old) {
  $key.SetValue('Path',$new,$kind)
  [Environment]::SetEnvironmentVariable('TERMPAD_AVISO','1','User'); [Environment]::SetEnvironmentVariable('TERMPAD_AVISO',$null,'User')
 }
 ($new -cne $old) | ConvertTo-Json
} finally { $key.Dispose() }
`;

/** Devolve se mudou alguma coisa. */
export function setUserPath(dir: string, add: boolean, ps: Pick<PowerShell, "json"> = new PowerShell()): boolean {
  if (dir.includes(";")) throw new Error("Pasta com ; não cabe no PATH.");
  return ps.json<boolean>(USER_PATH, { dir, add });
}

const markerFor = (home: string) => join(home, ".termpad", "windows-path.json");

/** Põe no PATH e anota que fomos nós: se a entrada já era da pessoa, a desinstalação não a tira. */
export function addToPath(dir: string, home = homedir(), ps?: Pick<PowerShell, "json">): void {
  if (!setUserPath(dir, true, ps)) return;
  mkdirSync(dirname(markerFor(home)), { recursive: true });
  writeFileSync(markerFor(home), JSON.stringify({ dir }));
}

/** A pasta que nós pusemos no PATH; null se nenhuma. Ler antes de apagar ~/.termpad. */
export function pathWeAdded(home = homedir()): string | null {
  try {
    const { dir } = JSON.parse(readFileSync(markerFor(home), "utf8")) as { dir?: unknown };
    return typeof dir === "string" && dir ? dir : null;
  } catch {
    return null;
  }
}

/** Tira só a entrada que nós pusemos. */
export function removeFromPath(dir: string, home = homedir(), ps?: Pick<PowerShell, "json">): boolean {
  const changed = setUserPath(dir, false, ps);
  rmSync(markerFor(home), { force: true });
  return changed;
}
