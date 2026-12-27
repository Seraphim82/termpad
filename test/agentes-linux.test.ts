/**
 * Preparo dos agentes no Linux (item 3 da 2.5): confere os quatro comandos
 * (`notify:setup`, `agents:setup`, `codex:setup`, `blocks:setup`) e seus `:remove`
 * em HOME temporário, com bash e zsh, e no cenário de pacote sem `npm`, `node` nem `git` no PATH.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { AGY_HOOK_GROUP, agyHooksFile, hasAgyInstall, termpadHookCommandFor } from "../src/notify-setup.ts";
import { checkCommand } from "../src/agents-setup.ts";
import { bashProfileLoadsRc, bashrcPath, blocksShellFor, removeBlocksCli, setupBlocks, zshrcPath } from "../src/blocks-setup.ts";
import { removeCodexShell, setupCodexShell } from "../src/codex-setup.ts";
import { stableNodePath } from "../src/launchd.ts";

const root = fileURLToPath(new URL("..", import.meta.url));

/**
 * Monta um pacote simulado (`termpad`, `package.json`, `src/`, `shell/`, `runtime/bin/node`)
 * e um PATH mínimo sem `node`, `npm` nem `git` no sistema.
 */
function fakeLinuxPackage() {
  const box = realpathSync(mkdtempSync(join(tmpdir(), "termpad-agentes-linux-")));
  const home = join(box, "home");
  const pkg = join(box, "pkg");
  const minBin = join(box, "bin");
  mkdirSync(home, { recursive: true });
  mkdirSync(join(pkg, "runtime", "bin"), { recursive: true });
  mkdirSync(minBin, { recursive: true });

  // Copia `termpad`, `package.json`, `src/` e `shell/` como num pacote real, com Node só em `runtime/bin/node`.
  copyFileSync(join(root, "termpad"), join(pkg, "termpad"));
  chmodSync(join(pkg, "termpad"), 0o755);
  copyFileSync(join(root, "package.json"), join(pkg, "package.json"));
  cpSync(join(root, "src"), join(pkg, "src"), { recursive: true });
  cpSync(join(root, "shell"), join(pkg, "shell"), { recursive: true });
  symlinkSync(join(root, "node_modules"), join(pkg, "node_modules"));
  symlinkSync(process.execPath, join(pkg, "runtime", "bin", "node"));

  // Só os utilitários POSIX usados pelo wrapper `termpad` e por `termpad-codex.sh` (sem node, npm nem git).
  for (const tool of ["sh", "dirname", "readlink", "pwd", "grep"]) {
    const found = ["/bin", "/usr/bin"].map((d) => join(d, tool)).find((p) => existsSync(p));
    if (found) symlinkSync(found, join(minBin, tool));
  }

  const runCli = (args: string[], extraEnv: Record<string, string> = {}) =>
    spawnSync(join(pkg, "termpad"), args, {
      encoding: "utf8",
      env: {
        HOME: home,
        PATH: minBin,
        TERMPAD_NTFY_URL: "https://127.0.0.1:1",
        ...extraEnv,
      },
    });

  return {
    box,
    home,
    pkg,
    minBin,
    bundledNode: join(pkg, "runtime", "bin", "node"),
    runCli,
    cleanup: () => rmSync(box, { recursive: true, force: true }),
  };
}

