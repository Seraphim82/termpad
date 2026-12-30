/**
 * Parte B (3.0, item 1, fase D): avisos, aprovação e instruções das IAs no Windows
 * (`src/notify-setup.ts`, `src/agents-setup.ts`, `src/claude-hook.ts`) com caminhos com espaço,
 * preservação do Hookify (`python3`), fail-closed, ausência de segredos e preservação de Mac/Linux.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer as createHttpServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, win32 } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  AGY_FRONTMATTER,
  BLOCK_START,
  checkCommand,
  dropBlock,
  instructionsBlock,
  putBlock,
  removeAgents,
  setupAgents,
} from "../src/agents-setup.ts";
import { approvalHookOutput, isSameEntryPath } from "../src/claude-hook.ts";
import {
  addTermpadHooks,
  AGY_HOOK_GROUP,
  agyHooksFile,
  CODEX_HOOK_EVENTS,
  geminiSettingsFile,
  HOOK_EVENTS,
  hookCommand,
  removeNotify,
  removeTermpadHooks,
  SettingsFormatError,
  setupNotify,
  termpadHookCommandFor,
} from "../src/notify-setup.ts";

const projectRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const tempRoot = realpathSync(mkdtempSync(join(tmpdir(), "termpad-hooks-win-")));
after(() => rmSync(tempRoot, { recursive: true, force: true }));

let seq = 0;
function newDir(label = "d"): string {
  const d = join(tempRoot, `${label}${seq++}`);
  mkdirSync(d, { recursive: true });
  return d;
}

/**
 * Simula a regra documentada do `cmd.exe /c` da Microsoft (`cmd /?`):
 * 1) Se há exatamente 2 aspas, sem `&<>()@^|` e com espaço entre elas apontando para um executável, preserva as aspas.
 * 2) Caso contrário, se o 1º caractere é `"`, remove o 1º caractere e a última `"` da linha.
 */
function simulateCmdSlashC(rawAfterSlashC: string): string {
  const s = rawAfterSlashC.trimStart();
  if (!s.startsWith('"')) return s;
  const quoteCount = s.split('"').length - 1;
  if (quoteCount === 2) {
    const firstEnd = s.indexOf('"', 1);
    const inside = s.slice(1, firstEnd);
    if (/\s/.test(inside) && !/[&<>()@^|]/.test(inside)) return s;
  }
  const lastQuote = s.lastIndexOf('"');
  if (lastQuote <= 0) return s.slice(1);
  return s.slice(1, lastQuote) + s.slice(lastQuote + 1);
}

