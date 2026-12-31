/**
 * Atualização de quem instalou pelo pacote (sem git nem npm), usada pelo `termpad update`.
 *
 * Baixa o pacote da última versão, confere o SHA-256, testa o Node dele e só então troca a pasta. Se o servidor não
 * voltar com a versão nova, a anterior volta para o lugar. Dentro de uma aba do termpad, reiniciar o servidor fecha
 * a própria aba: o download é feito ali e a troca roda por fora, com o resultado em ~/.termpad/update.log.
 */
import { idioma, tr } from "./idioma.ts";
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, cpSync, existsSync, fstatSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, readSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { isIP } from "node:net";
import { homedir, userInfo } from "node:os";
import { basename, dirname, join } from "node:path";
import { readInventory } from "./package-inventory.ts";
import { assertRealPath, restorePrevious } from "./package-preserve.ts";
import { plistEnv, plistPathForHome, SERVICE_LABEL } from "./launchd.ts";
import { findTailscaleIp } from "./net.ts";
import { localAddresses } from "./qr.ts";
import { PowerShell, windowsPowerShellEnv } from "./windows-service-tools.ts";
import { windowsConfigPath } from "./service-windows.ts";
import { unitEnv, unitPathForHome } from "./systemd.ts";

export const RELEASE_URL = "https://github.com/Seraphim82/termpad/releases/latest/download";
const WORK_PREFIX = ".termpad-instalando.";

export interface Marker {
  version: string;
  commit: string;
  alvo: string;
}

/** Dados do pacote.json; null se não for uma instalação por pacote. */
export function readMarker(text: string): Marker | null {
  try {
    const m = JSON.parse(text) as Partial<Marker>;
    const ok = /^\d+\.\d+\.\d+$/.test(m.version ?? "") && /^[0-9a-f]{40}$/.test(m.commit ?? "") && /^(?:(darwin|linux)-(x64|arm64)|win32-x64)$/.test(m.alvo ?? "");
    return ok ? { version: m.version!, commit: m.commit!, alvo: m.alvo! } : null;
  } catch {
    return null;
  }
}

export function installedMarker(projectDir: string): Marker | null {
  const file = join(projectDir, "pacote.json");
  assertRealPath(file, projectDir);
  return existsSync(join(projectDir, ".git")) || !existsSync(file) ? null : readMarker(readFileSync(file, "utf8"));
}

/** "same" = já é a mais nova; "older" = a publicada é mais antiga que a instalada. */
export function compareRelease(installed: Marker, latest: Marker): "same" | "older" | "newer" {
  if (installed.commit === latest.commit) return "same";
  const a = installed.version.split(".").map(Number);
  const b = latest.version.split(".").map(Number);
  const i = a.findIndex((n, k) => n !== b[k]);
  return i >= 0 && b[i]! < a[i]! ? "older" : "newer";
}

/** Erro já escrito para a pessoa. */
export class UpdateError extends Error {}

async function get(base: string, name: string): Promise<Buffer> {
  let res: Response;
  try {
    res = await fetch(`${base}/${name}`, { signal: AbortSignal.timeout(15 * 60_000) });
    if (res.ok) return Buffer.from(await res.arrayBuffer());
  } catch {
    throw new UpdateError(tr("Não consegui baixar a atualização. Confira a internet e tente de novo. Nada foi alterado.", "Could not download the update. Check the internet and try again. Nothing was changed."));
  }
  throw new UpdateError(tr(`Não achei a versão nova no GitHub (HTTP ${res.status}). Nada foi alterado; tente mais tarde.`, `The new version was not found on GitHub (HTTP ${res.status}). Nothing was changed; try again later.`));
}

