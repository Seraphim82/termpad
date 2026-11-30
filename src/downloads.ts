/**
 * Download seguro de arquivos do Mac para o iPad (`GET /api/download?path=...`).
 * Restringe o acesso à pasta raiz permitida (padrão $HOME), resolve symlinks via realpath,
 * bloqueia diretórios/arquivos sensíveis (.ssh, .termpad, .aws, .env, Keychains) e limita tamanho.
 */
import { realpathSync, statSync } from "node:fs";
import { basename, isAbsolute, join, relative, resolve, sep } from "node:path";
import { sanitizeUploadFilename } from "./uploads.ts";

/** Limite padrão por arquivo baixado para o iPad (50 MB). */
export const MAX_DOWNLOAD_BYTES = 50 * 1024 * 1024;

const BLOCKED_SEGMENTS = new Set([
  ".termpad",
  ".ssh",
  ".aws",
  ".gnupg",
  ".kube",
  ".netrc",
  ".docker",
]);

export type SafeDownloadResult =
  | { ok: true; path: string; filename: string; bytes: number }
  | { ok: false; status: 400 | 403 | 404 | 413; error: string };

/** Valida e resolve o caminho real de um arquivo solicitado para download. */
export function resolveSafeDownloadPath(
  rootDir: string,
  rawPath: string | null | undefined,
  maxBytes = MAX_DOWNLOAD_BYTES,
): SafeDownloadResult {
  const trimmed = rawPath?.trim() ?? "";
  if (!trimmed || trimmed.includes("\0")) {
    return { ok: false, status: 400, error: "invalid_path" };
  }

  let realRoot: string;
  try {
    realRoot = realpathSync(resolve(rootDir));
  } catch {
    return { ok: false, status: 404, error: "not_found" };
  }

  let candidate: string;
  if (trimmed === "~" || trimmed.startsWith("~/")) {
    candidate = join(realRoot, trimmed.slice(2));
  } else if (isAbsolute(trimmed)) {
    candidate = trimmed;
  } else {
    candidate = join(realRoot, trimmed);
  }

  let realTarget: string;
  try {
    realTarget = realpathSync(candidate);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") {
      return { ok: false, status: 404, error: "not_found" };
    }
    return { ok: false, status: 403, error: "forbidden_path" };
  }

  // Deve estar estritamente dentro de realRoot (bloqueia ../ e symlinks escapando da raiz).
  if (!realTarget.startsWith(realRoot + sep)) {
    return { ok: false, status: 403, error: "forbidden_path" };
  }

  const rel = relative(realRoot, realTarget);
  const segments = rel.split(sep);
  for (const seg of segments) {
    if (BLOCKED_SEGMENTS.has(seg)) {
      return { ok: false, status: 403, error: "forbidden_path" };
    }
  }
  if (segments[0] === "Library" && segments[1] === "Keychains") {
    return { ok: false, status: 403, error: "forbidden_path" };
  }
  const leaf = basename(realTarget);
  if (leaf === ".env" || leaf.startsWith(".env.")) {
    return { ok: false, status: 403, error: "forbidden_path" };
  }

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
    filename: sanitizeUploadFilename(leaf),
    bytes: st.size,
  };
}