test("hookCommand e termpadHookCommandFor no Windows: comando certo por IA com node.exe e caminhos com espaço", () => {
  const winNode = "C:\\Program Files\\nodejs\\node.exe";
  const winProject = "C:\\Users\\Nome Com Espaço\\Projetos\\termpad";
  const winHook = "C:\\Users\\Nome Com Espaço\\Projetos\\termpad\\src\\claude-hook.ts";
  const cmdFor = termpadHookCommandFor(winProject, winNode, "win32");

  // 1) Claude Code (Git Bash no Windows): aspas duplas em node.exe e no hook, sem aspas simples POSIX que quebrariam cmd.exe.
  const claudeApprove = cmdFor(HOOK_EVENTS.PermissionRequest);
  assert.equal(claudeApprove, `"${winNode}" "${winHook}" approve`);
  assert.equal(cmdFor(HOOK_EVENTS.Stop), `"${winNode}" "${winHook}" stop`);
  assert.equal(cmdFor(HOOK_EVENTS.Notification), `"${winNode}" "${winHook}" waiting`);
  assert.equal(cmdFor(HOOK_EVENTS.UserPromptSubmit), `"${winNode}" "${winHook}" start`);

  // Mesmo se node.exe não tiver espaço (`C:\nodejs\node.exe`), no Git Bash precisa de aspas duplas para não comer `\n`!
  const noSpaceNode = "C:\\nodejs\\node.exe";
  assert.equal(
    termpadHookCommandFor(winProject, noSpaceNode, "win32")("stop"),
    `"${noSpaceNode}" "${winHook}" stop`,
  );

  // 2) Codex: PowerShell `-Command` numa conversa, `cmd.exe /C "<command>"` fora dela. Começar com aspas é erro no PowerShell (visto no
  // Windows real com a 0.180: "hook exited with code 1"), então quem começa é o cmd.exe, pelo caminho completo e sem aspas.
  const codexApprove = cmdFor(CODEX_HOOK_EVENTS.PermissionRequest);
  const cmdExe = `${process.env.SystemRoot ?? "C:\\Windows"}\\System32\\cmd.exe`;
  assert.equal(codexApprove, `${cmdExe} /d /c call "${winNode}" "${winHook}" approve codex`);
  assert.doesNotMatch(codexApprove, /^["&@]/);
  assert.equal(simulateCmdSlashC(`"${codexApprove}"`), codexApprove);

  // 3) agy (`cmd /c` no Windows): funciona TANTO se o agy passar `cmd /c <cmd>` (sem aspas externas, 4 aspas)
  // QUANTO se passar `cmd /c "<cmd>"` (com aspas externas, 6 aspas)!
  const agyCmd = cmdFor("candidate agy");
  assert.ok(agyCmd.includes(`"${winNode}"`), agyCmd);
  assert.ok(agyCmd.includes(`"${winHook}" candidate agy`), agyCmd);
  for (const raw of [agyCmd, `"${agyCmd}"`]) {
    const afterCmd = simulateCmdSlashC(raw);
    assert.ok(
      afterCmd.includes(`"${winNode}" "${winHook}" candidate agy`),
      `cmd /c corrompeu as aspas em (${raw}) -> (${afterCmd})`,
    );
  }

  // 4) Gemini CLI (PowerShell `-Command` no Windows): usa operador `&` e literais protegidos, inclusive com apóstrofo no nome!
  const apoProject = "C:\\Users\\D'Ávila Com Espaço\\termpad";
  const geminiCmd = termpadHookCommandFor(apoProject, "C:\\Program Files (x86)\\nodejs\\node.exe", "win32")("prompt gemini");
  assert.equal(
    geminiCmd,
    "& 'C:\\Program Files (x86)\\nodejs\\node.exe' 'C:\\Users\\D''Ávila Com Espaço\\termpad\\src\\claude-hook.ts' prompt gemini",
  );
});

test("Mac e Linux continuam iguais byte a byte em hookCommand, termpadHookCommandFor e checkCommand", () => {
  for (const platform of ["darwin", "linux"] as const) {
    assert.equal(
      hookCommand("/opt/homebrew/opt/node/bin/node", "/a/src/claude-hook.ts", "stop", platform),
      "/opt/homebrew/opt/node/bin/node /a/src/claude-hook.ts stop",
    );
    assert.equal(
      hookCommand("/n", "/Meus Projetos/it's/claude-hook.ts", "stop", platform),
      `/n '/Meus Projetos/it'\\''s/claude-hook.ts' stop`,
    );
    assert.equal(
      termpadHookCommandFor("/home/ubuntu/termpad", "/home/ubuntu/termpad/runtime/bin/node", platform)("approve codex"),
      "/home/ubuntu/termpad/runtime/bin/node /home/ubuntu/termpad/src/claude-hook.ts approve codex",
    );
    assert.equal(
      checkCommand("/Users/a b/d'agua", "/usr/bin/node", platform),
      "/usr/bin/node '/Users/a b/d'\\''agua/src/git-check.ts'",
    );
  }
});

test("setupNotify e removeNotify no Windows: preservam Hookify (python3) e outros hooks, fazem backup, atualizam caminho e nunca gravam segredos", async () => {
  const home = newDir("home-win");
  const claudeDir = join(home, ".claude");
  const codexDir = join(home, ".codex");
  const agyDir = join(home, ".gemini", "config");
  mkdirSync(claudeDir, { recursive: true });
  mkdirSync(codexDir, { recursive: true });
  mkdirSync(agyDir, { recursive: true });

  const claudeFile = join(claudeDir, "settings.json");
  const codexFile = join(codexDir, "hooks.json");
  const agyFile = agyHooksFile(home);
  const geminiFile = geminiSettingsFile(home);

  // Estado inicial da VM: Hookify usando python3 no Claude Code + configurações existentes nos outros agentes.
  const originalClaude = {
    model: "opus",
    enabledPlugins: { "hookify@claude-plugins-official": true },
    permissions: { allow: ["Bash(git status)"] },
    hooks: {
      PreToolUse: [
        {
          matcher: "*",
          hooks: [{ type: "command", command: "python3 ${CLAUDE_PLUGIN_ROOT}/hooks/pretooluse.py" }],
        },
      ],
      Stop: [
        {
          hooks: [{ type: "command", command: "python3 ${CLAUDE_PLUGIN_ROOT}/hooks/stop.py" }],
        },
      ],
      UserPromptSubmit: [
        {
          hooks: [{ type: "command", command: "python3 ${CLAUDE_PLUGIN_ROOT}/hooks/userpromptsubmit.py" }],
        },
      ],
    },
  };
  const originalCodex = {
    description: "hooks pessoais no Windows",
    hooks: {
      Stop: [{ hooks: [{ type: "command", command: "python C:\\scripts\\aviso.py", timeout: 10 }] }],
    },
  };
  const originalAgy = {
    "ai-memory": {
      enabled: true,
      SessionStart: [{ type: "command", command: "ai-memory hook session-start", timeout: 10 }],
    },
  };
  const originalGemini = {
    security: { auth: { selectedType: "oauth-personal" } },
    hooks: {
      Notification: [{ hooks: [{ type: "command", command: "powershell.exe -File C:\\hooks\\meu.ps1", timeout: 3000 }] }],
    },
  };

  writeFileSync(claudeFile, JSON.stringify(originalClaude, null, 2) + "\n");
  writeFileSync(codexFile, JSON.stringify(originalCodex, null, 2) + "\n");
  writeFileSync(agyFile, JSON.stringify(originalAgy, null, 2) + "\n");
  writeFileSync(geminiFile, JSON.stringify(originalGemini, null, 2) + "\n");

  const winNode = "C:\\Users\\Nome Com Espaço\\AppData\\Local\\termpad\\runtime\\node.exe";
  const winProject1 = "C:\\Users\\Nome Com Espaço\\Projetos\\termpad";
  const winProject2 = "D:\\Pasta Nova Com Espaço\\termpad";
  const secretToken = "tok-super-secreto-windows-999999";
  const secretNotifyKey = "key-notify-secreta-windows-888888";
  const logs: string[] = [];
  let pushedTopics: string[] = [];

  const baseOpts = {
    env: {
      TERMPAD_TOKEN: secretToken,
      TERMPAD_NOTIFY_KEY: secretNotifyKey,
    },
    home,
    nodePath: winNode,
    platform: "win32" as const,
    yes: true,
    log: (l: string) => logs.push(l),
    sendTestPush: async (topic: string) => {
      pushedTopics.push(topic);
      return true;
    },
  };

  // 1) Primeira instalação no Windows.
  await setupNotify({ ...baseOpts, projectDir: winProject1 });
  assert.equal(pushedTopics.length, 1);

  const claudeAfter = JSON.parse(readFileSync(claudeFile, "utf8"));
  assert.deepEqual(claudeAfter.enabledPlugins, originalClaude.enabledPlugins);
  assert.deepEqual(claudeAfter.hooks.PreToolUse, originalClaude.hooks.PreToolUse, "Hookify PreToolUse intocado");
  assert.equal(claudeAfter.hooks.Stop[0].hooks[0].command, "python3 ${CLAUDE_PLUGIN_ROOT}/hooks/stop.py", "Hookify Stop intocado");
  assert.equal(
    claudeAfter.hooks.Stop[1].hooks[0].command,
    `"${winNode}" "${win32.join(winProject1, "src", "claude-hook.ts")}" stop`,
  );
  assert.equal(
    claudeAfter.hooks.PermissionRequest[0].hooks[0].command,
    `"${winNode}" "${win32.join(winProject1, "src", "claude-hook.ts")}" approve`,
  );
  assert.equal(claudeAfter.hooks.PermissionRequest[0].hooks[0].timeout, 100);
  assert.equal(claudeAfter.hooks.UserPromptSubmit.length, 2, "Hookify + termpad no UserPromptSubmit");
  assert.equal(
    claudeAfter.hooks.UserPromptSubmit[0].hooks[0].command,
    "python3 ${CLAUDE_PLUGIN_ROOT}/hooks/userpromptsubmit.py",
  );

  const codexAfter = JSON.parse(readFileSync(codexFile, "utf8"));
  assert.equal(codexAfter.hooks.Stop[0].hooks[0].command, "python C:\\scripts\\aviso.py");
  assert.equal(
    codexAfter.hooks.PermissionRequest[0].hooks[0].command,
    `${process.env.SystemRoot ?? "C:\\Windows"}\\System32\\cmd.exe /d /c call "${winNode}" "${win32.join(winProject1, "src", "claude-hook.ts")}" approve codex`,
  );

  const agyAfter = JSON.parse(readFileSync(agyFile, "utf8"));
  assert.deepEqual(agyAfter["ai-memory"], originalAgy["ai-memory"]);
  assert.equal(
    agyAfter[AGY_HOOK_GROUP].PreToolUse[0].hooks[0].command,
    `@"${winNode}" "${win32.join(winProject1, "src", "claude-hook.ts")}" candidate agy`,
  );

  const geminiAfter = JSON.parse(readFileSync(geminiFile, "utf8"));
  assert.equal(geminiAfter.hooks.Notification[0].hooks[0].command, "powershell.exe -File C:\\hooks\\meu.ps1");
  assert.equal(
    geminiAfter.hooks.Notification[1].hooks[0].command,
    `& '${winNode}' '${win32.join(winProject1, "src", "claude-hook.ts")}' prompt gemini`,
  );

  // Backups criados ao lado de cada um dos 4 arquivos.
  for (const f of [claudeFile, codexFile, agyFile, geminiFile]) {
    const bks = readdirSync(dirname(f)).filter((n) => n.startsWith(`${win32.basename(f)}.termpad-backup-`) || n.includes(".termpad-backup-"));
    assert.ok(bks.length >= 1, `faltou backup para ${f}`);
  }

  // 2) Segunda execução idempotente: não cria backups novos nem duplica entradas.
  const countBackups = (f: string) => readdirSync(dirname(f)).filter((n) => n.includes(".termpad-backup-")).length;
  const beforeCounts = [claudeFile, codexFile, agyFile, geminiFile].map(countBackups);
  await setupNotify({ ...baseOpts, projectDir: winProject1 });
  assert.deepEqual([claudeFile, codexFile, agyFile, geminiFile].map(countBackups), beforeCounts);

  // 3) Projeto mudou de pasta no Windows: atualiza só os nossos hooks, sem duplicar e sem tocar no Hookify.
  await setupNotify({ ...baseOpts, projectDir: winProject2 });
  const claudeMoved = JSON.parse(readFileSync(claudeFile, "utf8"));
  assert.equal(claudeMoved.hooks.Stop.length, 2);
  assert.equal(claudeMoved.hooks.Stop[0].hooks[0].command, "python3 ${CLAUDE_PLUGIN_ROOT}/hooks/stop.py");
  assert.equal(
    claudeMoved.hooks.Stop[1].hooks[0].command,
    `"${winNode}" "${win32.join(winProject2, "src", "claude-hook.ts")}" stop`,
  );

  // 4) Nenhum token ou chave de aviso vazou nos arquivos nem nos logs.
  const everything =
    [claudeFile, codexFile, agyFile, geminiFile].map((f) => readFileSync(f, "utf8")).join("\n") +
    "\n" +
    logs.join("\n");
  assert.ok(!everything.includes(secretToken), "TERMPAD_TOKEN vazou!");
  assert.ok(!everything.includes(secretNotifyKey), "TERMPAD_NOTIFY_KEY vazou!");

  // 5) Remoção: tira só o que é nosso e devolve os 4 arquivos idênticos aos originais (Hookify intacto!).
  await removeNotify(baseOpts);
  assert.deepEqual(JSON.parse(readFileSync(claudeFile, "utf8")), originalClaude);
  assert.deepEqual(JSON.parse(readFileSync(codexFile, "utf8")), originalCodex);
  assert.deepEqual(JSON.parse(readFileSync(agyFile, "utf8")), originalAgy);
  assert.deepEqual(JSON.parse(readFileSync(geminiFile, "utf8")), originalGemini);
  assert.equal(existsSync(join(home, ".termpad", "ntfy-topic")), false);
});

test("agents-setup no Windows: checkCommand com node.exe e espaço, preserva CRLF do usuário e remove limpo", async () => {
  const winNode = "C:\\Program Files\\nodejs\\node.exe";
  const winProject = "C:\\Users\\Nome Com Espaço\\termpad";
  const cmd = checkCommand(winProject, winNode, "win32");
  assert.equal(cmd, '"C:\\Program Files\\nodejs\\node.exe" "C:\\Users\\Nome Com Espaço\\termpad\\src\\git-check.ts"');

  // dropBlock também restaura arquivo cujo editor no Windows converteu todas as quebras para CRLF (\r\n).
  const blockLf = instructionsBlock(cmd);
  const userCrlf = "# Regras pessoais no Windows\r\n\r\nSempre rodar testes.\r\n";
  const withBlockNormalizedToCrlf = putBlock(userCrlf, blockLf).replaceAll("\n", "\r\n").replaceAll("\r\r\n", "\r\n");
  assert.equal(dropBlock(withBlockNormalizedToCrlf), userCrlf);

  const home = newDir("agents-win");
  mkdirSync(join(home, ".claude"), { recursive: true });
  mkdirSync(join(home, ".codex"), { recursive: true });
  mkdirSync(join(home, ".gemini", "config", "rules"), { recursive: true });

  const codexAgents = join(home, ".codex", "AGENTS.md");
  const agyRule = join(home, ".gemini", "config", "rules", "termpad.md");
  writeFileSync(codexAgents, userCrlf);
  // Simula arquivo do agy já existente com frontmatter em CRLF: não pode duplicar o frontmatter.
  writeFileSync(agyRule, AGY_FRONTMATTER.replaceAll("\n", "\r\n") + blockLf.replaceAll("\n", "\r\n"));

  const logs: string[] = [];
  const code = await setupAgents({
    env: { TERMPAD_TOKEN: "segredo-token-agents", TERMPAD_NOTIFY_KEY: "segredo-key-agents" },
    home,
    projectDir: winProject,
    nodePath: winNode,
    platform: "win32",
    yes: true,
    confirm: async () => true,
    log: (l) => logs.push(l),
  });
  assert.equal(code, 0);

  const claudeRule = join(home, ".claude", "rules", "termpad.md");
  for (const f of [claudeRule, codexAgents, agyRule]) {
    const content = readFileSync(f, "utf8");
    assert.ok(content.includes(cmd), `faltou comando Windows em ${f}`);
    assert.ok(!content.includes("segredo-token-agents") && !content.includes("segredo-key-agents"));
  }
  const agyText = readFileSync(agyRule, "utf8");
  assert.equal(agyText.split("trigger: always_on").length - 1, 1, "não pode duplicar frontmatter CRLF do agy");

  // Simula editor do Windows convertendo o AGENTS.md inteiro para CRLF antes do remove.
  writeFileSync(codexAgents, readFileSync(codexAgents, "utf8").replace(/\r?\n/g, "\r\n"));
  assert.ok(readFileSync(codexAgents, "utf8").includes(BLOCK_START));

  const rmCode = await removeAgents({
    env: {},
    home,
    platform: "win32",
    yes: true,
    confirm: async () => true,
    log: (l) => logs.push(l),
  });
  assert.equal(rmCode, 0);
  assert.equal(existsSync(claudeRule), false);
  assert.equal(existsSync(agyRule), false);
  assert.equal(readFileSync(codexAgents, "utf8"), userCrlf);
});

test("claude-hook no Windows: isSameEntryPath (c: vs C:, / vs \\), caminho real com espaço e fail-closed sem resposta", () => {
  const selfWin = "C:\\Users\\Nome Com Espaço\\termpad\\src\\claude-hook.ts";
  assert.equal(isSameEntryPath(selfWin, selfWin, "win32"), true);
  assert.equal(isSameEntryPath(selfWin, "c:\\users\\nome com espaço\\termpad\\src\\claude-hook.ts", "win32"), true);
  assert.equal(isSameEntryPath(selfWin, "C:/Users/Nome Com Espaço/termpad/src/claude-hook.ts", "win32"), true);
  assert.equal(isSameEntryPath(selfWin, "C:\\Users\\Outro\\claude-hook.ts", "win32"), false);
  assert.equal(isSameEntryPath(selfWin, undefined, "win32"), false);

  // Fail-closed em approvalHookOutput: qualquer valor diferente de "allow" ou "deny" devolve "" (nada aprovado!).
  for (const undecided of [undefined, null, "", "none", "expired", "cancelled", "timeout", true, 1, {}]) {
    assert.equal(approvalHookOutput(undecided), "", `jamais pode aprovar: ${JSON.stringify(undecided)}`);
  }

  // Executa o comando gerado em modo win32 num caminho REAL com espaço e acento usando o Node atual (`process.execPath`),
  // provando que o hook roda de verdade e falha fechado (saída vazia, exit 0) quando o termpad não responde.
  const spacedProject = join(newDir("spaced"), "Nome & Espaço");
  mkdirSync(spacedProject, { recursive: true });
  cpSync(join(projectRoot, "src"), join(spacedProject, "src"), { recursive: true });
  cpSync(join(projectRoot, "package.json"), join(spacedProject, "package.json"));

  const cmdFor = termpadHookCommandFor(spacedProject, process.execPath, "win32");
  const approveCmd = cmdFor("approve");
  const hookEnv = {
    PATH: process.env.PATH ?? "",
    ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}),
    // O bash do Mac lê o ~/.bashrc quando a entrada é um soquete (como no spawnSync): pasta vazia, para o da conta não interferir.
    HOME: newDir("casa-vazia"),
    TERMPAD_NOTIFY_URL: "http://127.0.0.1:1/api/notify",
    TERMPAD_NOTIFY_KEY: "chave-efemera",
    TERMPAD_SESSION: "1b4e28ba-2fa1-4d3b-9c3a-0123456789ab",
  };
  const stdinPayload = JSON.stringify({
    hook_event_name: "PermissionRequest",
    tool_name: "Bash",
    tool_input: { command: "rm -rf /importante" },
  });

  if (process.platform === "win32") {
    // No Windows real, testa direto via cmd.exe /C "<comando>" (como o Codex faz) e via cmd.exe /c (como o agy faz)!
    const rCodex = spawnSync("cmd.exe", ["/d", "/s", "/c", `"${cmdFor("approve codex")}"`], {
      input: stdinPayload,
      encoding: "utf8",
      windowsVerbatimArguments: true,
      env: hookEnv,
    });
    assert.equal(rCodex.status, 0, rCodex.stderr);
    assert.equal(rCodex.stdout, "", "sem resposta do termpad = nada aprovado no Windows");

    const rAgy = spawnSync("cmd.exe", ["/c", cmdFor("candidate agy")], {
      input: JSON.stringify({ hookEventName: "PreToolUse", toolCall: { name: "run_command", args: { CommandLine: "dir" } } }),
      encoding: "utf8",
      windowsVerbatimArguments: true, // como o agy de verdade chama (conferido na VM)
      env: hookEnv,
    });
    assert.equal(rAgy.status, 0, rAgy.stderr);
    assert.equal(rAgy.stdout.trim(), "{}");
  } else {
    // No Mac/Linux, testa o comando Windows do Claude Code (`"nodePath" "hookPath" approve`) no `/bin/bash -c`
    // (mesmo parser POSIX do Git Bash do Windows)!
    const rBash = spawnSync("/bin/bash", ["-c", approveCmd], {
      input: stdinPayload,
      encoding: "utf8",
      env: hookEnv,
    });
    assert.equal(rBash.status, 0, rBash.stderr);
    assert.equal(rBash.stdout, "", "sem resposta do termpad = saída vazia (nada aprovado)");
    assert.equal(rBash.stderr, "", "nenhum segredo ou erro impresso no stderr");
  }
});

