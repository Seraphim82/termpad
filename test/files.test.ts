import { test } from "node:test";
import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  BACKUP_MAX_AGE_MS,
  BACKUPS_PER_FILE,
  contentVersion,
  decodeText,
  isBackupDirSafe,
  listDir,
  pruneBackups,
  readText,
  undoLastSave,
  writeTextAtomic,
} from "../src/files.ts";
import { resolveInsideRoot } from "../src/safe-path.ts";
import { parseLsofCwd, processCwd } from "../src/proc-cwd.ts";

function setup() {
  const base = mkdtempSync(join(tmpdir(), "termpad-files-"));
  const root = join(base, "root");
  const outside = join(base, "fora");
  const backups = join(base, "backups");
  mkdirSync(root);
  mkdirSync(outside);
  const cleanup = () => rmSync(base, { recursive: true, force: true });
  return { base, root, outside, backups, cleanup };
}

const v = (s: string | Buffer) => contentVersion(Buffer.isBuffer(s) ? s : Buffer.from(s, "utf8"));
/** Arquivos da pasta, sem os de backup: nunca pode sobrar temporário. */
const leftovers = (dir: string) => readdirSync(dir).filter((n) => n.includes(".termpad-"));

test("safe-path: recusa caractere de controle, caminho enorme e só aceita a raiz com allowRoot", () => {
  const { root, cleanup } = setup();
  try {
    assert.deepEqual(resolveInsideRoot(root, "a\nb"), { ok: false, status: 400, error: "invalid_path" });
    assert.deepEqual(resolveInsideRoot(root, "a\x1b[31m"), { ok: false, status: 400, error: "invalid_path" });
    assert.deepEqual(resolveInsideRoot(root, "x".repeat(2000)), { ok: false, status: 400, error: "invalid_path" });
    assert.equal(resolveInsideRoot(root, "~").ok, false);
    assert.equal(resolveInsideRoot(root, "~", { allowRoot: true }).ok, true);
    assert.equal(resolveInsideRoot(root, "..", { allowRoot: true }).ok, false);
  } finally {
    cleanup();
  }
});

test("safe-path: caminho relativo usa baseDir (pasta da aba), mas nunca sai da raiz", () => {
  const { root, cleanup } = setup();
  try {
    mkdirSync(join(root, "proj", "src"), { recursive: true });
    writeFileSync(join(root, "proj", "src", "a.ts"), "x");
    const r = resolveInsideRoot(root, "src/a.ts", { baseDir: join(root, "proj") });
    assert.equal(r.ok, true);
    if (r.ok) assert.equal(r.rel, join("proj", "src", "a.ts"));
    assert.equal(resolveInsideRoot(root, "../../../etc/passwd", { baseDir: join(root, "proj") }).ok, false);
  } finally {
    cleanup();
  }
});

test("listDir: pastas primeiro, esconde segredos, symlink para fora e nomes estranhos; recusa sair da raiz", () => {
  const { root, outside, cleanup } = setup();
  try {
    mkdirSync(join(root, "src"));
    mkdirSync(join(root, ".ssh"));
    writeFileSync(join(root, "b.txt"), "bb");
    writeFileSync(join(root, "a.txt"), "a");
    writeFileSync(join(root, ".env"), "SEGREDO=1");
    writeFileSync(join(root, "nome\x1bestranho"), "x");
    writeFileSync(join(outside, "s.txt"), "fora");
    symlinkSync(join(outside, "s.txt"), join(root, "link-fora.txt"));
    symlinkSync(join(root, "a.txt"), join(root, "link-dentro.txt"));

    const r = listDir(root, "");
    assert.equal(r.ok, true);
    if (!r.ok) return;
    assert.equal(r.path, "");
    assert.deepEqual(
      r.entries.map((e) => `${e.kind}:${e.name}`),
      ["dir:src", "file:a.txt", "file:b.txt", "file:link-dentro.txt"],
    );
    assert.equal(r.entries.find((e) => e.name === "b.txt")?.size, 2);

    assert.equal(listDir(root, "src").ok, true);
    const sub = listDir(root, "~/src");
    assert.ok(sub.ok && sub.path === "src");
    assert.deepEqual(listDir(root, ".."), { ok: false, status: 403, error: "forbidden_path" });
    assert.deepEqual(listDir(root, "~/.ssh"), { ok: false, status: 403, error: "forbidden_path" });
    assert.deepEqual(listDir(root, "a.txt"), { ok: false, status: 400, error: "not_a_dir" });
  } finally {
    cleanup();
  }
});

