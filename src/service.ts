/**
 * CLI para instalar, remover e verificar o serviço em segundo plano: launchd no macOS (aqui) e
 * systemd de usuário no Linux (service-linux.ts).
 * Uso:
 *   npm run service:install
 *   npm run service:uninstall
 *   npm run service:status
 */
import { tr } from "./idioma.ts";
import { pairingFileFor } from "./pairing.ts";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadOrCreateToken } from "./auth.ts";
import { loadConfig } from "./config.ts";
import {
  buildPlistXml,
  collectServiceEnv,
  type LaunchctlResult,
  missingNodeWarning,
  plistEnv,
  plistPathForHome,
  reloadLaunchdService,
  SERVICE_LABEL,
  stableNodePath,
} from "./launchd.ts";
import { findTailscaleIp } from "./net.ts";
import { detectActiveTailscaleHttpsUrl } from "./tailscale-serve.ts";
import { localAddresses, printConnectionInfo } from "./qr.ts";
import { installLinux, statusLinux, uninstallLinux } from "./service-linux.ts";

import { installWindows, statusWindows, uninstallWindows } from "./service-windows.ts";

const projectDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const entryPath = join(projectDir, "src", "main.ts");
const home = homedir();
const logDir = join(home, ".termpad");
const plistPath = plistPathForHome(home);
const domain = `gui/${userInfo().uid}`;
const target = `${domain}/${SERVICE_LABEL}`;