test("setupNotify e removeNotify no Windows: recusa confirmação não altera nada; JSON quebrado lança SettingsFormatError sem tocar no arquivo", async () => {
  const home = newDir("guard-win");
  const claudeDir = join(home, ".claude");
  mkdirSync(claudeDir, { recursive: true });
  const claudeFile = join(claudeDir, "settings.json");
  const before = JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: "command", command: "python3 hookify.py" }] }] } }, null, 2) + "\n";
  writeFileSync(claudeFile, before);

  let asked = 0;
  await setupNotify({
    home,
    projectDir: "C:\\Users\\Nome Com Espaço\\termpad",
    nodePath: "C:\\Program Files\\nodejs\\node.exe",
    platform: "win32",
    yes: false,
    confirm: async () => {
      asked++;
      return false;
    },
    log: () => {},
    sendTestPush: async () => true,
  });
  assert.equal(asked, 1);
  assert.equal(readFileSync(claudeFile, "utf8"), before);
  assert.equal(readdirSync(claudeDir).some((n) => n.includes(".termpad-backup-")), false);

  // JSON corrompido: recusa mexer.
  const broken = "{ json quebrado";
  writeFileSync(claudeFile, broken);
  await assert.rejects(
    () =>
      setupNotify({
        home,
        projectDir: "C:\\Users\\Nome Com Espaço\\termpad",
        nodePath: "C:\\Program Files\\nodejs\\node.exe",
        platform: "win32",
        yes: true,
        log: () => {},
        sendTestPush: async () => true,
      }),
    SettingsFormatError,
  );
  assert.equal(readFileSync(claudeFile, "utf8"), broken);
});

