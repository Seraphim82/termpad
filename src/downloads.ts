/**
 * Download seguro de arquivos do Mac para o iPad (`GET /api/download?path=...`).
 * Restringe o acesso à pasta raiz permitida (padrão $HOME), resolve symlinks via realpath.native,
 * bloqueia caminhos sensíveis (case-insensitive) e limita tamanho. A regra de caminho fica em `safe-path.ts`.
 */
import { statSync } from "node:fs";
import { basename } from "node:path";
import { resolveInsideRoot } from "./safe-path.ts";
import { sanitizeUploadFilename } from "./uploads.ts";

/** Limite padrão por arquivo baixado para o iPad (50 MB). */
export const MAX_DOWNLOAD_BYTES = 50 * 1024 * 1024;

export type SafeDownloadResult =
  | { ok: true; path: string; filename: string; bytes: number }
  | { ok: false; status: 400 | 403 | 404 | 413; error: string };

/** Valida e resolve o caminho real de um arquivo solicitado para download. */
export function resolveSafeDownloadPath(
  rootDir: string,
  rawPath: string | null | undefined,
  maxBytes = MAX_DOWNLOAD_BYTES,
): SafeDownloadResult {
  const inside = resolveInsideRoot(rootDir, rawPath);
  if (!inside.ok) return inside;
  const realTarget = inside.realTarget;

  let st;
  try {
    st = statSync(realTarget);
  } catch {
    return { ok: false, status: 404, error: "not_found" };
  }
  if (!st.isFile()) {
    return { ok: false, status: 400, error: "not_a_file" };
  }
  if (st.size > maxBytes) {
    return { ok: false, status: 413, error: "file_too_large" };
  }

  return {
    ok: true,
    path: realTarget,
    filename: sanitizeUploadFilename(basename(realTarget)),
    bytes: st.size,
  };
}
