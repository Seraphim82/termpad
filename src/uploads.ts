/**
 * Recebimento seguro de arquivos enviados do iPad para o Mac.
 * Garante sanitização do nome, bloqueio de path traversal, permissão 0600 e sem sobrescrita.
 */
import { randomBytes } from "node:crypto";
import { constants, createWriteStream, linkSync, mkdirSync, openSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, extname, join, resolve, sep } from "node:path";
import type { Readable } from "node:stream";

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

export type StreamUploadResult =
  | { ok: true; saved: SavedUpload }
  | { ok: false; reason: "too_large" | "empty_body" | "upload_failed" };

/**
 * Grava um stream HTTP diretamente no disco (arquivo temporário 0600 dentro de `uploadDir`)
 * sem acumular o arquivo inteiro na RAM, respeitando `maxBytes` e publicando atomicamente
 * sem nunca sobrescrever arquivos existentes.
 */
export function streamUpload(
  source: Readable,
  uploadDir: string,
  rawFilename: string,
  maxBytes: number,
): Promise<StreamUploadResult> {
  const dir = resolve(uploadDir);
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
  } catch {
    source.resume();
    return Promise.resolve({ ok: false, reason: "upload_failed" });
  }

  const tmpName = `.termpad-tmp-${process.pid}-${Date.now().toString(36)}-${randomBytes(4).toString("hex")}`;
  const tmpPath = resolve(dir, tmpName);
  if (!tmpPath.startsWith(dir + sep)) {
    source.resume();
    return Promise.resolve({ ok: false, reason: "upload_failed" });
  }

  const clean = sanitizeUploadFilename(rawFilename);
  const ext = extname(clean);
  const stem = ext ? clean.slice(0, -ext.length) : clean;

  let fd: number;
  try {
    // Abre atomicamente (O_CREAT | O_EXCL) antes de ler chunks, evitando corrida com createWriteStream.
    fd = openSync(tmpPath, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY, 0o600);
  } catch {
    source.resume();
    return Promise.resolve({ ok: false, reason: "upload_failed" });
  }

  return new Promise((resolvePromise) => {
    let bytes = 0;
    let settled = false;
    const out = createWriteStream(tmpPath, { fd, autoClose: true });

    const cleanupTmp = () => {
      try {
        unlinkSync(tmpPath);
      } catch {}
    };

    const fail = (reason: "too_large" | "empty_body" | "upload_failed") => {
      if (settled) return;
      settled = true;
      source.off("data", onData);
      source.off("end", onEnd);
      source.off("error", onSourceError);
      source.resume();
      out.destroy();
      cleanupTmp();
      resolvePromise({ ok: false, reason });
    };

    const onData = (chunk: Buffer) => {
      if (settled) return;
      bytes += chunk.length;
      if (bytes > maxBytes) {
        fail("too_large");
        return;
      }
      if (!out.write(chunk)) {
        source.pause();
        out.once("drain", () => {
          if (!settled) source.resume();
        });
      }
    };

    const onEnd = () => {
      if (settled) return;
      out.end();
    };

    const onSourceError = () => fail("upload_failed");

    out.on("error", () => fail("upload_failed"));

    out.on("finish", () => {
      if (settled) return;
      if (bytes === 0) {
        fail("empty_body");
        return;
      }
      try {
        for (let attempt = 0; attempt < 16; attempt++) {
          const filename =
            attempt === 0
              ? clean
              : `${stem}-${Date.now().toString(36)}-${randomBytes(3).toString("hex")}${ext}`;
          const dest = resolve(dir, filename);
          if (!dest.startsWith(dir + sep)) {
            fail("upload_failed");
            return;
          }
          try {
            // linkSync falha atomicamente com EEXIST se dest já existe (nunca sobrescreve).
            linkSync(tmpPath, dest);
            cleanupTmp();
            settled = true;
            resolvePromise({ ok: true, saved: { filename, path: dest, bytes } });
            return;
          } catch (err) {
            if ((err as NodeJS.ErrnoException).code === "EEXIST") continue;
            throw err;
          }
        }
        fail("upload_failed");
      } catch {
        fail("upload_failed");
      }
    });

    source.on("data", onData);
    source.on("end", onEnd);
    source.on("error", onSourceError);
  });
}
