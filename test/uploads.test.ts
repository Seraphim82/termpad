import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { createServer } from "../src/server.ts";
import { sanitizeUploadFilename, saveUpload } from "../src/uploads.ts";
import { FakePty } from "./helpers.ts";
// @ts-ignore: módulo JS do navegador.
import { shellQuotePath } from "../public/keys.js";

test("sanitizeUploadFilename bloqueia path traversal, ocultos e caracteres perigosos", () => {
  assert.equal(sanitizeUploadFilename("../../etc/passwd"), "passwd");
  assert.equal(sanitizeUploadFilename("..\\..\\windows\\system32\\cmd.exe"), "cmd.exe");
  assert.equal(sanitizeUploadFilename(".bashrc"), "bashrc");
  assert.equal(sanitizeUploadFilename("..."), "upload.bin");
  assert.equal(sanitizeUploadFilename("print tela (1); rm -rf.png"), "print_tela_1_rm_-rf.png");
  assert.equal(sanitizeUploadFilename("a\x00b\nc.txt"), "abc.txt");
  assert.ok(sanitizeUploadFilename("x".repeat(120) + ".pdf").endsWith(".pdf"));
  assert.ok(sanitizeUploadFilename("x".repeat(120) + ".pdf").length <= 80);
});

test("saveUpload salva com permissão 0600 e não sobrescreve arquivo existente", () => {
  const dir = mkdtempSync(join(tmpdir(), "termpad-up-"));
  try {
    const a = saveUpload(dir, "foto.png", Buffer.from("img1"));
    const b = saveUpload(dir, "foto.png", Buffer.from("img2"));
    assert.notEqual(a.path, b.path);
    assert.equal(readFileSync(a.path, "utf8"), "img1");
    assert.equal(readFileSync(b.path, "utf8"), "img2");
    assert.equal(statSync(a.path).mode & 0o777, 0o600);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("shellQuotePath escapa espaços e aspas com segurança", () => {
  assert.equal(shellQuotePath("/Users/dev/termpad-uploads/a.png"), "/Users/dev/termpad-uploads/a.png");
  assert.equal(shellQuotePath("/Users/dev/my file.txt"), "'/Users/dev/my file.txt'");
  assert.equal(shellQuotePath("/tmp/a'b;rm.txt"), "'/tmp/a'\\''b;rm.txt'");
});

test("POST /api/upload exige token, rejeita arquivo gigante (413) e salva com sucesso (201)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "termpad-api-up-"));
  const TOKEN = "upload-token-seguro-123456";
  const srv = createServer({
    token: TOKEN,
    spawn: (c, r) => new FakePty(c, r),
    sessionTtlMs: 60_000,
    scrollbackChars: 1000,
    uploadDir: dir,
    maxUploadBytes: 100,
  });
  await new Promise<void>((r) => srv.http.listen(0, "127.0.0.1", r));
  const base = `127.0.0.1:${(srv.http.address() as AddressInfo).port}`;
  try {
    // Sem token → 401
    const unauth = await fetch(`http://${base}/api/upload`, {
      method: "POST",
      body: Buffer.from("oi"),
    });
    assert.equal(unauth.status, 401);

    // Acima do limite → 413
    const tooBig = await fetch(`http://${base}/api/upload`, {
      method: "POST",
      headers: { Authorization: `Bearer ${TOKEN}`, "X-Filename": "grande.bin" },
      body: Buffer.alloc(101, 65),
    });
    assert.equal(tooBig.status, 413);

    // Upload válido com tentativa de path traversal no header → sanitizado e salvo em dir
    const ok = await fetch(`http://${base}/api/upload`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${TOKEN}`,
        "X-Filename": encodeURIComponent("../../meu script.py"),
      },
      body: Buffer.from("print('ola ipad')\n"),
    });
    assert.equal(ok.status, 201);
    const json = (await ok.json()) as { filename: string; path: string; bytes: number };
    assert.equal(json.filename, "meu_script.py");
    assert.ok(json.path.startsWith(dir));
    assert.equal(readFileSync(json.path, "utf8"), "print('ola ipad')\n");
  } finally {
    await srv.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("POST /api/upload com uploadDir inválido responde 500 rápido e mantém o servidor de pé", async () => {
  const dir = mkdtempSync(join(tmpdir(), "termpad-bad-up-"));
  const notADir = join(dir, "arquivo-no-lugar-da-pasta");
  writeFileSync(notADir, "bloqueio");
  const TOKEN = "upload-err-token-123456";
  const srv = createServer({
    token: TOKEN,
    spawn: (c, r) => new FakePty(c, r),
    sessionTtlMs: 60_000,
    scrollbackChars: 1000,
    uploadDir: notADir,
  });
  await new Promise<void>((r) => srv.http.listen(0, "127.0.0.1", r));
  const base = `127.0.0.1:${(srv.http.address() as AddressInfo).port}`;
  try {
    const start = Date.now();
    const res = await fetch(`http://${base}/api/upload`, {
      method: "POST",
      headers: { Authorization: `Bearer ${TOKEN}`, "X-Filename": "teste.txt" },
      body: Buffer.from("conteudo"),
    });
    const elapsed = Date.now() - start;
    assert.equal(res.status, 500);
    assert.ok(elapsed < 1000, `esperava resposta < 1s, levou ${elapsed}ms`);
    const body = (await res.json()) as { error: string };
    assert.equal(body.error, "upload_failed");

    // Servidor deve continuar vivo e atendendo requisições normalmente
    const health = await fetch(`http://${base}/`);
    assert.equal(health.status, 200);
  } finally {
    await srv.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
