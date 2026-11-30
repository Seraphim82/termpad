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
    mkdirSync(join(root, ".config", "gh"), { recursive: true });
    writeFileSync(join(root, ".config", "gh", "hosts.yml"), "oauth_token: xyz");
    writeFileSync(join(root, ".git-credentials"), "https://user:pass@github.com");
    writeFileSync(join(root, ".zsh_history"), "export SECRET=1");
    writeFileSync(join(root, ".npmrc"), "//registry.npmjs.org/:_authToken=123");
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
    assert.equal(resolveSafeDownloadPath(root, "~/.git-credentials").ok, false);
    assert.equal(resolveSafeDownloadPath(root, "~/.zsh_history").ok, false);
    assert.equal(resolveSafeDownloadPath(root, "~/.npmrc").ok, false);
    assert.equal(resolveSafeDownloadPath(root, "~/.config/gh/hosts.yml").ok, false);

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

test("resolveSafeDownloadPath não revela se um caminho bloqueado existe (403 antes do 404)", () => {
  const root = mkdtempSync(join(tmpdir(), "termpad-dl-oracle-"));
  try {
    mkdirSync(join(root, ".ssh"), { recursive: true });
    writeFileSync(join(root, ".ssh", "id_rsa"), "SEGREDO");
    writeFileSync(join(root, "normal.txt"), "ok");

    // Caminhos bloqueados respondem 403 exista o arquivo ou não.
    const statusOf = (p: string): number | "ok" => {
      const r = resolveSafeDownloadPath(root, p);
      return r.ok ? "ok" : r.status;
    };
    for (const p of [
      "~/.ssh/id_rsa", // existe
      "~/.ssh/id_ed25519", // não existe, pasta existe
      "~/.aws/credentials", // pasta inexistente
      "~/.SSH/nao-existe", // variação de caixa
      "~/.env", // .env inexistente
      "~/.env.production",
      "~/.config/gh/hosts.yml",
      "~/Library/Keychains/nada.keychain-db",
      "~/.termpad/token",
      "~/docs/../.ssh/config", // traversal que cai num segmento bloqueado
    ]) {
      assert.equal(statusOf(p), 403, p);
    }

    // Fora da raiz também é 403, exista ou não (não vira oráculo de existência).
    assert.equal(statusOf("/etc/hosts"), 403);
    assert.equal(statusOf("/etc/termpad-nao-existe-123"), 403);
    assert.equal(statusOf("../../nao-existe"), 403);

    // Caminho comum inexistente continua 404; existente continua ok.
    assert.equal(statusOf("~/nao-existe.txt"), 404);
    assert.equal(statusOf("~/normal.txt"), "ok");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("resolveSafeDownloadPath ainda bloqueia symlink interno que aponta para pasta sensível", () => {
  const root = mkdtempSync(join(tmpdir(), "termpad-dl-symsens-"));
  try {
    mkdirSync(join(root, ".ssh"), { recursive: true });
    writeFileSync(join(root, ".ssh", "id_rsa"), "SEGREDO");
    symlinkSync(join(root, ".ssh", "id_rsa"), join(root, "chave.txt"));
    const r = resolveSafeDownloadPath(root, "~/chave.txt");
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.status, 403);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("macOS case-insensitive: bloqueia ~/.SSH/id_rsa e ~/library/keychains/login.keychain-db", {
  skip: process.platform !== "darwin",
}, () => {
  const root = mkdtempSync(join(tmpdir(), "termpad-dl-case-"));
  try {
    mkdirSync(join(root, ".ssh"), { recursive: true });
    writeFileSync(join(root, ".ssh", "id_rsa"), "SEGREDO");
    mkdirSync(join(root, "Library", "Keychains"), { recursive: true });
    writeFileSync(join(root, "Library", "Keychains", "login.keychain-db"), "KEYCHAIN");

    const sshUpper = resolveSafeDownloadPath(root, "~/.SSH/id_rsa");
    assert.equal(sshUpper.ok, false);
    if (!sshUpper.ok) assert.equal(sshUpper.status, 403);

    const kcLower = resolveSafeDownloadPath(root, "~/library/keychains/login.keychain-db");
    assert.equal(kcLower.ok, false);
    if (!kcLower.ok) assert.equal(kcLower.status, 403);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