/** Baixa, confere e abre a versão nova ao lado da pasta atual. null = já está na mais nova. */
export async function downloadUpdate(projectDir: string, base: string, log: (l: string) => void, deps: {
  extract?: (archive: string, work: string, windows: boolean) => void;
  probe?: (node: string, next: string) => void;
} = {}): Promise<string | null> {
  const installed = installedMarker(projectDir);
  if (!installed) throw new UpdateError(tr("Esta pasta não foi instalada pelo pacote.", "This folder was not installed from the package."));
  const windows = installed.alvo === "win32-x64";
  const name = `termpad-${installed.alvo}.${windows ? "zip" : "tar.gz"}`;
  const latest = readMarker((await get(base, `termpad-${installed.alvo}.json`)).toString("utf8"));
  if (!latest || latest.alvo !== installed.alvo) throw new UpdateError(tr("A versão publicada não serve para este computador. Nada foi alterado.", "The published version does not fit this computer. Nothing was changed."));
  const order = compareRelease(installed, latest);
  if (order !== "newer") {
    log(order === "same" ? tr(`✅ Você já está na versão mais nova (${installed.version}).`, `✅ You already have the newest version (${installed.version}).`) : tr(`A sua versão (${installed.version}) é mais nova que a publicada (${latest.version}). Nada foi alterado.`, `Your version (${installed.version}) is newer than the published one (${latest.version}). Nothing was changed.`));
    return null;
  }
  log(tr(`Baixando o termpad ${latest.version}…`, `Downloading termpad ${latest.version}…`));
  const [data, sum] = await Promise.all([get(base, name), get(base, `${name}.sha256`)]);
  if (createHash("sha256").update(data).digest("hex") !== sum.toString("utf8").split(/\s/)[0]) {
    throw new UpdateError(tr("O arquivo baixado não confere com o SHA-256. Nada foi alterado.", "The downloaded file does not match its SHA-256. Nothing was changed."));
  }
  log(tr("✅ Arquivo conferido (SHA-256)", "✅ File checked (SHA-256)"));
  // Ao lado da pasta atual: a troca é só mudar nomes.
  const work = mkdtempSync(join(dirname(projectDir), WORK_PREFIX));
  try {
    const tar = join(work, name);
    writeFileSync(tar, data);
    if (deps.extract) deps.extract(tar, work, windows);
    else if (windows) new PowerShell().json(`
Add-Type -AssemblyName System.IO.Compression.FileSystem
$z=[IO.Compression.ZipFile]::OpenRead($d.zip)
try {
 $root=[IO.Path]::GetFullPath($d.dest)+[IO.Path]::DirectorySeparatorChar
 foreach($e in $z.Entries) {
  $path=[IO.Path]::GetFullPath([IO.Path]::Combine($root,$e.FullName))
  if (!$path.StartsWith($root,[StringComparison]::OrdinalIgnoreCase)) { throw 'Invalid archive path' }
 }
} finally { $z.Dispose() }
[IO.Compression.ZipFile]::ExtractToDirectory($d.zip,$d.dest)
$true | ConvertTo-Json`, {zip:tar,dest:work}, 120000);
    else execFileSync("tar", ["-xzf", tar, "-C", work], { stdio: "ignore" });
    rmSync(tar);
    const next = join(work, "termpad");
    const inside = readMarker(readFileSync(join(next, "pacote.json"), "utf8"));
    if (!inside || inside.commit !== latest.commit || inside.alvo !== latest.alvo || inside.version !== latest.version) throw new Error("pacote trocado");
    const node = windows ? join(next,"runtime","node.exe") : join(next,"runtime","bin","node");
    if (deps.probe) deps.probe(node,next);
    else execFileSync(node, ["-e", windows ? `
const path = require('node:path');
const p = require('node-pty').spawn(path.join(process.env.SystemRoot || 'C:\\\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe'), ['-NoLogo','-NoProfile','-NonInteractive','-Command',"Write-Output 'termpad-probe-ok'"], {cols:80, rows:24, useConptyDll:true});
let output=''; p.onData(d => output+=d);
p.onExit(({exitCode}) => process.exit(exitCode===0 && output.includes('termpad-probe-ok') ? 0 : 1));
setTimeout(() => {p.kill();process.exit(1);},10000);
` : 'require("node-pty")'], { cwd: next, stdio: "ignore", windowsHide:true, timeout: 30_000, env: windows ? windowsPowerShellEnv() : process.env });
    return work;
  } catch {
    rmSync(work, { recursive: true, force: true });
    throw new UpdateError(tr("A versão nova não abre neste computador. Nada foi alterado.", "The new version does not run on this computer. Nothing was changed."));
  }
}

/** Só aceita uma pasta que o próprio download criou, ao lado da instalação. */
export function isWorkDir(work: string, projectDir: string): boolean {
  return dirname(work) === dirname(projectDir) && basename(work).startsWith(WORK_PREFIX) && existsSync(join(work, "termpad", "pacote.json"));
}

/**
 * Troca a pasta e reinicia. `restart` devolve se o servidor voltou.
 * Arquivo que a pessoa guardou na pasta não vai embora com a versão antiga: ela fica guardada ao lado.
 */
