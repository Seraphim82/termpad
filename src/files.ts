/**
 * Navegador e editor de arquivos do host (item 4 do roteiro).
 *
 * - Tudo passa por `resolveInsideRoot` (raiz permitida, sem `..`, sem symlink para fora, sem segredos).
 * - Só texto UTF-8 até 1 MB abre; byte NUL ou UTF-8 inválido = binário, nunca vira texto.
 * - Gravar é atômico (temporário 0600 na mesma pasta + fsync + rename) e mantém a permissão original.
 * - Conflito: a gravação leva a `version` (hash do conteúdo) de quando o arquivo foi aberto; se o disco
 *   mudou, responde `changed` e nada é gravado. Logo antes do rename confere de novo (link fixa o arquivo
 *   atual), e depois relê para avisar se outro programa gravou em seguida.
 * - Antes de substituir, a versão anterior vai para a pasta de backups (0700/0600) para "Desfazer".
 *   Sem backup possível, nada é sobrescrito (fail-closed).
 */
import { createHash, randomBytes } from "node:crypto";
import {
  chmodSync,
  closeSync,
  constants,
  fsyncSync,
  linkSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { isBlockedRelative, realpathNative, resolveInsideRoot } from "./safe-path.ts";

/** Maior arquivo de texto que abre no editor (o textarea do iPad fica lento acima disso). */
export const MAX_TEXT_BYTES = 1024 * 1024;
/** Máximo de itens listados numa pasta (o resto é cortado e avisado). */
export const MAX_LIST_ENTRIES = 2000;
/** Backups guardados por arquivo e por quanto tempo. */
export const BACKUPS_PER_FILE = 20;
export const BACKUP_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export type FileError = { ok: false; status: 400 | 403 | 404 | 409 | 413 | 415 | 500 | 503; error: string; version?: string };

export interface ListEntry {
  name: string;
  kind: "dir" | "file";
  size: number;
}

/** Hash curto do conteúdo: identifica a versão que o iPad abriu. */
export function contentVersion(data: Buffer): string {
  return createHash("sha256").update(data).digest("hex").slice(0, 32);
}

/** Caminho para o cliente: relativo à raiz, com "/" (vazio = a própria raiz). */
export function displayPath(rel: string): string {
  return rel.split(sep).join("/");
}

/** Texto UTF-8 válido sem byte NUL? (senão é tratado como binário) */
export function decodeText(data: Buffer): string | null {
  if (data.includes(0)) return null;
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(data);
  } catch {
    return null;
  }
}

/** Lista uma pasta dentro da raiz. Itens sensíveis e symlinks para fora não aparecem. */
export function listDir(
  rootDir: string,
  rawPath: string | null | undefined,
  opts: { baseDir?: string } = {},
): { ok: true; path: string; entries: ListEntry[]; truncated: boolean } | FileError {
  const inside = resolveInsideRoot(rootDir, rawPath?.trim() ? rawPath : "~", { allowRoot: true, baseDir: opts.baseDir });
  if (!inside.ok) return inside;
  let names: string[];
  try {
    if (!statSync(inside.realTarget).isDirectory()) return { ok: false, status: 400, error: "not_a_dir" };
    names = readdirSync(inside.realTarget);
  } catch {
    return { ok: false, status: 403, error: "forbidden_path" };
  }
  const entries: ListEntry[] = [];
  for (const name of names) {
    if (/[\x00-\x1f\x7f]/.test(name)) continue; // nome estranho: não mostra
    const child = resolveInsideRoot(inside.realRoot, join(inside.realTarget, name));
    if (!child.ok) continue;
    try {
      const st = statSync(child.realTarget);
      if (st.isDirectory()) entries.push({ name, kind: "dir", size: 0 });
      else if (st.isFile()) entries.push({ name, kind: "file", size: st.size });
    } catch {}
  }
  entries.sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === "dir" ? -1 : 1));
  const truncated = entries.length > MAX_LIST_ENTRIES;
  return { ok: true, path: displayPath(inside.rel), entries: entries.slice(0, MAX_LIST_ENTRIES), truncated };
}

