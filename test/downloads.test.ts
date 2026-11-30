import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { resolveSafeDownloadPath } from "../src/downloads.ts";
import { createServer } from "../src/server.ts";
import { FakePty } from "./helpers.ts";

test("resolveSafeDownloadPath bloqueia traversal, symlinks externos, segredos e arquivos gigantes", () => {
  const root = mkdtempSync(join(tmpdir(), "termpad-dl-root-"));
  const outside = mkdtempSync(join(tmpdir(), "termpad-dl-out-"));
  try {
    const okFile = join(root, "relatorio.pdf");
    writeFileSync(okFile, "PDF-DATA");

    mkdirSync(join(root, ".ssh"), { recursive: true });
    writeFileSync(join(root, ".ssh", "id_rsa"), "SEGREDO");
    mkdirSync(join(root, ".termpad"), { recursive: true });
    writeFileSync(join(root, ".termpad", "token"), "TOKEN");
    writeFileSync(join(root, ".env.local"), "API_KEY=123");

    const outsideFile = join(outside, "segredo.txt");
    writeFileSync(outsideFile, "FORA");
    symlinkSync(outsideFile, join(root, "link-externo.txt"));

    // Caminho válido (relativo e com ~/)
    const r1 = resolveSafeDownloadPath(root, "~/relatorio.pdf");
    assert.equal(r1.ok, true);
    if (r1.ok) {
      assert.equal(r1.filename, "relatorio.pdf");
      assert.equal(r1.bytes, 8);
    }

    // Bloqueios de segurança
    assert.equal(resolveSafeDownloadPath(root, "../../etc/passwd").ok, false);
    assert.equal(resolveSafeDownloadPath(root, "~/link-externo.txt").ok, false);
    assert.equal(resolveSafeDownloadPath(root, "~/.ssh/id_rsa").ok, false);
    assert.equal(resolveSafeDownloadPath(root, "~/.termpad/token").ok, false);
    assert.equal(resolveSafeDownloadPath(root, "~/.env.local").ok, false);

    // Diretório → 400
    const dirRes = resolveSafeDownloadPath(root, "~/.ssh");
    assert.equal(dirRes.ok, false);

    // Acima do limite → 413
    const bigRes = resolveSafeDownloadPath(root, "~/relatorio.pdf", 4);
    assert.equal(bigRes.ok, false);
    if (!bigRes.ok) assert.equal(bigRes.status, 413);
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  }
});

test("GET /api/download exige token, bloqueia segredos (403) e baixa arquivos válidos (200)", async () => {
  const root = mkdtempSync(join(tmpdir(), "termpad-dl-api-"));
  const TOKEN = "download-token-seguro-123456";
  writeFileSync(join(root, "notas.txt"), "ola do mac\n");
  mkdirSync(join(root, ".termpad"), { recursive: true });
  writeFileSync(join(root, ".termpad", "token"), TOKEN);

  const srv = createServer({
    token: TOKEN,
    spawn: (c, r) => new FakePty(c, r),
    sessionTtlMs: 60_000,
    scrollbackChars: 1000,
    downloadDir: root,
  });
  await new Promise<void>((r) => srv.http.listen(0, "127.0.0.1", r));
  const base = `127.0.0.1:${(srv.http.address() as AddressInfo).port}`;

  try {
    // Sem token → 401
    const unauth = await fetch(`http://${base}/api/download?path=~/notas.txt`);
    assert.equal(unauth.status, 401);

    // Segredo bloqueado → 403
    const blocked = await fetch(`http://${base}/api/download?path=${encodeURIComponent("~/.termpad/token")}`, {
      headers: { Authorization: `Bearer ${TOKEN}` },
    });
    assert.equal(blocked.status, 403);

    // Inexistente → 404
    const missing = await fetch(`http://${base}/api/download?path=~/nao-existe.txt`, {
      headers: { Authorization: `Bearer ${TOKEN}` },
    });
    assert.equal(missing.status, 404);

    // Download válido → 200 + Content-Disposition + conteúdo exato
    const ok = await fetch(`http://${base}/api/download?path=${encodeURIComponent("~/notas.txt")}`, {
      headers: { Authorization: `Bearer ${TOKEN}` },
    });
    assert.equal(ok.status, 200);
    assert.match(ok.headers.get("content-disposition") ?? "", /attachment; filename="notas\.txt"/);
    assert.equal(await ok.text(), "ola do mac\n");
  } finally {
    await srv.close();
    rmSync(root, { recursive: true, force: true });
  }
});
