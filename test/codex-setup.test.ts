/**
 * O `codex` das abas do termpad: shell/termpad-codex.sh em zsh e bash de verdade, com um codex falso
 * que só mostra os argumentos, e a instalação do bloco. Sempre em pasta temporária, nunca no HOME real.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { CODEX_MARKS, codexBlock, codexBlockInstalled, codexScript, removeCodexShell, setupCodexShell } from "../src/codex-setup.ts";
import { buildUninstallPlan } from "../src/uninstall.ts";

const projectDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const dirs: string[] = [];
after(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

const SHELLS = ["/bin/zsh", "/bin/bash"].filter((s) => existsSync(s));
const TAB = { TERMPAD: "1", TERMPAD_SESSION: "s" };
const FULL = ["--no-daemon", "-c", "approvals_reviewer=user"];

function makeHome(opts: { old?: boolean; config?: string } = {}): string {
  const home = mkdtempSync(join(tmpdir(), "termpad-codex-"));
  dirs.push(home);
  mkdirSync(join(home, "bin"));
  mkdirSync(join(home, ".codex"));
  if (opts.config) writeFileSync(join(home, ".codex", "config.toml"), opts.config);
  const fake = join(home, "bin", "codex");
  writeFileSync(
    fake,
    `#!/bin/sh\nif [ "$*" = --help ]; then echo "Usage: codex ${opts.old ? "" : "--no-daemon"}"; exit 0; fi\nfor a in "$@"; do printf '<%s>' "$a"; done\nexit 7\n`,
  );
  chmodSync(fake, 0o755);
  return home;
}

/** Roda uma linha no shell com o bloco do .zshrc carregado; devolve os argumentos que o codex recebeu. */
function run(shell: string, home: string, line: string, env: Record<string, string> = TAB, before = "") {
  const script = `${before}\n${codexBlock(codexScript(projectDir))}\n${line}\n`;
  const file = join(home, "linha.sh");
  writeFileSync(file, script);
  const r = spawnSync(shell, shell.endsWith("zsh") ? ["-f", file] : ["--norc", file], {
    encoding: "utf8",
    env: { HOME: home, PATH: `${join(home, "bin")}:/usr/bin:/bin`, ...env },
  });
  return { args: [...r.stdout.matchAll(/<([^>]*)>/g)].map((m) => m[1]), code: r.status, err: r.stderr };
}

for (const shell of SHELLS) {
  const name = shell.split("/").pop();

  test(`${name}: na aba do termpad, codex abre sem o processo de fundo e com o usuário respondendo`, () => {
    const home = makeHome();
    assert.deepEqual(run(shell, home, "codex"), { args: FULL, code: 7, err: "" });
    assert.deepEqual(run(shell, home, `codex "arrume o  erro" -m x`).args, [...FULL, "arrume o  erro", "-m", "x"]);
    assert.deepEqual(run(shell, home, "codex resume --last").args, [...FULL, "resume", "--last"]);
  });

  test(`${name}: fora do termpad, e sem a sessão da aba, nada muda`, () => {
    const home = makeHome();
    assert.deepEqual(run(shell, home, "codex oi", {}).args, ["oi"]);
    assert.deepEqual(run(shell, home, "codex oi", { TERMPAD: "1" }).args, ["oi"]);
  });

  test(`${name}: subcomandos que não abrem conversa vão como estão`, () => {
    const home = makeHome();
    for (const cmd of ["exec oi", "login status", "app-server daemon stop", "agents", "--version", "update"]) {
      assert.deepEqual(run(shell, home, `codex ${cmd}`).args, cmd.split(" "));
    }
  });

  test(`${name}: a escolha do usuário vence (linha de comando e config.toml)`, () => {
    const home = makeHome();
    assert.deepEqual(run(shell, home, "codex --no-daemon").args, ["-c", "approvals_reviewer=user", "--no-daemon"]);
    assert.deepEqual(run(shell, home, "codex --remote unix://").args, ["-c", "approvals_reviewer=user", "--remote", "unix://"]);
    assert.deepEqual(run(shell, home, "codex -c approvals_reviewer=auto_review").args, ["--no-daemon", "-c", "approvals_reviewer=auto_review"]);
    assert.deepEqual(run(shell, home, "codex --approve-for-me").args, ["--no-daemon", "--approve-for-me"]);
    // Depois de `--` é texto do pedido, não opção.
    assert.deepEqual(run(shell, home, "codex -- --no-daemon").args, [...FULL, "--", "--no-daemon"]);
    const set = makeHome({ config: 'model = "x"\napprovals_reviewer = "auto_review"\n' });
    assert.deepEqual(run(shell, set, "codex").args, ["--no-daemon"]);
    const commented = makeHome({ config: '# approvals_reviewer = "auto_review"\n' });
    assert.deepEqual(run(shell, commented, "codex").args, FULL);
  });

  test(`${name}: Codex antigo, sem a opção, abre como antes`, () => {
    assert.deepEqual(run(shell, makeHome({ old: true }), "codex oi").args, ["oi"]);
  });

  test(`${name}: função codex do usuário fica; alias não dá erro`, () => {
    const home = makeHome();
    assert.deepEqual(run(shell, home, "codex", TAB, "codex() { command codex meu; }").args, ["meu"]);
    const alias = shell.endsWith("zsh") ? "alias codex='codex -m x'" : "shopt -s expand_aliases\nalias codex='codex -m x'";
    assert.deepEqual(run(shell, home, "codex oi", TAB, alias), { args: [...FULL, "-m", "x", "oi"], code: 7, err: "" });
  });
}