/** Lê um arquivo de texto dentro da raiz. `baseDir` resolve caminho relativo (pasta atual da aba). */
export function readText(
  rootDir: string,
  rawPath: string | null | undefined,
  opts: { baseDir?: string; maxBytes?: number } = {},
): { ok: true; path: string; text: string; version: string; bytes: number; readOnly: boolean } | FileError {
  const maxBytes = opts.maxBytes ?? MAX_TEXT_BYTES;
  const inside = resolveInsideRoot(rootDir, rawPath, { baseDir: opts.baseDir });
  if (!inside.ok) return inside;
  let data: Buffer;
  try {
    const st = statSync(inside.realTarget);
    if (!st.isFile()) return { ok: false, status: 400, error: "not_a_file" };
    if (st.size > maxBytes) return { ok: false, status: 413, error: "file_too_large" };
    data = readFileSync(inside.realTarget);
  } catch {
    return { ok: false, status: 404, error: "not_found" };
  }
  if (data.length > maxBytes) return { ok: false, status: 413, error: "file_too_large" };
  const text = decodeText(data);
  if (text === null) return { ok: false, status: 415, error: "not_text" };
  return {
    ok: true,
    path: displayPath(inside.rel),
    text,
    version: contentVersion(data),
    bytes: data.length,
    readOnly: isReadOnlyRelative(inside.rel),
  };
}

/** Dentro de `.git/` dá para ler, nunca gravar (um toque errado estragaria o repositório). */
export function isReadOnlyRelative(rel: string): boolean {
  return rel.split(sep).some((s) => s.toLowerCase() === ".git");
}

/** A pasta de backups não pode ser lida pela própria API de arquivos (ficaria fora da lista de segredos). */
export function isBackupDirSafe(rootDir: string, backupDir: string): boolean {
  let realRoot: string;
  try {
    realRoot = realpathNative(resolve(rootDir));
  } catch {
    return true; // raiz inexistente: a API de arquivos responde 404 de qualquer jeito
  }
  // A pasta pode ainda não existir: resolve o ancestral mais próximo que existe (ex.: /var → /private/var no macOS).
  let existing = resolve(backupDir);
  const rest: string[] = [];
  for (;;) {
    try {
      existing = realpathNative(existing);
      break;
    } catch {
      const parent = dirname(existing);
      if (parent === existing) break;
      rest.unshift(basename(existing));
      existing = parent;
    }
  }
  const realBackup = join(existing, ...rest);
  const rel = relative(realRoot, realBackup);
  const insideRoot = rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
  return !insideRoot || (rel !== "" && isBlockedRelative(rel));
}

interface BackupMeta {
  id: string;
  path: string;
  savedVersion: string;
  createdAt: number;
  /** Backup criado por um "Desfazer": guardado, mas não entra na fila do próximo desfazer. */
  fromUndo?: boolean;
}

function ensureBackupDir(backupDir: string): void {
  mkdirSync(backupDir, { recursive: true, mode: 0o700 });
  chmodSync(backupDir, 0o700);
}

function readMetas(backupDir: string): BackupMeta[] {
  let names: string[];
  try {
    names = readdirSync(backupDir);
  } catch {
    return [];
  }
  const metas: BackupMeta[] = [];
  for (const n of names) {
    if (!n.endsWith(".json")) continue;
    try {
      const m = JSON.parse(readFileSync(join(backupDir, n), "utf8")) as BackupMeta;
      if (typeof m.id === "string" && typeof m.path === "string" && typeof m.createdAt === "number") metas.push(m);
    } catch {}
  }
  return metas.sort((a, b) => b.createdAt - a.createdAt);
}

function removeBackup(backupDir: string, id: string): void {
  for (const ext of [".bak", ".json"]) {
    try {
      unlinkSync(join(backupDir, id + ext));
    } catch {}
  }
}