test("readText: devolve texto exato e versão; binário, Latin-1, grande, pasta e segredo não abrem", () => {
  const { root, outside, cleanup } = setup();
  try {
    const content = "linha 1\r\nemoji 🚀\tcom tab\r\nsem quebra no fim";
    writeFileSync(join(root, "t.txt"), content);
    writeFileSync(join(root, "bin.dat"), Buffer.from([0x50, 0x00, 0x4b]));
    writeFileSync(join(root, "latin1.txt"), Buffer.from([0x63, 0x61, 0xe7, 0x61])); // "caça" em Latin-1
    writeFileSync(join(root, "grande.txt"), "x".repeat(50));
    writeFileSync(join(outside, "s.txt"), "fora");
    symlinkSync(join(outside, "s.txt"), join(root, "link-fora.txt"));
    mkdirSync(join(root, ".aws"));
    writeFileSync(join(root, ".aws", "credentials"), "k");

    const r = readText(root, "t.txt");
    assert.equal(r.ok, true);
    if (r.ok) {
      assert.equal(r.text, content);
      assert.equal(r.version, v(content));
      assert.equal(r.bytes, Buffer.byteLength(content));
      assert.equal(r.readOnly, false);
    }
    assert.deepEqual(readText(root, "bin.dat"), { ok: false, status: 415, error: "not_text" });
    assert.deepEqual(readText(root, "latin1.txt"), { ok: false, status: 415, error: "not_text" });
    assert.deepEqual(readText(root, "grande.txt", { maxBytes: 10 }), { ok: false, status: 413, error: "file_too_large" });
    assert.deepEqual(readText(root, "link-fora.txt"), { ok: false, status: 403, error: "forbidden_path" });
    assert.deepEqual(readText(root, "~/.aws/credentials"), { ok: false, status: 403, error: "forbidden_path" });
    assert.deepEqual(readText(root, "../fora/s.txt"), { ok: false, status: 403, error: "forbidden_path" });
    assert.deepEqual(readText(root, "nao-existe.txt"), { ok: false, status: 404, error: "not_found" });
    mkdirSync(join(root, "pasta"));
    assert.deepEqual(readText(root, "pasta"), { ok: false, status: 400, error: "not_a_file" });
  } finally {
    cleanup();
  }
});

test("readText: BOM é preservado e .git abre só para leitura", () => {
  const { root, cleanup } = setup();
  try {
    writeFileSync(join(root, "bom.txt"), "\uFEFFoi");
    const r = readText(root, "bom.txt");
    assert.ok(r.ok && r.text === "\uFEFFoi");
    mkdirSync(join(root, "repo", ".git"), { recursive: true });
    writeFileSync(join(root, "repo", ".git", "config"), "[core]\n");
    const g = readText(root, "repo/.git/config");
    assert.ok(g.ok && g.readOnly === true);
  } finally {
    cleanup();
  }
});

test("decodeText: NUL e UTF-8 inválido = binário", () => {
  assert.equal(decodeText(Buffer.from("ok")), "ok");
  assert.equal(decodeText(Buffer.from([0xff, 0xfe])), null);
  assert.equal(decodeText(Buffer.from([0x61, 0x00])), null);
});

