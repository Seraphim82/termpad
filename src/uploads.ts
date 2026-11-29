/**
 * Recebimento seguro de arquivos enviados do iPad para o Mac.
 * Garante sanitização do nome, bloqueio de path traversal, permissão 0600 e sem sobrescrita.
 */
import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { basename, extname, join, resolve, sep } from "node:path";

/** Limite padrão por arquivo enviado do iPad (20 MB). */
export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
const MAX_FILENAME_LEN = 80;

export interface SavedUpload {
  filename: string;
  path: string;
  bytes: number;
}

/**
 * Converte qualquer nome vindo do cliente em um nome de arquivo seguro (sem caminhos,
 * sem caracteres de controle, sem arquivos ocultos).
 */
export function sanitizeUploadFilename(raw: string): string {
  const base = basename(raw.replaceAll("\\", "/"));
  const safe = base
    .replace(/[\x00-\x1f\x7f]/g, "")
    .replace(/[^a-zA-Z0-9._-]/g, "_")
    .replace(/_+/g, "_")
    .replace(/^\.+/, "");

  if (!safe || safe === "." || safe === "..") return "upload.bin";

  if (safe.length <= MAX_FILENAME_LEN) return safe;
  const ext = extname(safe).slice(0, 12);
  const stem = safe.slice(0, MAX_FILENAME_LEN - ext.length);
  return (stem || "upload") + ext;
}

/** Salva `data` dentro de `uploadDir` de forma atômica (flag `wx`), sem nunca sobrescrever. */
export function saveUpload(uploadDir: string, rawFilename: string, data: Buffer): SavedUpload {
  const dir = resolve(uploadDir);
  mkdirSync(dir, { recursive: true, mode: 0o700 });

  const clean = sanitizeUploadFilename(rawFilename);
  const ext = extname(clean);
  const stem = ext ? clean.slice(0, -ext.length) : clean;

  for (let attempt = 0; attempt < 16; attempt++) {
    const filename =
      attempt === 0
        ? clean
        : `${stem}-${Date.now().toString(36)}-${randomBytes(3).toString("hex")}${ext}`;
    const dest = resolve(dir, filename);

    // Defesa em profundidade: garante que o destino está estritamente dentro de uploadDir.
    if (!dest.startsWith(dir + sep)) {
      throw new Error("Destino fora da pasta de uploads");
    }

    try {
      // flag "wx" (O_CREAT | O_EXCL): falha atomicamente se o arquivo já existir.
      writeFileSync(dest, data, { mode: 0o600, flag: "wx" });
      return { filename, path: dest, bytes: data.length };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "EEXIST") continue;
      throw err;
    }
  }
  throw new Error("Não foi possível gerar nome único para o upload");
}
