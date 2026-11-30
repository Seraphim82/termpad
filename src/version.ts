/**
 * Versão do termpad (lida do package.json). O app iOS compara com a própria versão
 * para avisar quando o Mac foi atualizado (git pull) e o app ainda não foi reinstalado.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const pkgPath = join(dirname(fileURLToPath(import.meta.url)), "..", "package.json");

export const TERMPAD_VERSION: string = (() => {
  try {
    const v = (JSON.parse(readFileSync(pkgPath, "utf8")) as { version?: unknown }).version;
    return typeof v === "string" ? v : "0.0.0";
  } catch {
    return "0.0.0";
  }
})();