test("claude-hook em caminho com espaço: allow, deny e fail-closed (500 / none) contra servidor HTTP local", async () => {
  const spacedProject = join(newDir("http-spaced"), "Pasta Com Espaço");
  mkdirSync(spacedProject, { recursive: true });
  cpSync(join(projectRoot, "src"), join(spacedProject, "src"), { recursive: true });
  cpSync(join(projectRoot, "package.json"), join(spacedProject, "package.json"));
  const hookScript = join(spacedProject, "src", "claude-hook.ts");

  let nextStatus = 200;
  let nextBody = JSON.stringify({ decision: "allow" });
  const srv = createHttpServer((req, res) => {
    req.resume();
    req.on("end", () => {
      res.writeHead(nextStatus, { "Content-Type": "application/json" }).end(nextBody);
    });
  });
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
  after(() => srv.close());
  const port = (srv.address() as AddressInfo).port;

  const runApprove = () =>
    new Promise<{ status: number | null; stdout: string; stderr: string }>((resolve) => {
      const child = spawn(process.execPath, [hookScript, "approve", "codex"], {
        stdio: ["pipe", "pipe", "pipe"],
        env: {
          PATH: process.env.PATH ?? "",
          TERMPAD_NOTIFY_URL: `http://127.0.0.1:${port}/api/notify`,
          TERMPAD_NOTIFY_KEY: "chave-nao-pode-sair",
          TERMPAD_SESSION: "1b4e28ba-2fa1-4d3b-9c3a-0123456789ab",
        },
      });
      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (c) => (stdout += c));
      child.stderr.on("data", (c) => (stderr += c));
      child.stdin.end(JSON.stringify({ hook_event_name: "PermissionRequest", tool_name: "Bash", tool_input: { command: "git status" } }));
      child.on("close", (status) => resolve({ status, stdout, stderr }));
    });

  const allowed = await runApprove();
  assert.equal(allowed.status, 0);
  assert.deepEqual(JSON.parse(allowed.stdout), {
    hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "allow" } },
  });
  assert.ok(!allowed.stdout.includes("chave-nao-pode-sair") && !allowed.stderr.includes("chave-nao-pode-sair"));

  nextBody = JSON.stringify({ decision: "deny" });
  const denied = await runApprove();
  assert.equal(denied.status, 0);
  assert.equal(JSON.parse(denied.stdout).hookSpecificOutput.decision.behavior, "deny");

  // Sem decisão ("none" = expirou no iPad) ou erro 500: saída vazia = nada aprovado!
  nextBody = JSON.stringify({ decision: "none" });
  assert.equal((await runApprove()).stdout, "");
  nextStatus = 500;
  nextBody = "erro interno";
  assert.equal((await runApprove()).stdout, "");
});


