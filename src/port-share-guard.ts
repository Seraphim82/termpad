/**
 * Guarda da liberação temporária de porta (item 6): roda `tailscale serve` em primeiro plano e o
 * encerra quando o TermPad fecha o stdin, o que também acontece se o TermPad morrer à força.
 * Sem `--bg`, a regra some junto com o processo. Uso interno: node port-share-guard.ts <cli> <porta> <alvo>
 */
import { spawn } from "node:child_process";
import { buildShareArgs } from "./port-share.ts";

const [cli, rawPort, localHost] = process.argv.slice(2);
const args = buildShareArgs(Number(rawPort), localHost);
if (!cli || !args) process.exit(2);

const child = spawn(cli, args, { stdio: ["ignore", "inherit", "inherit"], windowsHide: true });
let ending = false;
function end(): void {
  if (ending) return;
  ending = true;
  child.kill("SIGTERM");
  setTimeout(() => child.kill("SIGKILL"), 2_000).unref();
}
process.stdin.on("end", end).on("close", end).on("error", end).resume();
for (const sig of ["SIGTERM", "SIGINT", "SIGHUP"] as const) process.on(sig, end);
child.on("error", () => process.exit(1));
child.on("exit", (code) => process.exit(code ?? 0));
