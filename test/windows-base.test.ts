/** Base do Windows (roteiro 3.0, item 1, fase A): shell, PATH, caminhos e textos. Roda em qualquer sistema. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
// @ts-expect-error módulo JS puro do navegador, sem tipos
import { restoredTabName } from "../public/workspaces.js";
import { loadConfig, shellTabName } from "../src/config.ts";
import { isProtectedFile } from "../src/git-check.ts";
import { fixSpawnHelpers } from "../src/postinstall.ts";
import { shellEnv } from "../src/pty.ts";
import { isBlockedRelative, isUnsafeWindowsPath } from "../src/safe-path.ts";
import { applyHostName } from "../src/static.ts";
import { hookCommand } from "../src/notify-setup.ts";
import { CODEX_TAB, isPowerShell, LOAD_PROFILE, REFRESH_PATH, SHELL_MARKS, TAKE_KEY, windowsShell, windowsShellArgs } from "../src/windows-shell.ts";

const PS5 = "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe";
const PS7 = "C:\\Program Files\\PowerShell\\7\\pwsh.exe";
const ENV = { SystemRoot: "C:\\Windows", ProgramFiles: "C:\\Program Files", USERPROFILE: "C:\\Users\\Ana Lu", HOME: "/c/Users/Ana Lu", SHELL: "/usr/bin/bash" };

test("shell do Windows: PowerShell 7 se existir, senão o que vem no sistema", () => {
  assert.equal(windowsShell(ENV, () => false), PS5);
  assert.equal(windowsShell(ENV, (p) => p === PS7), PS7);
  for (const s of [PS5, PS7, "pwsh", "PowerShell.EXE"]) assert.equal(isPowerShell(s), true, s);
  for (const s of ["cmd.exe", "C:\\pwsh\\bash.exe", "/bin/zsh", ""]) assert.equal(isPowerShell(s), false, s);
});

test("configuração no Windows ignora HOME e SHELL do Git Bash; no Mac e no Linux nada muda", () => {
  const w = loadConfig(ENV, { addresses: [], platform: "win32" });
  assert.match(w.shell, /powershell\.exe$|pwsh\.exe$/);
  assert.equal(w.cwd, ENV.USERPROFILE);
  assert.deepEqual(w.shellArgs.slice(0, 4), ["-NoLogo", "-NoProfile", "-NoExit", "-Command"]);
  assert.deepEqual(loadConfig({ ...ENV, TERMPAD_SHELL: "C:\\Windows\\System32\\cmd.exe" }, { addresses: [], platform: "win32" }).shellArgs, []);
  for (const platform of ["darwin", "linux"] as const) {
    const c = loadConfig({ HOME: "/casa", SHELL: "/bin/zsh", USERPROFILE: "x" }, { addresses: [], platform });
    assert.deepEqual([c.shell, c.shellArgs, c.cwd], ["/bin/zsh", ["-l"], "/casa"]);
  }
});

test("texto passado ao PowerShell é fixo, sem aspas duplas nem quebra de linha", () => {
  for (const text of [TAKE_KEY, REFRESH_PATH, LOAD_PROFILE, CODEX_TAB, SHELL_MARKS]) assert.doesNotMatch(text, /["\r\n`]/);
  assert.equal(windowsShellArgs(PS5).at(-1), [TAKE_KEY, REFRESH_PATH, LOAD_PROFILE, CODEX_TAB, SHELL_MARKS].join("; "));
});

test("nome da aba: PowerShell 1, tratado como automático ao reabrir", () => {
  for (const s of [PS5, PS7]) {
    assert.equal(shellTabName(s), "PowerShell");
    assert.equal(restoredTabName(`${shellTabName(s)} 3`), null);
  }
  assert.equal(restoredTabName("PowerShell do trabalho"), "PowerShell do trabalho");
});

test("idioma do shell só é definido no Mac e no Linux", () => {
  assert.equal(shellEnv({}, undefined, "win32").LANG, undefined);
  assert.equal(shellEnv({}, undefined, "darwin").LANG, "pt_BR.UTF-8");
  assert.equal(shellEnv({}, undefined, "linux").LANG, "C.UTF-8");
});

test("caminho do Windows com sentido escondido é recusado", () => {
  for (const p of ["\\\\servidor\\pasta", "//servidor/pasta", "\\\\?\\C:\\x", "\\\\.\\PhysicalDrive0", "\\Windows", "C:segredo.txt", "nota.txt:escondido", "a\\b.txt::$DATA",
    "NUL", "con.txt", "pasta/aux", "COM1", "lpt9.log", "CONIN$", ".ssh.", ".ssh \\id", "a./b", "x\\y ", "a|b", "a*", "NUL .txt"]) {
    assert.equal(isUnsafeWindowsPath(p), true, p);
  }
  for (const p of ["C:\\Users\\Ana Lu\\nota.txt", "c:/Users/x", "pasta\\sub\\a.txt", "~/x.txt", "~\\x.txt", "..\\fora", ".", "console.log", "nulo.txt", "com10.txt", "ação & cia.md", "C:\\"]) {
    assert.equal(isUnsafeWindowsPath(p), false, p);
  }
});

test("pastas com segredo são barradas com qualquer barra, caixa e ponto no fim", () => {
  for (const p of [".ssh\\id", ".SSH/id", ".ssh.\\id", ".termpad \\token", "sub\\.env", ".env.local", "AppData\\Roaming\\x", "appdata/local/y", ".config\\gh\\hosts.yml"]) {
    assert.equal(isBlockedRelative(p, "win32"), true, p);
  }
  for (const p of ["projetos\\a.txt", "docs/AppData.md", "x\\appdata\\y"]) assert.equal(isBlockedRelative(p, "win32"), false, p);
  // Mac e Linux: "AppData" é uma pasta qualquer.
  assert.equal(isBlockedRelative("AppData/x", "darwin"), false);
  assert.equal(isBlockedRelative(".ssh/id", "linux"), true);
});

test("chave privada é reconhecida com as barras do Windows", () => {
  for (const p of ["C:\\Users\\Ana\\id_rsa", "proj\\id_ed25519", "C:\\x\\id_rsa.", "proj/id_rsa", "proj\\.env"]) assert.equal(isProtectedFile(p, "win32"), true, p);
  // O fluxo do NTFS abre o mesmo arquivo: o cartão de aprovação mostraria o segredo.
  for (const p of ["C:\\Users\\Ana\\id_rsa::$DATA", "proj\\.env::$DATA", "a.txt:oculto", "\\\\?\\C:\\x\\id_rsa::$DATA"]) assert.equal(isProtectedFile(p, "win32"), true, p);
  for (const p of ["proj\\main.ts", "C:\\proj\\main.ts", "\\\\?\\C:\\proj\\main.ts"]) assert.equal(isProtectedFile(p, "win32"), false, p);
  assert.equal(isProtectedFile("a:b.txt", "linux"), false);
  assert.equal(isProtectedFile("/casa/id_rsa", "darwin"), true);
});

test("a tela fala em servidor, e não em Mac, também no Windows", () => {
  assert.equal(applyHostName('"Mac desligado" no Mac', "win32"), applyHostName('"Mac desligado" no Mac', "linux"));
});

test("postinstall devolve a permissão ao ajudante e nunca derruba a instalação", () => {
  const dir = mkdtempSync(join(tmpdir(), "termpad-post-"));
  try {
    assert.equal(fixSpawnHelpers(dir), 0);
    const pre = join(dir, "node_modules", "node-pty", "prebuilds");
    mkdirSync(join(pre, "darwin-arm64"), { recursive: true });
    mkdirSync(join(pre, "win32-x64"));
    writeFileSync(join(pre, "darwin-arm64", "spawn-helper"), "", { mode: 0o644 });
    assert.equal(fixSpawnHelpers(dir), 1);
    if (process.platform !== "win32") assert.ok(statSync(join(pre, "darwin-arm64", "spawn-helper")).mode & 0o100);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("PowerShell de verdade: a chave sai do ambiente antes do perfil, e o perfil não impede os marcadores", { skip: process.platform !== "win32" }, () => {
  const dir = mkdtempSync(join(tmpdir(), "termpad perfil & "));
  try {
    const key = "0123456789abcdef".repeat(2);
    const profile = join(dir, "perfil.ps1");
    writeFileSync(profile, "$global:tpPerfil = 1\r\n");
    const child = "& $env:ComSpec /d /c set TERMPAD_BLOCKS_NONCE 2>$null; ";
    const script = `${TAKE_KEY}; ${child}$PROFILE = @{ CurrentUserCurrentHost = '${profile}' }; ${REFRESH_PATH}; ${LOAD_PROFILE}; ${SHELL_MARKS}; ` +
      "'chave=' + $global:__tp.k; 'sobra=' + [bool](Get-Variable __tpKey -Scope Global -ErrorAction SilentlyContinue); 'prompt=' + ([string]$function:prompt).Contains('__tp')";
    const r = spawnSync(PS5, ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", script], { encoding: "utf8", env: { ...process.env, TERMPAD_BLOCKS_NONCE: key } });
    assert.doesNotMatch(r.stdout, /TERMPAD_BLOCKS_NONCE=/);
    assert.match(r.stdout, new RegExp(`chave=${key}`));
    assert.match(r.stdout, /sobra=False/);
    assert.match(r.stdout, /prompt=True/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("PowerShell de verdade: o codex da aba leva --no-daemon e approvals_reviewer=user só com os avisos ligados, e devolve o código dele", { skip: process.platform !== "win32" }, () => {
  const dir = mkdtempSync(join(tmpdir(), "termpad codex & "));
  try {
    writeFileSync(join(dir, "codex.cmd"), '@if "%1"=="--help" (echo   --no-daemon& exit /b 0)\r\n@echo RECEBI[%*]\r\n@if "%1"=="exec" exit /b 5\r\n');
    const env: Record<string, string | undefined> = { ...process.env, CODEX_HOME: dir };
    for (const k of Object.keys(env)) if (k.toLowerCase() === "path") env[k] = `${dir};${env[k]}`;
    const run = (line: string) => spawnSync(PS5, ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", `$global:__tp = @{ code = 0 }; ${CODEX_TAB}; ${line}; 'codigo=' + $global:__tp.code`], { encoding: "utf8", env }).stdout;
    assert.match(run("codex"), /RECEBI\[\]/);
    writeFileSync(join(dir, "hooks.json"), JSON.stringify({ command: "claude-hook.ts" }));
    assert.match(run("codex -m x 'a b'"), /RECEBI\[--no-daemon -c approvals_reviewer=user -m x "a b"\]\s+codigo=0/);
    assert.match(run("codex exec oi"), /RECEBI\[exec oi\]\s+codigo=5/);
    assert.match(run("codex -c approvals_reviewer=auto_review"), /RECEBI\[--no-daemon -c approvals_reviewer=auto_review\]/);
    writeFileSync(join(dir, "hooks.json"), JSON.stringify({ command: hookCommand("C:\\n\\node.exe", "C:\\Ana$Silva\\claude-hook.ts", "approve codex", "win32") }));
    assert.match(run("codex"), /RECEBI\[--no-daemon -c approvals_reviewer=user\]/, "aviso codificado também conta");
    writeFileSync(join(dir, "config.toml"), 'approvals_reviewer = "auto_review"\n');
    assert.match(run("codex"), /RECEBI\[--no-daemon\]/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("atalho de listar arquivos: do PowerShell no Windows, igual no Mac e no Linux", () => {
  const js = readFileSync(new URL("../public/snippets.js", import.meta.url), "utf8");
  assert.ok(applyHostName(js, "win32").includes('{ label: "ls -Force", cmd: "ls -Force\\r" }'));
  assert.ok(!applyHostName(js, "win32").includes("ls -la"));
  for (const p of ["darwin", "linux"] as const) assert.ok(applyHostName(js, p).includes('{ label: "ls -la", cmd: "ls -la\\r" }'), p);
});