test("writeTextAtomic: grava byte a byte, mantém permissão, faz backup 0600 em pasta 0700 e não deixa temporário", () => {
  const { root, backups, cleanup } = setup();
  try {
    const file = join(root, "script.sh");
    writeFileSync(file, "echo velho\n");
    chmodSync(file, 0o755);
    const novo = "#!/bin/zsh\r\necho \"novo\" 🚀\n\tcat <<'EOF'\n$HOME\nEOF";
    const r = writeTextAtomic(root, "script.sh", novo, v("echo velho\n"), { backupDir: backups });
    assert.equal(r.ok, true);
    if (!r.ok) return;
    assert.deepEqual(r.warnings, []);
    assert.equal(r.version, v(novo));
    assert.equal(r.bytes, Buffer.byteLength(novo));
    assert.deepEqual(readFileSync(file), Buffer.from(novo, "utf8"));
    assert.equal(statSync(file).mode & 0o777, 0o755);
    assert.deepEqual(leftovers(root), []);

    assert.equal(statSync(backups).mode & 0o777, 0o700);
    const bak = join(backups, `${r.backup}.bak`);
    assert.equal(readFileSync(bak, "utf8"), "echo velho\n");
    assert.equal(statSync(bak).mode & 0o777, 0o600);
    assert.equal(statSync(join(backups, `${r.backup}.json`)).mode & 0o777, 0o600);
  } finally {
    cleanup();
  }
});

test("writeTextAtomic: symlink interno grava no arquivo real e o link continua link", () => {
  const { root, backups, cleanup } = setup();
  try {
    writeFileSync(join(root, "real.txt"), "a");
    symlinkSync(join(root, "real.txt"), join(root, "atalho.txt"));
    const r = writeTextAtomic(root, "atalho.txt", "b", v("a"), { backupDir: backups });
    assert.ok(r.ok && r.path === "real.txt");
    assert.equal(readFileSync(join(root, "real.txt"), "utf8"), "b");
    assert.equal(readFileSync(join(root, "atalho.txt"), "utf8"), "b");
  } finally {
    cleanup();
  }
});

test("writeTextAtomic: arquivo mudou por fora desde que abriu → 409 e nada é gravado nem fica backup", () => {
  const { root, backups, cleanup } = setup();
  try {
    const file = join(root, "a.txt");
    writeFileSync(file, "versao do agente");
    const r = writeTextAtomic(root, "a.txt", "minha edição", v("versao que abri"), { backupDir: backups });
    assert.deepEqual(r, { ok: false, status: 409, error: "changed", version: v("versao do agente") });
    assert.equal(readFileSync(file, "utf8"), "versao do agente");
    assert.equal(existsSync(backups), false);
    assert.deepEqual(leftovers(root), []);
  } finally {
    cleanup();
  }
});

test("writeTextAtomic: agente grava NA HORA (entre conferir e trocar) → 409, arquivo do agente intacto", () => {
  const { root, backups, cleanup } = setup();
  try {
    const file = join(root, "a.txt");
    writeFileSync(file, "base");
    const r = writeTextAtomic(root, "a.txt", "minha", v("base"), {
      backupDir: backups,
      beforeRename: (t) => writeFileSync(t, "agente na hora"),
    });
    assert.ok(!r.ok && r.status === 409 && r.error === "changed");
    assert.equal(readFileSync(file, "utf8"), "agente na hora");
    assert.deepEqual(readdirSync(backups), [], "backup da tentativa é removido");
    assert.deepEqual(leftovers(root), []);
  } finally {
    cleanup();
  }
});

test("writeTextAtomic: agente troca o arquivo por outro (rename) na hora → 409, troca do agente intacta", () => {
  const { root, backups, cleanup } = setup();
  try {
    const file = join(root, "a.txt");
    writeFileSync(file, "base");
    const r = writeTextAtomic(root, "a.txt", "minha", v("base"), {
      backupDir: backups,
      beforeRename: (t) => {
        unlinkSync(t);
        writeFileSync(t, "base"); // mesmo conteúdo, arquivo novo: ainda assim é outra gravação
      },
    });
    assert.ok(!r.ok && r.status === 409);
    assert.equal(readFileSync(file, "utf8"), "base");
  } finally {
    cleanup();
  }
});

test("writeTextAtomic: arquivo apagado entre abrir e salvar → 404, não recria", () => {
  const { root, backups, cleanup } = setup();
  try {
    writeFileSync(join(root, "a.txt"), "x");
    unlinkSync(join(root, "a.txt"));
    assert.deepEqual(writeTextAtomic(root, "a.txt", "y", v("x"), { backupDir: backups }), {
      ok: false,
      status: 404,
      error: "not_found",
    });
    assert.equal(existsSync(join(root, "a.txt")), false);
  } finally {
    cleanup();
  }
});

