/**
 * Portas TCP em escuta do usuário no Windows (roteiro 3.0, item 1, fase C). Só leitura, mesmo formato de src/ports.ts.
 *
 * O `netstat` diz porta e PID; o PowerShell confirma quais desses programas são da própria conta. Os dois rodam por caminho fixo e
 * com argumentos separados. O estado não é lido pelo nome, porque o Windows traduz ("LISTENING", "OUVINDO"): quem escuta é
 * quem não tem o outro lado (endereço remoto zerado, porta 0). A pasta do programa o Windows não informa: o `id`
 * leva um resumo do PID, da hora em que o programa abriu e da linha de comando. Programa reiniciado conta como outro, e a liberação dele fecha: sem a pasta, não
 * dá para saber se é o mesmo projeto.
 */
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { win32 } from "node:path";
import { cleanCommand, groupListeners, portId, type PortEntry, type RawListener } from "./ports.ts";
import { windowsPowerShellEnv } from "./windows-service-tools.ts";

const TIMEOUT_MS = 10_000;

/** Roda um programa e devolve a saída; qualquer falha rejeita (nunca "lista vazia"). */
export type RunTool = (file: string, args: string[], input?: string) => Promise<string>;

export const runTool: RunTool = (file, args, input) =>
  new Promise((resolve, reject) => {
    const child = execFile(file, args, { timeout: TIMEOUT_MS, maxBuffer: 4 * 1024 * 1024, windowsHide: true, env: windowsPowerShellEnv() }, (err, out) =>
      err ? reject(new Error("não deu para listar as portas")) : resolve(String(out)));
    child.stdin?.on("error", () => {});
    child.stdin?.end(input ?? "");
  });

/** Linhas em escuta de `netstat -ano`, em qualquer idioma. */
export function parseNetstat(text: string): Array<{ host: string; port: number; pid: number }> {
  const out: Array<{ host: string; port: number; pid: number }> = [];
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*TCP\s+(\[[0-9a-fA-F:.%]+\]|[0-9.]+):(\d{1,5})\s+(?:0\.0\.0\.0|\[::\]):0\s+(?:.*\s)?(\d+)\s*$/.exec(line);
    if (!m) continue;
    const port = Number(m[2]);
    const pid = Number(m[3]);
    if (port < 1 || port > 65535 || pid < 1) continue;
    out.push({ host: m[1] === "0.0.0.0" || m[1] === "[::]" ? "*" : m[1]!.replace(/%\d+\]$/, "]"), port, pid });
  }
  return out;
}

/** Texto fixo; os PIDs chegam pela entrada, só como números. Programa que saiu no meio ou de outra conta fica fora. */
export const OWN_PROCESSES = [
  "$ErrorActionPreference = 'Stop'; [Console]::OutputEncoding = New-Object Text.UTF8Encoding $false;",
  "$me = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value; $list = @();",
  "foreach ($id in ([Console]::In.ReadToEnd() -split ',')) { try {",
  "$p = Get-CimInstance Win32_Process -Filter ('ProcessId=' + [int]$id);",
  "if ($p -and (Invoke-CimMethod -InputObject $p -MethodName GetOwnerSid).Sid -eq $me) { $list += @{ pid = [int]$p.ProcessId; name = [string]$p.Name; line = [string]$p.CommandLine; start = [string]$p.CreationDate.ToFileTimeUtc() } } } catch { } }",
  "ConvertTo-Json -Compress -InputObject @($list)",
].join(" ");

export async function listPortsWindows(run: RunTool = runTool, root = process.env.SystemRoot ?? "C:\\Windows"): Promise<PortEntry[]> {
  const system = win32.join(root, "System32");
  const sockets = parseNetstat(await run(win32.join(system, "netstat.exe"), ["-ano"]));
  if (sockets.length === 0) return [];
  const pids = [...new Set(sockets.map((s) => s.pid))];
  const raw = await run(win32.join(system, "WindowsPowerShell", "v1.0", "powershell.exe"), ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", OWN_PROCESSES], pids.join(","));
  const own: unknown = JSON.parse(raw.trim());
  if (!Array.isArray(own)) throw new Error("não deu para listar as portas");
  const names = new Map<number, string>();
  const lines = new Map<number, string>();
  for (const p of own as Array<{ pid?: unknown; name?: unknown; line?: unknown; start?: unknown }>) {
    if (typeof p?.pid !== "number" || typeof p.name !== "string") continue;
    names.set(p.pid, cleanCommand(p.name.replace(/\.exe$/i, "")));
    if (typeof p.line === "string" && p.line && typeof p.start === "string" && p.start) lines.set(p.pid, `${p.start} ${p.line}`);
  }
  const listeners: RawListener[] = sockets.flatMap((s) => (names.has(s.pid) ? [{ ...s, command: names.get(s.pid)! }] : []));
  return groupListeners(listeners, new Map()).map((e) => {
    if (!e.pids.every((pid) => lines.has(pid))) return e; // sem a linha de comando, aparece na lista mas não dá para liberar
    const key = createHash("sha256").update(JSON.stringify([...e.pids].sort((a, b) => a - b).map((pid) => [pid, lines.get(pid)]))).digest("hex");
    return { ...e, id: portId(e.port, e.command, key), owned: true };
  });
}