/** Tudo o que o PowerShell e o `cmd` interpretariam, num nome de pasta que o Windows aceita. */
const ODD = "Ana$HOME $(exit 7) %TEMP% a`b & c^d 'e'";

test("Codex no Windows: caminho com $, crase, % e & vai codificado, é reconhecido e sai na remoção", () => {
  const command = hookCommand("C:\\n\\node.exe", `C:\\${ODD}\\src\\claude-hook.ts`, "approve codex", "win32");
  assert.match(command, /powershell\.exe -NoLogo -NoProfile -NonInteractive -EncodedCommand [A-Za-z0-9+/=]+$/);
  assert.equal(Buffer.from(command.split(" ").at(-1)!, "base64").toString("utf16le"),
    `<#claude-hook.ts#>& 'C:\\n\\node.exe' 'C:\\${ODD.replaceAll("'", "''")}\\src\\claude-hook.ts' approve codex; exit $LASTEXITCODE`);
  const once = addTermpadHooks({}, () => command, { PermissionRequest: "approve codex" });
  assert.equal(addTermpadHooks(once.settings, () => command, { PermissionRequest: "approve codex" }).changed, false, "não duplica");
  assert.ok(!JSON.stringify(removeTermpadHooks(once.settings).settings).includes("EncodedCommand"));
});

