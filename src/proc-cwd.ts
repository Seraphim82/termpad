/**
 * Pasta atual de um processo (o shell da aba), para abrir `arquivo:linha` relativo.
 * macOS: `lsof -a -p PID -d cwd -Fn` com argumentos separados (sem `sh -c`). Linux: `/proc/PID/cwd`.
 * Qualquer falha devolve null (o chamador cai na raiz permitida).
 */
import { execFile } from "node:child_process";
import { readlinkSync } from "node:fs";

/** Lê a linha `n<caminho>` da saída de `lsof -Fn`. */
export function parseLsofCwd(output: string): string | null {
  for (const line of output.split("\n")) {
    if (line.startsWith("n/")) return line.slice(1);
  }
  return null;
}

export function processCwd(
  pid: number | undefined,
  platform: NodeJS.Platform = process.platform,
  run: typeof execFile = execFile,
): Promise<string | null> {
  if (!Number.isInteger(pid) || (pid as number) <= 0) return Promise.resolve(null);
  if (platform === "linux") {
    try {
      return Promise.resolve(readlinkSync(`/proc/${pid}/cwd`));
    } catch {
      return Promise.resolve(null);
    }
  }
  if (platform !== "darwin") return Promise.resolve(null);
  return new Promise((resolve) => {
    run("/usr/sbin/lsof", ["-a", "-p", String(pid), "-d", "cwd", "-Fn"], { timeout: 2000 }, (err, stdout) => {
      resolve(err ? null : parseLsofCwd(String(stdout)));
    });
  });
}