test("setup e remove: bloco no fim, backup, sem repetir, e o arquivo volta ao que era", async () => {
  const home = makeHome();
  const file = join(home, ".zshrc");
  const original = "export A=1\n";
  writeFileSync(file, original);
  const log: string[] = [];
  const o = { env: {}, home, projectDir, yes: true, confirm: async () => false, log: (l: string) => void log.push(l) };
  assert.equal(await setupCodexShell({ ...o, yes: false }, "darwin"), 0);
  assert.equal(readFileSync(file, "utf8"), original, "sem confirmar, nada muda");
  assert.equal(await setupCodexShell(o, "darwin"), 0);
  const once = readFileSync(file, "utf8");
  assert.ok(once.startsWith(original) && once.includes(CODEX_MARKS.start) && codexBlockInstalled(file));
  assert.equal(await setupCodexShell(o, "darwin"), 0);
  assert.equal(readFileSync(file, "utf8"), once);
  assert.equal(readdirSync(home).filter((f) => f.startsWith(".zshrc.")).length, 1, "um backup só");
  assert.equal(await removeCodexShell(o), 0);
  assert.equal(readFileSync(file, "utf8"), original);
  assert.equal(await removeCodexShell(o), 0);
});

test("setup no bash vai para o .bashrc; marcador quebrado não é regravado", async () => {
  const home = makeHome();
  const o = { env: {}, home, projectDir, yes: true, confirm: async () => true, log: () => {} };
  assert.equal(await setupCodexShell({ ...o, shell: "bash" }, "linux"), 0);
  assert.ok(codexBlockInstalled(join(home, ".bashrc")));
  const broken = `x\n${CODEX_MARKS.start}\n`;
  writeFileSync(join(home, ".zshrc"), broken);
  assert.equal(await setupCodexShell(o, "darwin"), 1);
  assert.equal(readFileSync(join(home, ".zshrc"), "utf8"), broken);
});

test("desinstalador inclui o ajuste do Codex só quando ele existe", () => {
  const base = { isMac: true, hasServicePlist: false, tailscaleServeUrl: null, hooksInstalled: false, stateDirExists: true };
  assert.deepEqual(buildUninstallPlan({ ...base, codexShellInstalled: true }), ["codex", "state"]);
  assert.deepEqual(buildUninstallPlan(base), ["state"]);
});

test("codex:setup no Windows não mexe em arquivo: as abas já abrem com o ajuste", async () => {
  const home = mkdtempSync(join(tmpdir(), "tp-codex-win-"));
  try {
    const lines: string[] = [];
    const code = await setupCodexShell({ env: {}, home, projectDir: home, yes: true, confirm: async () => assert.fail("não pergunta"), log: (l) => lines.push(l) }, "win32");
    assert.equal(code, 0);
    assert.match(lines.join(" "), /No Windows não precisa/);
    assert.deepEqual(readdirSync(home), []);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