test("Windows de verdade: o comando do Codex chega ao hook pelo PowerShell e pelo cmd, com caminho comum ou estranho", { skip: process.platform !== "win32" }, () => {
  const ps = win32.join(process.env.SystemRoot!, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  for (const name of ["Pasta Comum", ODD]) {
    const dir = join(newDir("codex-real"), name);
    mkdirSync(dir, { recursive: true });
    const hook = join(dir, "claude-hook.ts");
    writeFileSync(hook, 'let d = ""; process.stdin.on("data", (c) => (d += c)).on("end", () => console.log(JSON.stringify([process.argv.slice(2), d.trim()])));');
    const command = hookCommand(process.execPath, hook, "approve codex", "win32");
    const runs = {
      powershell: spawnSync(ps, ["-NoProfile", "-Command", command], { input: '{"a":"ção"}', encoding: "utf8" }),
      cmd: spawnSync("cmd.exe", ["/d", "/s", "/c", `"${command}"`], { input: '{"a":"ção"}', encoding: "utf8", windowsVerbatimArguments: true }),
    };
    for (const [shell, r] of Object.entries(runs)) {
      assert.equal(r.status, 0, `${shell} ${name}: ${r.stderr}`);
      assert.deepEqual(JSON.parse(r.stdout), [["approve", "codex"], '{"a":"ção"}'], `${shell} ${name}`);
    }
  }
});