export async function applyUpdate(projectDir: string, work: string, restart: () => Promise<boolean>, log: (l: string) => void, failureReason: () => string | null = () => null, stop: () => Promise<void> = async () => {}): Promise<boolean> {
  assertRealPath(projectDir);
  assertRealPath(work);
  assertRealPath(join(work, "termpad"));
  const next = join(work, "termpad");
  const previous = join(work, "anterior");
  const signing = join("ios", "Config", "Local.xcconfig");
  const safelyRestart = async () => { try { return await restart(); } catch { return false; } };
  let moved = false, switched = false;
  try {
    await stop();
    // Legacy packages keep the complete tree; retain their signing setting at its active path.
    // With an inventory, all personal files return only after the service answers.
    let inventoried = false;
    try { readInventory(projectDir); inventoried = true; } catch { /* full preservation fallback */ }
    if (!inventoried && existsSync(join(projectDir, signing))) {
      assertRealPath(join(projectDir, signing), projectDir);
      assertRealPath(join(next, signing), next);
      mkdirSync(dirname(join(next, signing)), {recursive:true});
      cpSync(join(projectDir, signing), join(next, signing));
    }
    renameSync(projectDir, previous); moved = true;
    renameSync(next, projectDir); switched = true;
    if (!(await safelyRestart())) throw new Error("new service failed");
  } catch {
    // A failed start may have left processes alive. Do not move their files until stopped.
    if (switched) await stop();
    if (switched) renameSync(projectDir, next);
    if (moved) renameSync(previous, projectDir);
    const back = await safelyRestart();
    log(back ? "❌ A versão anterior voltou e está funcionando." : "❌ A versão anterior voltou, mas não ligou.");
    const reason = failureReason();
    if (reason) log(reason);
    if (back && switched) rmSync(work, { recursive: true, force: true });
    return false;
  }
  const extras = readdirSync(previous).filter((n) => n !== ".DS_Store" && !existsSync(join(projectDir, n)));
  const restored = restorePrevious(projectDir, previous, extras.length > 0, log);
  if (!restored && extras.length) log(tr(`Seus arquivos estão nessa pasta: ${extras.slice(0, 3).join(", ")}${extras.length > 3 ? "…" : ""}`, `Your files are in that folder: ${extras.slice(0, 3).join(", ")}${extras.length > 3 ? "…" : ""}`));
  rmSync(work, { recursive: true, force: true });
  return true;
}

/** Arquivo do serviço que roda a partir desta pasta; null = nenhum. */
export function serviceEnv(projectDir: string, platform: NodeJS.Platform = process.platform, home = homedir()): Record<string, string> | null {
  if (platform === "win32") {
    try {
      const c = JSON.parse(readFileSync(windowsConfigPath(home),"utf8")) as {cwd:string;env:Record<string,string>};
      return c.cwd.toLowerCase() === projectDir.toLowerCase() ? c.env : null;
    } catch { return null; }
  }
  const mac = platform === "darwin";
  const file = mac ? plistPathForHome(home) : unitPathForHome(home);
  if (!existsSync(file)) return null;
  const text = readFileSync(file, "utf8");
  return text.includes(join(projectDir, "src", "main.ts")) ? (mac ? plistEnv(text) : unitEnv(text)) : null;
}

/** Só atualizar conserva a escolha anterior. Instalar explicitamente continua redetectando a rede. */
export function updateRestartEnv(previous: Record<string, string> | null, base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env = { ...base };
  for (const k of ["TERMPAD_HOST", "TERMPAD_PORT", "TERMPAD_PUBLIC_URL"]) delete env[k];
  const host = previous?.TERMPAD_HOST?.trim() ?? "";
  // Arquivo antigo/incompleto: nunca inferir um bind mais amplo pela rede atual.
  const dns = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?\.?$/i.test(host);
  env.TERMPAD_HOST = isIP(host) || dns ? host : "127.0.0.1";
  const port = Number(previous?.TERMPAD_PORT);
  env.TERMPAD_PORT = Number.isInteger(port) && port > 0 && port <= 65535 ? String(port) : "7681";
  if (previous?.TERMPAD_PUBLIC_URL) env.TERMPAD_PUBLIC_URL = previous.TERMPAD_PUBLIC_URL;
  return env;
}

/** Posição anterior à tentativa: não atribuir um erro velho a esta atualização. */
export function serviceLogCursor(home = homedir()): { file: string; size: number; ino: number } {
  const file = join(home, ".termpad", "server.err.log");
  try { const s = statSync(file); return { file, size: s.size, ino: s.ino }; }
  catch { return { file, size: 0, ino: 0 }; }
}

