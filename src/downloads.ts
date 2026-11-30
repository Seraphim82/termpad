/**
 * Download seguro de arquivos do Mac para o iPad (`GET /api/download?path=...`).
 * Restringe o acesso à pasta raiz permitida (padrão $HOME), resolve symlinks via realpath.native,
 * bloqueia caminhos sensíveis (case-insensitive) e limita tamanho.
 * Nota: quem possui o token já tem acesso ao shell; esta lista é defesa em profundidade.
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
  ".git-credentials",
  ".npmrc",
  ".pypirc",
  ".zsh_history",
  ".bash_history",
]);

const BLOCKED_PREFIXES: ReadonlyArray<readonly string[]> = [
  [".config", "gh"],
  ["library", "keychains"],
  ["library", "cookies"],
  ["library", "application support"],
];

function realpathNative(p: string): string {
  return typeof realpathSync.native === "function" ? realpathSync.native(p) : realpathSync(p);
}

/** Caminho relativo à raiz cai em pasta/arquivo sensível? (comparação case-insensitive) */
function isBlockedRelative(rel: string): boolean {
  const segmentsLower = rel.split(sep).map((s) => s.toLowerCase());
  if (segmentsLower.some((seg) => BLOCKED_SEGMENTS.has(seg))) return true;
  if (BLOCKED_PREFIXES.some((prefix) => prefix.every((part, i) => segmentsLower[i] === part))) return true;
  const leafLower = segmentsLower[segmentsLower.length - 1] ?? "";
  return leafLower === ".env" || leafLower.startsWith(".env.");
}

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
    realRoot = realpathNative(resolve(rootDir));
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

  // Checagem léxica ANTES de tocar no disco: caminho fora da raiz ou sensível responde 403
  // exista ou não, para a API não virar oráculo de existência de arquivos secretos.
  const lexical = resolve(candidate);
  const lexicalRel = [realRoot, resolve(rootDir)]
    .map((r) => relative(r, lexical))
    .find((rel) => rel !== "" && !rel.startsWith("..") && !isAbsolute(rel));
  if (lexicalRel === undefined || isBlockedRelative(lexicalRel)) {
    return { ok: false, status: 403, error: "forbidden_path" };
  }

  let realTarget: string;
  try {
    realTarget = realpathNative(candidate);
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

  // Repete a checagem no caminho real: um symlink interno pode apontar para pasta sensível.
  if (isBlockedRelative(relative(realRoot, realTarget))) {
    return { ok: false, status: 403, error: "forbidden_path" };
  }
  const leaf = basename(realTarget);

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
