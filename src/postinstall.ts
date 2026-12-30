/**
 * Depois do `npm install`: devolve ao ajudante do node-pty a permissão de executar, que o pacote do npm perde no Mac.
 * Em Node (e não `chmod ... || true`) para o mesmo comando rodar no Windows. Nunca derruba a instalação.
 */
import { chmodSync, existsSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export function fixSpawnHelpers(projectDir: string): number {
  const dir = join(projectDir, "node_modules", "node-pty", "prebuilds");
  let fixed = 0;
  try {
    for (const name of readdirSync(dir)) {
      const helper = join(dir, name, "spawn-helper");
      if (!existsSync(helper)) continue;
      chmodSync(helper, 0o755);
      fixed++;
    }
  } catch { /* sem node-pty ou sem permissão: o erro aparece ao abrir a aba */ }
  return fixed;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) fixSpawnHelpers(join(dirname(fileURLToPath(import.meta.url)), ".."));