function runLaunchctl(args: string[], ignoreError = false): string {
  try {
    return execFileSync("/bin/launchctl", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  } catch (err) {
    if (ignoreError) return "";
    throw err;
  }
}

/** Executa o launchctl sem lançar exceção, devolvendo sucesso e stderr (para retry). */
function tryLaunchctl(args: string[]): LaunchctlResult {
  try {
    execFileSync("/bin/launchctl", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    return { ok: true, stderr: "" };
  } catch (err) {
    const e = err as { stderr?: string | Buffer };
    return { ok: false, stderr: String(e.stderr ?? "") };
  }
}

async function install(): Promise<void> {
  if (process.platform !== "darwin") {
    console.error(tr("O serviço em segundo plano só existe no macOS (launchd) e no Linux (systemd).", "The background service only exists on macOS (launchd) and Linux (systemd)."));
    process.exit(1);
  }
  const addresses = localAddresses();
  const port = loadConfig({ ...process.env }, { addresses }).port;
  const explicitBind = Boolean(process.env.TERMPAD_HOST?.trim() || process.env.TERMPAD_PUBLIC_URL?.trim());
  const activeHttpsUrl = explicitBind ? null : detectActiveTailscaleHttpsUrl(port);
  const previousEnv = existsSync(plistPath) ? plistEnv(readFileSync(plistPath, "utf8")) : null;
  const serviceEnv = collectServiceEnv(process.env, addresses, activeHttpsUrl, previousEnv);
  const keptAddress = !explicitBind && !activeHttpsUrl && !findTailscaleIp(addresses) && Boolean(serviceEnv.TERMPAD_HOST);
  if (activeHttpsUrl) {
    console.log(tr(`HTTPS do Tailscale ativo (tailscale serve → 127.0.0.1:${port}); mantendo o serviço atrás dele.`, `Tailscale HTTPS is on (tailscale serve → 127.0.0.1:${port}); keeping the service behind it.`));
  }
  const config = loadConfig({ ...process.env, ...serviceEnv }, { addresses });
  const token = config.token ?? loadOrCreateToken(config.tokenFile);

  mkdirSync(logDir, { recursive: true, mode: 0o700 });
  mkdirSync(dirname(plistPath), { recursive: true });

  const keepAwake = process.env.TERMPAD_KEEP_AWAKE !== "0";
  const xml = buildPlistXml({
    // Link fixo do Homebrew (não a pasta versionada), para o serviço não quebrar no `brew upgrade`.
    nodePath: stableNodePath(process.execPath),
    entryPath,
    workingDir: projectDir,
    homeDir: home,
    logDir,
    keepAwake,
    env: serviceEnv,
  });
  writeFileSync(plistPath, xml, { mode: 0o600 });

  // Remove versão anterior se já estiver carregada, espera descarregar e inicia a nova.
  try {
    await reloadLaunchdService(tryLaunchctl, domain, target, plistPath);
  } catch (err) {
    console.error(tr(`Não foi possível iniciar o serviço: ${(err as Error).message}`, `Could not start the service: ${(err as Error).message}`));
    console.error(tr(`Tente de novo em alguns segundos: launchctl bootstrap ${domain} ${plistPath}`, `Try again in a few seconds: launchctl bootstrap ${domain} ${plistPath}`));
    process.exit(1);
  }

  const tailscaleIp = findTailscaleIp(localAddresses());
  console.log(tr(`Serviço ${SERVICE_LABEL} instalado e rodando em segundo plano!`, `Service ${SERVICE_LABEL} installed and running in the background!`));
  console.log(`  plist:      ${plistPath}`);
  console.log(`  logs:       ${join(logDir, "server.log")}`);
  console.log(`  keep-awake: ${keepAwake ? tr("ativo (caffeinate -s: Mac não dorme na tomada)", "on (caffeinate -s: the Mac stays awake while plugged in)") : tr("desativado", "off")}`);
  console.log(
    `  tailscale:  ${tailscaleIp ? tr(`conectado (${tailscaleIp})`, `connected (${tailscaleIp})`) : tr("não detectado agora (ative o Tailscale para acessar na rua)", "not found right now (turn on Tailscale to connect away from home)")}`,
  );
  if (keptAddress) console.log(tr("  ⚠️  Tailscale desligado: mantive o endereço que o iPad já usava. Ligue o Tailscale para o iPad conectar.", "  ⚠️  Tailscale is off: I kept the address the iPad already used. Turn on Tailscale so the iPad can connect."));
  console.log(tr("\nO termpad agora sobe sozinho sempre que o Mac ligar.\n", "\ntermpad now starts by itself whenever the Mac turns on.\n"));
  await printConnectionInfo({ host: config.host, port: config.port, token, publicUrl: config.publicUrl, pairingFile: pairingFileFor(config.tokenFile) });
}

function uninstall(): void {
  if (process.platform !== "darwin") {
    console.error(tr("O serviço em segundo plano só existe no macOS (launchd) e no Linux (systemd).", "The background service only exists on macOS (launchd) and Linux (systemd)."));
    process.exit(1);
  }
  runLaunchctl(["bootout", target], true);
  if (existsSync(plistPath)) unlinkSync(plistPath);
  console.log(tr(`Serviço ${SERVICE_LABEL} parado e removido.`, `Service ${SERVICE_LABEL} stopped and removed.`));
}

/** Avisa se o Node gravado no plist sumiu (só lê ProgramArguments; nada do plist é exibido além disso). */
function warnIfNodeMissing(): void {
  if (!existsSync(plistPath)) return;
  let warning: string | null = null;
  try {
    warning = missingNodeWarning(readFileSync(plistPath, "utf8"));
  } catch {
    return;
  }
  if (warning) console.log(`  ⚠️  ${warning}`);
}

function status(): void {
  if (process.platform !== "darwin") {
    console.error(tr("O serviço em segundo plano só existe no macOS (launchd) e no Linux (systemd).", "The background service only exists on macOS (launchd) and Linux (systemd)."));
    process.exit(1);
  }
  const out = runLaunchctl(["print", target], true);
  if (!out) {
    console.log(tr(`Serviço ${SERVICE_LABEL} não está rodando.`, `Service ${SERVICE_LABEL} is not running.`));
    console.log(existsSync(plistPath) ? tr(`  plist existe em ${plistPath}`, `  plist exists at ${plistPath}`) : tr("  não instalado.", "  not installed."));
    warnIfNodeMissing();
    process.exit(1);
  }
  const pid = out.match(/pid = (\d+)/)?.[1] ?? tr("desconhecido", "unknown");
  const state = out.match(/state = (\S+)/)?.[1] ?? tr("desconhecido", "unknown");
  const tailscaleIp = findTailscaleIp(localAddresses());
  console.log(tr(`Serviço ${SERVICE_LABEL}: ${state} (PID ${pid})`, `Service ${SERVICE_LABEL}: ${state} (PID ${pid})`));
  console.log(`  tailscale: ${tailscaleIp ? tr(`conectado (${tailscaleIp})`, `connected (${tailscaleIp})`) : tr("não detectado", "not found")}`);
  console.log(`  logs:      ${join(logDir, "server.log")}`);
  warnIfNodeMissing();
}

const cmd = process.argv[2];
const linux = process.platform === "linux";
if (process.platform === "win32" && ["install", "uninstall", "status"].includes(cmd ?? "")) {
  try {
    if (cmd === "install") await installWindows();
    else if (cmd === "uninstall") await uninstallWindows();
    else await statusWindows();
  } catch (err) { console.error((err as Error).message); process.exitCode = 1; }
}
else if (cmd === "install") await (linux ? installLinux() : install());
else if (cmd === "uninstall") linux ? uninstallLinux() : uninstall();
else if (cmd === "status") linux ? statusLinux() : status();
else {
  console.error("Uso: node src/service.ts <install|uninstall|status>");
  process.exit(1);
}