test("writeTextAtomic: falha ao gravar remove o temporário e mantém o original", () => {
  const { root, backups, cleanup } = setup();
  try {
    const file = join(root, "a.txt");
    writeFileSync(file, "original");
    const r = writeTextAtomic(root, "a.txt", "novo", v("original"), {
      backupDir: backups,
      beforeRename: () => {
        throw new Error("disco cheio simulado");
      },
    });
    assert.deepEqual(r, { ok: false, status: 500, error: "write_failed" });
    assert.equal(readFileSync(file, "utf8"), "original");
    assert.deepEqual(leftovers(root), []);
  } finally {
    cleanup();
  }
});

test("writeTextAtomic: sem backup possível não sobrescreve (fail-closed)", () => {
  const { root, base, cleanup } = setup();
  try {
    writeFileSync(join(root, "a.txt"), "original");
    const blocker = join(base, "arquivo-no-lugar-da-pasta");
    writeFileSync(blocker, "x");
    const r = writeTextAtomic(root, "a.txt", "novo", v("original"), { backupDir: join(blocker, "sub") });
    assert.deepEqual(r, { ok: false, status: 500, error: "backup_failed" });
    assert.equal(readFileSync(join(root, "a.txt"), "utf8"), "original");
    assert.deepEqual(leftovers(root), []);
  } finally {
    cleanup();
  }
});

test("writeTextAtomic: .git só leitura, segredo e fora da raiz bloqueados, versão malformada e texto grande recusados", () => {
  const { root, backups, cleanup } = setup();
  try {
    mkdirSync(join(root, ".git"));
    writeFileSync(join(root, ".git", "HEAD"), "ref");
    writeFileSync(join(root, ".env"), "A=1");
    writeFileSync(join(root, "a.txt"), "x");
    const o = { backupDir: backups };
    assert.deepEqual(writeTextAtomic(root, ".git/HEAD", "y", v("ref"), o), { ok: false, status: 403, error: "read_only_path" });
    assert.deepEqual(writeTextAtomic(root, ".env", "y", v("A=1"), o), { ok: false, status: 403, error: "forbidden_path" });
    assert.deepEqual(writeTextAtomic(root, "../x", "y", v("x"), o), { ok: false, status: 403, error: "forbidden_path" });
    assert.deepEqual(writeTextAtomic(root, "a.txt", "y", "nao-e-hash", o), { ok: false, status: 400, error: "invalid_request" });
    assert.deepEqual(writeTextAtomic(root, "a.txt", "y".repeat(20), v("x"), { ...o, maxBytes: 10 }), {
      ok: false,
      status: 413,
      error: "file_too_large",
    });
    assert.deepEqual(writeTextAtomic(root, "a.txt", "com\u0000nul", v("x"), o), { ok: false, status: 415, error: "not_text" });
    assert.equal(readFileSync(join(root, "a.txt"), "utf8"), "x");
  } finally {
    cleanup();
  }
});

test("pasta de backup dentro da raiz liberada (e fora da lista de segredos) desliga a gravação", () => {
  const { root, cleanup } = setup();
  try {
    writeFileSync(join(root, "a.txt"), "x");
    assert.equal(isBackupDirSafe(root, join(root, "backups")), false);
    assert.equal(isBackupDirSafe(root, root), false);
    assert.equal(isBackupDirSafe(root, join(root, ".termpad", "backups")), true, ".termpad é bloqueado na API");
    assert.equal(isBackupDirSafe(root, join(root, "..", "fora")), true);
    assert.deepEqual(writeTextAtomic(root, "a.txt", "y", v("x"), { backupDir: join(root, "backups") }), {
      ok: false,
      status: 503,
      error: "backup_unavailable",
    });
    assert.equal(readFileSync(join(root, "a.txt"), "utf8"), "x");
  } finally {
    cleanup();
  }
});