/** Apaga backups com mais de 7 dias e, por arquivo, os que passam dos 20 mais novos. */
export function pruneBackups(backupDir: string, now = Date.now()): void {
  const perPath = new Map<string, number>();
  for (const m of readMetas(backupDir)) {
    const count = (perPath.get(m.path) ?? 0) + 1;
    perPath.set(m.path, count);
    if (now - m.createdAt > BACKUP_MAX_AGE_MS || count > BACKUPS_PER_FILE) removeBackup(backupDir, m.id);
  }
}

function writeBackup(
  backupDir: string,
  realTarget: string,
  data: Buffer,
  savedVersion: string,
  now: number,
  fromUndo = false,
): string {
  ensureBackupDir(backupDir);
  const id = `${now.toString(36)}-${randomBytes(4).toString("hex")}`;
  writeFileSync(join(backupDir, `${id}.bak`), data, { mode: 0o600, flag: "wx" });
  const meta: BackupMeta = { id, path: realTarget, savedVersion, createdAt: now, ...(fromUndo ? { fromUndo } : {}) };
  writeFileSync(join(backupDir, `${id}.json`), JSON.stringify(meta), { mode: 0o600, flag: "wx" });
  return id;
}

export interface WriteOptions {
  backupDir: string;
  maxBytes?: number;
  now?: () => number;
  /** Só para testes: roda logo antes do rename (simula outro programa gravando na hora). */
  beforeRename?: (realTarget: string) => void;
  /** Uso interno de `undoLastSave`. */
  fromUndo?: boolean;
}

export type WriteWarning = "changed_after" | "concurrent_write";

export type WriteResult =
  | { ok: true; path: string; version: string; bytes: number; backup: string; warnings: WriteWarning[] }
  | FileError;

/**
 * Grava `text` por cima de um arquivo de texto que já existe, só se o disco ainda tiver `baseVersion`.
 */