test("hasAgyInstall: detecta agy também quando só existe ~/.gemini/antigravity-cli", () => {
  const home = mkdtempSync(join(tmpdir(), "termpad-agy-detect-"));
  try {
    assert.equal(hasAgyInstall(home), false);
    mkdirSync(join(home, ".gemini", "antigravity-cli"), { recursive: true });
    assert.equal(hasAgyInstall(home), true);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("bashProfileLoadsRc: .profile inválido (não-UTF-8 ou pasta) devolve false sem derrubar setupBlocks/setupCodexShell", async () => {
  const home = mkdtempSync(join(tmpdir(), "termpad-bad-profile-"));
  try {
    writeFileSync(join(home, ".profile"), Buffer.from([0xff, 0xfe, 0x00]));
    assert.equal(bashProfileLoadsRc(home), false);

    const logs: string[] = [];
    const opts = {
      env: {},
      home,
      projectDir: root,
      shell: "bash" as const,
      yes: true,
      confirm: async () => true,
      log: (l: string) => logs.push(l),
    };
    assert.equal(await setupBlocks(opts), 0);
    assert.equal(await setupCodexShell(opts), 0);
    assert.ok(logs.some((l) => l.includes("não carrega o ~/.bashrc")));
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("pacote sem node/npm/git no PATH: notify:setup e notify:remove funcionam com arquivos ausentes, sem duplicar e usando runtime/bin/node", () => {
  const env = fakeLinuxPackage();
  try {
    const codexDir = join(env.home, "codex-custom");
    mkdirSync(codexDir, { recursive: true });
    mkdirSync(join(env.home, ".gemini", "antigravity-cli"), { recursive: true });

    // Primeira execução: ~/.claude ainda não existe; Codex e agy sem hooks.json.
    const r1 = env.runCli(["notify:setup", "--yes"], { CODEX_HOME: codexDir });
    assert.equal(r1.status, 0, r1.stdout + r1.stderr);

    const claudeSettings = join(env.home, ".claude", "settings.json");
    const codexHooks = join(codexDir, "hooks.json");
    const agyHooks = agyHooksFile(env.home);
    const topicFile = join(env.home, ".termpad", "ntfy-topic");

    for (const f of [claudeSettings, codexHooks, agyHooks, topicFile]) {
      assert.ok(existsSync(f), `deveria existir: ${f}`);
    }

    const claudeJson = JSON.parse(readFileSync(claudeSettings, "utf8")) as { hooks: Record<string, Array<{ hooks: Array<{ command: string }> }>> };
    const codexJson = JSON.parse(readFileSync(codexHooks, "utf8")) as { hooks: Record<string, Array<{ hooks: Array<{ command: string }> }>> };
    const agyJson = JSON.parse(readFileSync(agyHooks, "utf8")) as Record<string, { PreToolUse: Array<{ hooks: Array<{ command: string }> }> }>;

    assert.equal(Object.keys(claudeJson.hooks).length, 4);
    assert.equal(Object.keys(codexJson.hooks).length, 3);
    assert.ok(agyJson[AGY_HOOK_GROUP]);

    // Todos os comandos gravados usam caminho absoluto do Node (sem depender de `node` no PATH) e o hook do pacote.
    const expectedNode = stableNodePath(process.execPath);
    for (const cmd of [
      claudeJson.hooks.Stop![0]!.hooks[0]!.command,
      codexJson.hooks.Stop![0]!.hooks[0]!.command,
      agyJson[AGY_HOOK_GROUP]!.PreToolUse[0]!.hooks[0]!.command,
    ]) {
      assert.ok(cmd.startsWith(expectedNode), `esperava caminho absoluto do Node em: ${cmd}`);
      assert.ok(cmd.includes(join(env.pkg, "src", "claude-hook.ts")), `esperava hook do pacote em: ${cmd}`);
    }

    // Segunda execução: idempotente, sem duplicar entradas.
    const beforeClaude = readFileSync(claudeSettings, "utf8");
    const beforeCodex = readFileSync(codexHooks, "utf8");
    const beforeAgy = readFileSync(agyHooks, "utf8");
    const r2 = env.runCli(["notify:setup", "--yes"], { CODEX_HOME: codexDir });
    assert.equal(r2.status, 0, r2.stdout + r2.stderr);
    assert.equal(readFileSync(claudeSettings, "utf8"), beforeClaude);
    assert.equal(readFileSync(codexHooks, "utf8"), beforeCodex);
    assert.equal(readFileSync(agyHooks, "utf8"), beforeAgy);

    // Remover tira os hooks dos três agentes e apaga o canal do ntfy.
    const r3 = env.runCli(["notify:remove", "--yes"], { CODEX_HOME: codexDir });
    assert.equal(r3.status, 0, r3.stdout + r3.stderr);
    assert.deepEqual(JSON.parse(readFileSync(claudeSettings, "utf8")), {});
    assert.deepEqual(JSON.parse(readFileSync(codexHooks, "utf8")), {});
    assert.deepEqual(JSON.parse(readFileSync(agyHooks, "utf8")), {});
    assert.equal(existsSync(topicFile), false);
  } finally {
    env.cleanup();
  }
});

test("pacote sem node/npm/git no PATH: agents:setup e agents:remove criam, não duplicam e devolvem arquivos como estavam", () => {
  const env = fakeLinuxPackage();
  try {
    const claudeDir = join(env.home, "claude-custom");
    const codexDir = join(env.home, "codex-custom");
    mkdirSync(claudeDir, { recursive: true });
    mkdirSync(codexDir, { recursive: true });
    mkdirSync(join(env.home, ".gemini", "antigravity-cli"), { recursive: true });

    const codexAgents = join(codexDir, "AGENTS.md");
    const originalUserText = "# Minhas regras no Linux\nSempre rodar os testes.\n";
    writeFileSync(codexAgents, originalUserText);

    const extra = { CLAUDE_CONFIG_DIR: claudeDir, CODEX_HOME: codexDir };
    const r1 = env.runCli(["agents:setup", "--yes"], extra);
    assert.equal(r1.status, 0, r1.stdout + r1.stderr);

    const claudeRule = join(claudeDir, "rules", "termpad.md");
    const agyRule = join(env.home, ".gemini", "config", "rules", "termpad.md");
    const expectedNode = stableNodePath(process.execPath);
    for (const f of [claudeRule, codexAgents, agyRule]) {
      const content = readFileSync(f, "utf8");
      assert.ok(content.includes(expectedNode), `deveria usar caminho absoluto do Node em ${f}`);
      assert.ok(content.includes(join(env.pkg, "src", "git-check.ts")), `deveria apontar para git-check.ts em ${f}`);
    }

    // Rodar duas vezes não duplica o bloco nem muda o conteúdo.
    const snapClaude = readFileSync(claudeRule, "utf8");
    const snapCodex = readFileSync(codexAgents, "utf8");
    const snapAgy = readFileSync(agyRule, "utf8");
    const r2 = env.runCli(["agents:setup", "--yes"], extra);
    assert.equal(r2.status, 0, r2.stdout + r2.stderr);
    assert.equal(readFileSync(claudeRule, "utf8"), snapClaude);
    assert.equal(readFileSync(codexAgents, "utf8"), snapCodex);
    assert.equal(readFileSync(agyRule, "utf8"), snapAgy);

    // Remover apaga os arquivos próprios do termpad e devolve o AGENTS.md original intacto.
    const r3 = env.runCli(["agents:remove", "--yes"], extra);
    assert.equal(r3.status, 0, r3.stdout + r3.stderr);
    assert.equal(existsSync(claudeRule), false);
    assert.equal(existsSync(agyRule), false);
    assert.equal(readFileSync(codexAgents, "utf8"), originalUserText);
  } finally {
    env.cleanup();
  }
});

test("Linux bash e zsh: blocks:setup e codex:setup criam arquivo ausente, não duplicam e remove restaura original", async () => {
  for (const shellBin of ["/bin/bash", "/usr/bin/zsh"] as const) {
    const shell = blocksShellFor(shellBin, "linux");
    const home = mkdtempSync(join(tmpdir(), `termpad-${shell}-`));
    const zdot = join(home, "zdot");
    try {
      const env = shell === "zsh" ? { ZDOTDIR: zdot } : {};
      const rcFile = shell === "bash" ? bashrcPath(home) : zshrcPath(env, home);
      const opts = {
        env,
        home,
        projectDir: root,
        shell,
        yes: true,
        confirm: async () => true,
        log: () => {},
      };

      // 1) Arquivo ainda não existe: ambos criam com 0600, não duplicam e remove limpa.
      assert.equal(existsSync(rcFile), false);
      assert.equal(await setupBlocks(opts), 0);
      assert.equal(statSync(rcFile).mode & 0o777, 0o600);
      const afterBlocks1 = readFileSync(rcFile, "utf8");
      assert.equal(await setupBlocks(opts), 0);
      assert.equal(readFileSync(rcFile, "utf8"), afterBlocks1, `${shell}: blocks não duplica`);

      assert.equal(await setupCodexShell(opts), 0);
      const afterBoth = readFileSync(rcFile, "utf8");
      assert.equal(await setupCodexShell(opts), 0);
      assert.equal(readFileSync(rcFile, "utf8"), afterBoth, `${shell}: codex não duplica`);

      assert.equal(await removeBlocksCli({ env, home, yes: true, confirm: async () => true, log: () => {} }), 0);
      assert.equal(await removeCodexShell({ env, home, yes: true, confirm: async () => true, log: () => {} }), 0);
      assert.equal(readFileSync(rcFile, "utf8"), "");

      // 2) Arquivo já existente: conteúdo original preservado byte a byte após remover.
      const original = `# rc do usuario (${shell})\nexport EDITOR=nano\n`;
      writeFileSync(rcFile, original);
      assert.equal(await setupBlocks(opts), 0);
      assert.equal(await setupCodexShell(opts), 0);
      assert.equal(await removeBlocksCli({ env, home, yes: true, confirm: async () => true, log: () => {} }), 0);
      assert.equal(await removeCodexShell({ env, home, yes: true, confirm: async () => true, log: () => {} }), 0);
      assert.equal(readFileSync(rcFile, "utf8"), original);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  }
});

test("pacote sem node/npm/git no PATH: blocks:setup e codex:setup via binário termpad", () => {
  const env = fakeLinuxPackage();
  try {
    const zdot = join(env.home, "zdot");
    const extra = { ZDOTDIR: zdot, TERMPAD_SHELL: "/bin/zsh" };
    assert.equal(env.runCli(["blocks:setup", "--yes"], extra).status, 0);
    assert.equal(env.runCli(["codex:setup", "--yes"], extra).status, 0);
    const zshrc = readFileSync(join(zdot, ".zshrc"), "utf8");
    assert.ok(zshrc.includes(join(env.pkg, "shell", "termpad-blocks.zsh")));
    assert.ok(zshrc.includes(join(env.pkg, "shell", "termpad-codex.sh")));

    assert.equal(env.runCli(["blocks:remove", "--yes"], extra).status, 0);
    assert.equal(env.runCli(["codex:remove", "--yes"], extra).status, 0);
    assert.equal(readFileSync(join(zdot, ".zshrc"), "utf8"), "");
  } finally {
    env.cleanup();
  }
});

test("shell/termpad-codex.sh roda em bash e zsh sem node, npm nem git no PATH", () => {
  const box = mkdtempSync(join(tmpdir(), "termpad-codex-sh-"));
  const bin = join(box, "bin");
  const home = join(box, "home");
  mkdirSync(bin, { recursive: true });
  mkdirSync(home, { recursive: true });
  try {
    for (const tool of ["grep"]) {
      const found = ["/bin", "/usr/bin"].map((d) => join(d, tool)).find((p) => existsSync(p));
      if (found) symlinkSync(found, join(bin, tool));
    }
    writeFileSync(
      join(bin, "codex"),
      '#!/bin/sh\nif [ "$1" = "--help" ]; then echo "--no-daemon"; else printf "%s|" "$@"; fi\n',
    );
    chmodSync(join(bin, "codex"), 0o755);

    const script = join(root, "shell", "termpad-codex.sh");
    for (const sh of ["/bin/bash", "/bin/zsh"]) {
      if (!existsSync(sh)) continue;
      const r = spawnSync(sh, ["-c", `source "${script}" && codex oi`], {
        encoding: "utf8",
        env: {
          HOME: home,
          PATH: bin,
          TERMPAD: "1",
          TERMPAD_SESSION: "00000000-0000-4000-8000-000000000001",
        },
      });
      assert.equal(r.status, 0, `${sh}: ${r.stderr}`);
      assert.equal(r.stdout, "--no-daemon|-c|approvals_reviewer=user|oi|", sh);
    }
  } finally {
    rmSync(box, { recursive: true, force: true });
  }
});

test("stableNodePath e comandos gerados preservam ~/termpad/runtime/bin/node do pacote Linux", () => {
  const linuxPkg = "/home/ubuntu/termpad";
  const linuxNode = `${linuxPkg}/runtime/bin/node`;
  assert.equal(stableNodePath(linuxNode), linuxNode);
  assert.equal(termpadHookCommandFor(linuxPkg, linuxNode)("stop"), `${linuxNode} ${linuxPkg}/src/claude-hook.ts stop`);
  assert.equal(checkCommand(linuxPkg, linuxNode), `${linuxNode} ${linuxPkg}/src/git-check.ts`);
});

test("os 4 comandos de setup, o hook e shell/ não dependem de ferramentas exclusivas do macOS", () => {
  const files = [
    "src/notify-setup.ts",
    "src/agents-setup.ts",
    "src/codex-setup.ts",
    "src/blocks-setup.ts",
    "src/claude-hook.ts",
    "shell/termpad-blocks.bash",
    "shell/termpad-blocks.zsh",
    "shell/termpad-codex.sh",
  ];
  const macOnly = /\b(pbcopy|pbpaste|osascript|launchctl|caffeinate)\b|\/opt\/homebrew|\bsed\s+-i\s+''|\bstat\s+-f\b/;
  for (const rel of files) {
    const content = readFileSync(join(root, rel), "utf8");
    assert.doesNotMatch(content, macOnly, `${rel} não deve depender de comando exclusivo do macOS`);
  }
});