test("pruneBackups: apaga os de mais de 7 dias e guarda só os 20 mais novos por arquivo", () => {
  const { root, backups, cleanup } = setup();
  try {
    writeFileSync(join(root, "a.txt"), "0");
    writeFileSync(join(root, "b.txt"), "b0");
    let t = 1_000_000;
    let cur = "0";
    for (let i = 1; i <= BACKUPS_PER_FILE + 5; i++) {
      const r = writeTextAtomic(root, "a.txt", String(i), v(cur), { backupDir: backups, now: () => t++ });
      assert.ok(r.ok);
      cur = String(i);
    }
    const rb = writeTextAtomic(root, "b.txt", "b1", v("b0"), { backupDir: backups, now: () => t++ });
    assert.ok(rb.ok);
    const count = () => readdirSync(backups).filter((n) => n.endsWith(".bak")).length;
    assert.equal(count(), BACKUPS_PER_FILE + 1);
    pruneBackups(backups, t + BACKUP_MAX_AGE_MS + 10);
    assert.equal(count(), 0);
  } finally {
    cleanup();
  }
});

test("undoLastSave: volta ao conteúdo anterior em vários níveis, só se o arquivo ainda for o que o termpad gravou", () => {
  const { root, backups, cleanup } = setup();
  try {
    const file = join(root, "a.txt");
    writeFileSync(file, "v1");
    const o = { backupDir: backups };
    const s2 = writeTextAtomic(root, "a.txt", "v2", v("v1"), o);
    assert.ok(s2.ok);
    const s3 = writeTextAtomic(root, "a.txt", "v3", v("v2"), o);
    assert.ok(s3.ok);

    const u1 = undoLastSave(root, "a.txt", v("v3"), o);
    assert.ok(u1.ok && u1.version === v("v2"));
    assert.equal(readFileSync(file, "utf8"), "v2");
    const u2 = undoLastSave(root, "a.txt", v("v2"), o);
    assert.ok(u2.ok);
    assert.equal(readFileSync(file, "utf8"), "v1");
    assert.deepEqual(undoLastSave(root, "a.txt", v("v1"), o), { ok: false, status: 404, error: "no_backup" });

    // Mudou por fora depois do salvar: desfazer não passa por cima.
    const s4 = writeTextAtomic(root, "a.txt", "v4", v("v1"), o);
    assert.ok(s4.ok);
    writeFileSync(file, "agente");
    assert.deepEqual(undoLastSave(root, "a.txt", v("v4"), o), { ok: false, status: 409, error: "changed", version: v("agente") });
    assert.equal(readFileSync(file, "utf8"), "agente");
    assert.deepEqual(undoLastSave(root, "a.txt", "x", o), { ok: false, status: 400, error: "invalid_request" });
  } finally {
    cleanup();
  }
});

test("processCwd: lê a saída do lsof, usa argumentos separados e cai em null quando falha", async () => {
  assert.equal(parseLsofCwd("p123\nfcwd\nn/Users/eu/proj\n"), "/Users/eu/proj");
  assert.equal(parseLsofCwd("p123\n"), null);
  let seen: { cmd: string; args: string[] } | null = null;
  // @ts-ignore: execFile falso para o teste.
  const fake = (cmd: string, args: string[], _o: unknown, cb: (e: Error | null, out: string) => void) => {
    seen = { cmd, args };
    cb(null, "p42\nfcwd\nn/tmp/x\n");
  };
  assert.equal(await processCwd(42, "darwin", fake as never), "/tmp/x");
  assert.deepEqual(seen, { cmd: "/usr/sbin/lsof", args: ["-a", "-p", "42", "-d", "cwd", "-Fn"] });
  // @ts-ignore
  const failing = (_c: string, _a: string[], _o: unknown, cb: (e: Error | null, out: string) => void) => cb(new Error("x"), "");
  assert.equal(await processCwd(42, "darwin", failing as never), null);
  assert.equal(await processCwd(undefined, "darwin", fake as never), null);
  assert.equal(await processCwd(-1, "darwin", fake as never), null);
  assert.equal(await processCwd(42, "win32", fake as never), null);
  if (process.platform === "darwin") {
    assert.equal(await processCwd(process.pid, "darwin"), realpathSync(process.cwd()), "lsof de verdade no Mac");
  }
});