export function writeTextAtomic(
  rootDir: string,
  rawPath: string | null | undefined,
  text: string,
  baseVersion: string,
  opts: WriteOptions,
): WriteResult {
  const maxBytes = opts.maxBytes ?? MAX_TEXT_BYTES;
  const now = opts.now ?? Date.now;
  if (typeof text !== "string" || typeof baseVersion !== "string" || !/^[0-9a-f]{32}$/.test(baseVersion)) {
    return { ok: false, status: 400, error: "invalid_request" };
  }
  if (!isBackupDirSafe(rootDir, opts.backupDir)) return { ok: false, status: 503, error: "backup_unavailable" };
  const inside = resolveInsideRoot(rootDir, rawPath);
  if (!inside.ok) return inside;
  if (isReadOnlyRelative(inside.rel)) return { ok: false, status: 403, error: "read_only_path" };
  const target = inside.realTarget;

  const data = Buffer.from(text, "utf8");
  if (data.length > maxBytes) return { ok: false, status: 413, error: "file_too_large" };
  if (decodeText(data) === null) return { ok: false, status: 415, error: "not_text" };

  let st;
  let current: Buffer;
  try {
    st = statSync(target);
    if (!st.isFile()) return { ok: false, status: 400, error: "not_a_file" };
    if (st.size > maxBytes) return { ok: false, status: 413, error: "file_too_large" };
    current = readFileSync(target);
  } catch {
    return { ok: false, status: 404, error: "not_found" };
  }
  if (contentVersion(current) !== baseVersion) {
    return { ok: false, status: 409, error: "changed", version: contentVersion(current) };
  }

  const dir = dirname(target);
  const leaf = basename(target);
  const tag = `${process.pid}-${randomBytes(4).toString("hex")}`;
  const tmpPath = join(dir, `.${leaf}.termpad-${tag}.tmp`);
  const pinPath = join(dir, `.${leaf}.termpad-${tag}.pin`);
  const newVersion = contentVersion(data);
  let pinned = false;
  let renamed = false;
  try {
    // 1) Temporário na mesma pasta (O_EXCL: nunca reaproveita arquivo existente), com fsync.
    const fd = openSync(tmpPath, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY, 0o600);
    try {
      let off = 0;
      while (off < data.length) off += writeSync(fd, data, off, data.length - off);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    chmodSync(tmpPath, st.mode & 0o7777);

    // 2) Backup da versão que vai ser substituída. Sem backup, não grava.
    let backupId: string;
    try {
      backupId = writeBackup(opts.backupDir, target, current, newVersion, now(), opts.fromUndo);
    } catch {
      return { ok: false, status: 500, error: "backup_failed" };
    }

    // 3) Conferência dupla: fixa o arquivo atual com um link e confere de novo o conteúdo.
    try {
      linkSync(target, pinPath);
      pinned = true;
    } catch {}
    opts.beforeRename?.(target);
    const check = pinned ? readFileSync(pinPath) : readFileSync(target);
    const sameFile = pinned ? statSync(pinPath).ino === statSync(target).ino : true;
    if (!sameFile || contentVersion(check) !== baseVersion) {
      removeBackup(opts.backupDir, backupId);
      const latest = readFileSync(target);
      return { ok: false, status: 409, error: "changed", version: contentVersion(latest) };
    }

    // 4) Troca atômica.
    renameSync(tmpPath, target);
    renamed = true;

    // 5) Depois da troca: alguém gravou no arquivo antigo na hora H? (fica salvo no backup) E por cima do novo?
    const warnings: WriteWarning[] = [];
    if (pinned) {
      const late = readFileSync(pinPath);
      if (contentVersion(late) !== baseVersion) {
        warnings.push("concurrent_write");
        try {
          writeBackup(opts.backupDir, target, late, newVersion, now() + 1);
        } catch {}
      }
    }
    try {
      if (contentVersion(readFileSync(target)) !== newVersion) warnings.push("changed_after");
    } catch {
      warnings.push("changed_after");
    }
    try {
      pruneBackups(opts.backupDir, now());
    } catch {}
    return { ok: true, path: displayPath(inside.rel), version: newVersion, bytes: data.length, backup: backupId, warnings };
  } catch {
    return { ok: false, status: 500, error: "write_failed" };
  } finally {
    if (!renamed) {
      try {
        unlinkSync(tmpPath);
      } catch {}
    }
    if (pinned) {
      try {
        unlinkSync(pinPath);
      } catch {}
    }
  }
}

/**
 * Desfaz o último salvar feito pelo termpad neste arquivo: só se o arquivo ainda estiver exatamente
 * como o termpad gravou (`version`). O próprio desfazer gera backup, então dá para refazer.
 */
export function undoLastSave(
  rootDir: string,
  rawPath: string | null | undefined,
  version: string,
  opts: WriteOptions,
): WriteResult {
  if (typeof version !== "string" || !/^[0-9a-f]{32}$/.test(version)) {
    return { ok: false, status: 400, error: "invalid_request" };
  }
  if (!isBackupDirSafe(rootDir, opts.backupDir)) return { ok: false, status: 503, error: "backup_unavailable" };
  const inside = resolveInsideRoot(rootDir, rawPath);
  if (!inside.ok) return inside;
  const meta = readMetas(opts.backupDir).find(
    (m) => m.path === inside.realTarget && m.savedVersion === version && !m.fromUndo,
  );
  if (!meta) return { ok: false, status: 404, error: "no_backup" };
  let previous: Buffer;
  try {
    previous = readFileSync(join(opts.backupDir, `${meta.id}.bak`));
  } catch {
    return { ok: false, status: 404, error: "no_backup" };
  }
  const text = decodeText(previous);
  if (text === null) return { ok: false, status: 415, error: "not_text" };
  const res = writeTextAtomic(rootDir, rawPath, text, version, { ...opts, fromUndo: true });
  if (res.ok) removeBackup(opts.backupDir, meta.id);
  return res;
}