/** Só devolve motivo conhecido e reconstruído, nunca linhas do log (podem conter credenciais). */
export function serviceFailure(cursor: ReturnType<typeof serviceLogCursor>, port: number): string | null {
  let fd: number | undefined;
  try {
    fd = openSync(cursor.file, "r");
    const s = fstatSync(fd);
    const start = Math.max(s.ino === cursor.ino && s.size >= cursor.size ? cursor.size : 0, s.size - 65_536);
    const buf = Buffer.alloc(s.size - start);
    readSync(fd, buf, 0, buf.length, start);
    if (new RegExp(`Porta ${port} ocupada\\b|\\bEADDRINUSE\\b`).test(buf.toString("utf8"))) {
      return tr(`Porta ${port} ocupada.`, `Port ${port} is already in use.`);
    }
  } catch { /* log ausente ou inacessível: motivo desconhecido */ }
  finally { if (fd !== undefined) closeSync(fd); }
  return null;
}

/** O servidor responde em algum dos endereços? Tenta até 40 vezes (cada uma espera até 1 s por resposta, com 250 ms entre elas). */
export async function serverAnswers(port: number, hosts: (string | null | undefined)[]): Promise<boolean> {
  for (let i = 0; i < 40; i++) {
    for (const host of hosts) {
      if (host && (await fetch(`http://${isIP(host) === 6 ? `[${host}]` : host}:${port}/`, { signal: AbortSignal.timeout(1000) }).then((r) => r.ok, () => false))) return true;
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

export async function restartService(projectDir: string, deps: {
  run?: typeof execFileSync;
  readEnv?: typeof serviceEnv;
  addresses?: typeof localAddresses;
  answers?: typeof serverAnswers;
  previousEnv?: Record<string, string> | null;
  nodePath?: string;
  onFailure?: (reason: string | null) => void;
  home?: string;
} = {}): Promise<boolean> {
  const run = deps.run ?? execFileSync;
  const readEnv = deps.readEnv ?? serviceEnv;
  const env = updateRestartEnv(deps.previousEnv === undefined ? readEnv(projectDir) : deps.previousEnv);
  const cursor = serviceLogCursor(deps.home);
  const port = Number(env.TERMPAD_PORT);
  const failed = () => { deps.onFailure?.(serviceFailure(cursor, port)); return false; };
  try {
    run(deps.nodePath ?? join(projectDir, "runtime", "bin", "node"), [join(projectDir, "src", "service.ts"), "install"], { cwd: projectDir, env, stdio: "ignore", timeout: 180_000 });
  } catch {
    return failed();
  }
  const addresses = (deps.addresses ?? localAddresses)();
  const host = env.TERMPAD_HOST!;
  // Tailscale desligado: o servidor espera por ele, e não responder não quer dizer que quebrou.
  if (findTailscaleIp([host]) === host && !addresses.includes(host)) return serviceFailure(cursor, port) ? failed() : true;
  // Não confundir outro servidor no IP do Tailscale com a instalação que deveria voltar no loopback.
  const probeHost = host === "0.0.0.0" ? "127.0.0.1" : host === "::" ? "::1" : host;
  return (await (deps.answers ?? serverAnswers)(port, [probeHost])) || failed();
}

/** Stop without removing the service configuration; verify it is no longer running. */
export async function stopPackageService(deps: { platform?: NodeJS.Platform; run?: typeof execFileSync; uid?: number } = {}): Promise<void> {
  const run = deps.run ?? execFileSync;
  const platform = deps.platform ?? process.platform;
  const options = {stdio: "pipe" as const, timeout: 30_000};
  if (platform === "darwin") {
    const target = `gui/${deps.uid ?? userInfo().uid}/${SERVICE_LABEL}`;
    let unloaded = false;
    try { run("/bin/launchctl", ["bootout", target], options); unloaded = true; } catch { /* already unloaded? verify below */ }
    for (let i = 0; i < 100; i++) {
      try { run("/bin/launchctl", ["print", target], options); }
      catch (e) {
        const error = e as {stderr?: Buffer | string; message?: string};
        if (unloaded || /could not find (?:specified )?service|not loaded|no such process/i.test(String(error.stderr ?? error.message))) return;
        throw new Error("Não foi possível confirmar a parada do serviço.");
      }
      await new Promise(r => setTimeout(r, 100));
    }
  } else if (platform === "linux") {
    run("systemctl", ["--user", "stop", "termpad.service"], options);
    const state = String(run("systemctl", ["--user", "show", "termpad.service", "-p", "ActiveState", "--value"], options)).trim();
    if (state === "inactive" || state === "failed") return;
  }
  throw new Error("Não foi possível confirmar a parada do serviço. Pastas mantidas.");
}

/** Troca a versão agora, neste processo. */
export async function finishUpdate(projectDir: string, work: string, log: (l: string) => void): Promise<boolean> {
  if (!isWorkDir(work, projectDir)) throw new UpdateError(tr("Pasta de atualização inválida. Nada foi alterado.", "Invalid update folder. Nothing was changed."));
  process.chdir(homedir()); // a pasta atual pode ser a que vai sair do lugar
  const previousEnv = serviceEnv(projectDir);
  const hasService = previousEnv !== null;
  let reason: string | null = null;
  if (!(await applyUpdate(projectDir, work, hasService ? () => restartService(projectDir, { previousEnv, onFailure: (r) => { reason = r ?? reason; } }) : async () => true, log, () => reason, hasService ? () => stopPackageService() : async () => {}))) return false;
  log(tr(`✅ termpad atualizado para a versão ${installedMarker(projectDir)?.version ?? "nova"}!`, `✅ termpad updated to version ${installedMarker(projectDir)?.version ?? "new"}!`));
  if (!hasService) log(tr("   (Se o termpad estiver aberto em outra janela, feche e abra de novo.)", "   (If termpad is open in another window, close it and open it again.)"));
  return true;
}

/** Comando que faz a troca fora da aba. No Linux o systemd encerra tudo o que nasceu numa aba; por isso o systemd-run. */
export function detachedCommand(platform: NodeJS.Platform, node: string, script: string, work: string, logFile: string): [string, string[]] {
  const run = [node, script, "--aplicar", work];
  return platform === "linux"
    ? ["systemd-run", ["--user", "--collect", "--quiet", `--setenv=TERMPAD_LANG=${idioma()}`, "-p", `StandardOutput=append:${logFile.replaceAll("%", "%%")}`, "-p", `StandardError=append:${logFile.replaceAll("%", "%%")}`, ...run]]
    : [run[0]!, run.slice(1)];
}

function finishOutside(projectDir: string, work: string): Promise<boolean> {
  const dir = join(homedir(), ".termpad");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const logFile = join(dir, "update.log");
  const out = openSync(logFile, "w", 0o600);
  const [file, args] = detachedCommand(process.platform, process.execPath, join(projectDir, "src", "update.ts"), work, logFile);
  const child = spawn(file, args, { cwd: homedir(), detached: true, stdio: ["ignore", out, out] });
  closeSync(out);
  return new Promise((resolve) => {
    child.on("error", () => resolve(false));
    if (process.platform === "linux") child.on("exit", (code) => resolve(code === 0)); // o systemd-run só entrega o pedido
    else child.on("spawn", () => (child.unref(), resolve(true)));
  });
}

/** `termpad update` numa instalação por pacote. Devolve o código de saída. */
export async function updatePackage(projectDir: string): Promise<number> {
  const log = (l: string) => console.log(l);
  try {
    const work = await downloadUpdate(projectDir, process.env.TERMPAD_PACOTE_URL || RELEASE_URL, log); // TERMPAD_PACOTE_URL: só para testes
    if (!work) return 0;
    if (process.platform === "win32") {
      const { launchWindowsUpdate } = await import("./package-windows.ts");
      launchWindowsUpdate(projectDir,{work});
      log(tr("Atualização iniciada fora do serviço. Resultado: ~/.termpad/update.log", "Update started outside the service. Result: ~/.termpad/update.log"));
      return 0;
    }
    if (!process.env.TERMPAD || serviceEnv(projectDir) === null) return (await finishUpdate(projectDir, work, log)) ? 0 : 1;
    log(tr("Trocando a versão. As abas do termpad vão fechar agora; o iPad reconecta em alguns segundos.", "Switching versions. The termpad tabs will close now; the iPad reconnects in a few seconds."));
    log(tr("Resultado: ~/.termpad/update.log", "Result: ~/.termpad/update.log"));
    if (await finishOutside(projectDir, work)) return 0;
    rmSync(work, { recursive: true, force: true });
    throw new UpdateError(tr("Não consegui fazer a troca daqui. Rode termpad update direto no computador. Nada foi alterado.", "Could not switch from here. Run termpad update directly on the computer. Nothing was changed."));
  } catch (err) {
    console.error(`❌ ${err instanceof UpdateError ? err.message : tr(`Não consegui atualizar: ${(err as Error).message}`, `Could not update: ${(err as Error).message}`)}`);
    return 1;
  }
}
