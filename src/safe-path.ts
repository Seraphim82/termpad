/**
 * Resolução segura de caminhos dentro de uma pasta raiz permitida.
 * Usada pelo download (Mac → iPad) e pelo navegador/editor de arquivos.
 *
 * Regras: caminho vazio, com NUL/caractere de controle ou longo demais é recusado; checagem léxica
 * ANTES de tocar no disco (fora da raiz ou sensível = 403, exista ou não); depois realpath
 * (bloqueia `..` e symlink que escapa da raiz) e nova checagem da lista de segredos no caminho real.
 * Nota: quem possui o token já tem acesso ao shell; esta lista é defesa em profundidade.
 */
import { realpathSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";

/** Caminho maior que isto é recusado (nenhum caminho legítimo do dia a dia chega perto). */
export const MAX_PATH_CHARS = 1024;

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

/** Só no Windows: pastas onde navegadores e o próprio sistema guardam senhas, cookies e o histórico do PowerShell. */
const BLOCKED_PREFIXES_WINDOWS: ReadonlyArray<readonly string[]> = [["appdata"], ["application data"], ["local settings"], ["cookies"]];

const RESERVED_WINDOWS = /^(con|prn|aux|nul|conin\$|conout\$|com[0-9\u00b9\u00b2\u00b3]|lpt[0-9\u00b9\u00b2\u00b3])$/i;

/**
 * Caminho que o Windows interpretaria de um jeito diferente do que está escrito: rede e dispositivo (`\\\\servidor`, `\\\\?\\`),
 * `C:arquivo` (pasta atual da unidade), `arquivo:fluxo` (fluxo escondido do NTFS), nome reservado (`NUL.txt`) e nome
 * terminado em ponto ou espaço (`.ssh.` abre `.ssh`). Tudo isso é recusado antes de tocar no disco.
 */
export function isUnsafeWindowsPath(raw: string): boolean {
  const p = raw.replaceAll("/", "\\");
  if (p.startsWith("\\")) return true; // rede, dispositivo ou raiz da unidade atual
  const drive = /^[a-z]:/i.exec(p);
  if (drive && p[2] !== "\\") return true;
  const rest = drive ? p.slice(3) : p;
  if (/[:*?"<>|]/.test(rest)) return true;
  return rest.split("\\").some((seg) => {
    if (seg === "" || seg === "." || seg === "..") return false;
    return /[. ]$/.test(seg) || RESERVED_WINDOWS.test(seg.split(".")[0]!.trimEnd());
  });
}

export function realpathNative(p: string): string {
  return typeof realpathSync.native === "function" ? realpathSync.native(p) : realpathSync(p);
}

/** Caminho relativo à raiz cai em pasta/arquivo sensível? (comparação case-insensitive) */
export function isBlockedRelative(rel: string, platform: NodeJS.Platform = process.platform): boolean {
  if (rel === "") return false;
  const windows = platform === "win32";
  // O Windows aceita as duas barras e ignora ponto e espaço no fim do nome.
  const segmentsLower = (windows ? rel.split(/[\\/]/).map((s) => s.replace(/[. ]+$/, "")) : rel.split("/")).map((s) => s.toLowerCase());
  if (segmentsLower.some((seg) => BLOCKED_SEGMENTS.has(seg))) return true;
  const prefixes = windows ? [...BLOCKED_PREFIXES, ...BLOCKED_PREFIXES_WINDOWS] : BLOCKED_PREFIXES;
  if (prefixes.some((prefix) => prefix.every((part, i) => segmentsLower[i] === part))) return true;
  const leafLower = segmentsLower[segmentsLower.length - 1] ?? "";
  return leafLower === ".env" || leafLower.startsWith(".env.");
}

export type InsideRootResult =
  | { ok: true; realRoot: string; realTarget: string; rel: string }
  | { ok: false; status: 400 | 403 | 404; error: string };

export interface InsideRootOptions {
  /** Aceita a própria raiz como alvo (listar a pasta raiz). Padrão: false. */
  allowRoot?: boolean;
  /** Pasta usada para caminho relativo (ex.: pasta atual da aba). Precisa estar dentro da raiz. */
  baseDir?: string;
}

/**
 * Resolve `rawPath` (absoluto, `~/...` ou relativo à raiz/`baseDir`) para o caminho real dentro de `rootDir`.
 * O alvo precisa existir.
 */
export function resolveInsideRoot(
  rootDir: string,
  rawPath: string | null | undefined,
  opts: InsideRootOptions = {},
): InsideRootResult {
  const trimmed = rawPath?.trim() ?? "";
  if (!trimmed || trimmed.length > MAX_PATH_CHARS || /[\x00-\x1f\x7f]/.test(trimmed)) {
    return { ok: false, status: 400, error: "invalid_path" };
  }
  const windows = process.platform === "win32";
  if (windows && isUnsafeWindowsPath(trimmed)) return { ok: false, status: 403, error: "forbidden_path" };

  let realRoot: string;
  try {
    realRoot = realpathNative(resolve(rootDir));
  } catch {
    return { ok: false, status: 404, error: "not_found" };
  }

  let candidate: string;
  if (trimmed === "~" || trimmed.startsWith("~/") || (windows && trimmed.startsWith("~\\"))) {
    candidate = join(realRoot, trimmed.slice(2));
  } else if (isAbsolute(trimmed)) {
    candidate = trimmed;
  } else {
    candidate = join(opts.baseDir ?? realRoot, trimmed);
  }

  // Checagem léxica ANTES de tocar no disco: caminho fora da raiz ou sensível responde 403
  // exista ou não, para a API não virar oráculo de existência de arquivos secretos.
  const lexical = resolve(candidate);
  const lexicalRel = [realRoot, resolve(rootDir)]
    .map((r) => relative(r, lexical))
    .find((rel) => (rel !== "" || opts.allowRoot) && !rel.startsWith("..") && !isAbsolute(rel));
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

  // Deve estar dentro de realRoot (bloqueia ../ e symlinks escapando da raiz).
  const isRoot = realTarget === realRoot;
  if (!(isRoot && opts.allowRoot) && !realTarget.startsWith(realRoot + sep)) {
    return { ok: false, status: 403, error: "forbidden_path" };
  }

  // Repete a checagem no caminho real: um symlink interno pode apontar para pasta sensível.
  const rel = relative(realRoot, realTarget);
  if (isBlockedRelative(rel)) {
    return { ok: false, status: 403, error: "forbidden_path" };
  }
  return { ok: true, realRoot, realTarget, rel };
}
