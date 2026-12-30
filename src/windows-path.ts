/**
 * `termpad` em qualquer janela do Windows: põe ou tira a pasta da instalação no PATH da conta (nunca no da máquina).
 * O registro é lido sem expandir `%VARIÁVEIS%` e gravado com o mesmo tipo, para não estragar as outras entradas. Criar e apagar
 * uma variável vazia avisa os programas abertos; as abas do termpad já leem o PATH novo sozinhas.
 */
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
 if (!$d.add -and $has) { $new=@($old -split ';' | Where-Object { !$_ -or !(& $same $_) }) -join ';' }
 if ($new -cne $old) {
  $key.SetValue('Path',$new,$kind)
  [Environment]::SetEnvironmentVariable('TERMPAD_AVISO','1','User'); [Environment]::SetEnvironmentVariable('TERMPAD_AVISO',$null,'User')
 }
 ($new -cne $old) | ConvertTo-Json
} finally { $key.Dispose() }
`;

/** Devolve se mudou alguma coisa. */
export function setUserPath(dir: string, add: boolean, ps: Pick<PowerShell, "json"> = new PowerShell()): boolean {
  if (dir.includes(";")) return false; // não cabe no PATH
  return ps.json<boolean>(USER_PATH, { dir, add });
}
