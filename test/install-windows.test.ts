/** Instalador de uma linha do Windows: o que dá para conferir pelo texto; a instalação de verdade é provada no Windows. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { detectIdioma } from "../src/idioma.ts";
import { addToPath, pathWeAdded, removeFromPath, setUserPath, USER_PATH } from "../src/windows-path.ts";
import { windowsStartCommand, windowsTailscaleHint } from "../src/setup.ts";

const file = fileURLToPath(new URL("../install-windows.ps1", import.meta.url));
const text = readFileSync(file, "utf8");
const code = text.split("\n").filter((l) => !l.trim().startsWith("#")).join("\n");

test("download cortado não roda pela metade: tudo numa função, chamada só na última linha", () => {
  assert.notEqual(text.charCodeAt(0), 0xfeff, "BOM quebra o irm | iex");
  const lines = code.trim().split("\n");
  assert.equal(lines[0], "function Install-TermPad {");
  assert.equal(lines.at(-1), "Install-TermPad");
  assert.deepEqual(lines.slice(1, -1).filter((l) => /^\S/.test(l)), ["}"]);
});

test("não fecha a janela da pessoa nem mexe na proteção do Windows", () => {
  assert.doesNotMatch(code, /\bexit\b/i);
  assert.doesNotMatch(code, /Set-ExecutionPolicy|-ExecutionPolicy|RunAs|MpPreference|NetFirewall|netsh|Invoke-Expression|\biex\b/i);
  assert.doesNotMatch(code, /OSArchitecture/, "vem vazio numa aba com PSReadLine");
});

test("confere o SHA-256 antes de abrir, e testa o pacote antes de parar o que está ligado", () => {
  const at = (s: string) => { const i = code.indexOf(s); assert.ok(i > 0, s); return i; };
  assert.ok(at("Get-FileHash") < at("System32\\tar.exe"));
  assert.ok(at("require('node-pty')") < at("Stopping termpad"));
  assert.ok(at("Stopping termpad") < at("MoveFolder $dir $old"));
});

test("todo texto existe em português e inglês", () => {
  const calls = [...code.matchAll(/\b(?:Say|Fail|AskYes) (['"])(.*?)\1 (['"])(.*?)\3/g)];
  assert.ok(calls.length >= 25);
  assert.equal(calls.length, [...code.matchAll(/\b(?:Say|Fail|AskYes) ['"]/g)].length);
});

test("idioma e Tailscale no Windows", () => {
  assert.equal(detectIdioma({}, undefined, "pt-BR"), "pt");
  assert.equal(detectIdioma({}, undefined, "en-US"), "en");
  assert.equal(detectIdioma({ LANG: "pt_BR.UTF-8" }, undefined, "en-US"), "pt");
  assert.deepEqual(windowsTailscaleHint("connected"), []);
  assert.match(windowsTailscaleHint("not_installed").join(), /download\/windows/);
});

test("PowerShell de verdade aceita o texto sem erro de escrita", { skip: process.platform !== "win32" }, () => {
  const ps = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const script = "$e = $null; [void][Management.Automation.Language.Parser]::ParseInput([IO.File]::ReadAllText($env:TP_FILE), [ref]$null, [ref]$e); $e | ForEach-Object { $_.Message }";
  const r = spawnSync(ps, ["-NoProfile", "-NonInteractive", "-Command", script], { encoding: "utf8", env: { ...process.env, TP_FILE: file } });
  assert.deepEqual([r.stdout.trim(), r.status], ["", 0]);
});

test("troca pela metade: a versão anterior nunca é apagada", () => {
  assert.match(code, /MoveFolder \$dir \$old; \$pending = \$true/);
  assert.match(code, /finally \{\s*if \(\$pending\)[^\n]*\n\s*elseif \(\$work/);
  assert.ok(code.indexOf("$pending = $false\n    if ($old)") > code.indexOf("The new version did not start"), "só depois de a nova ligar");
});

test("ligar à mão no Windows: comando do pacote, com o endereço escolhido e apóstrofo protegido", () => {
  assert.equal(windowsStartCommand("C:\\Users\\D'Ávila\\TermPad", "100.64.0.1"), "$env:TERMPAD_HOST='100.64.0.1'; & 'C:\\Users\\D''Ávila\\TermPad\\termpad.cmd' start");
});

test("PATH: só o da conta, sem expandir as outras entradas; pasta com ; não entra", () => {
  const calls: any[] = [];
  const ps = { json: (script: string, data: unknown) => { calls.push([script, data]); return true as any; } };
  assert.equal(setUserPath("C:\\x\\TermPad", true, ps), true);
  assert.throws(() => setUserPath("C:\\a;b", true, ps));
  assert.deepEqual(calls, [[USER_PATH, { dir: "C:\\x\\TermPad", add: true }]]);
  assert.match(USER_PATH, /CurrentUser/);
  assert.match(USER_PATH, /DoNotExpandEnvironmentNames/);
  assert.doesNotMatch(USER_PATH, /LocalMachine|'Machine'/);
});

test("PATH: entrada que já era da pessoa não é anotada nem tirada", () => {
  const home = mkdtempSync(join(tmpdir(), "termpad-path-"));
  try {
    addToPath("C:\\meu", home, { json: () => false as any });
    assert.equal(pathWeAdded(home), null);
    addToPath("C:\\nosso", home, { json: () => true as any });
    addToPath("C:\\nosso", home, { json: () => false as any }); // reinstalar por cima
    assert.equal(pathWeAdded(home), "C:\\nosso");
    assert.equal(removeFromPath("C:\\nosso", home, { json: () => true as any }), true);
    assert.equal(pathWeAdded(home), null);
  } finally { rmSync(home, { recursive: true, force: true }); }
});
