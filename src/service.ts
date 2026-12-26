/**
 * CLI para instalar, remover e verificar o serviço em segundo plano: launchd no macOS (aqui) e
 * systemd de usuário no Linux (service-linux.ts).
 * Uso:
 *   npm run service:install
 *   npm run service:uninstall
 *   npm run service:status
 */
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
    console.error("O serviço em segundo plano só existe no macOS (launchd) e no Linux (systemd).");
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
    console.log(`HTTPS do Tailscale ativo (tailscale serve → 127.0.0.1:${port}); mantendo o serviço atrás dele.`);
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
    console.error(`Não foi possível iniciar o serviço: ${(err as Error).message}`);
    console.error(`Tente de novo em alguns segundos: launchctl bootstrap ${domain} ${plistPath}`);
    process.exit(1);
  }

  const tailscaleIp = findTailscaleIp(localAddresses());
  console.log(`Serviço ${SERVICE_LABEL} instalado e rodando em segundo plano!`);
  console.log(`  plist:      ${plistPath}`);
  console.log(`  logs:       ${join(logDir, "server.log")}`);
  console.log(`  keep-awake: ${keepAwake ? "ativo (caffeinate -s: Mac não dorme na tomada)" : "desativado"}`);
  console.log(
    `  tailscale:  ${tailscaleIp ? `conectado (${tailscaleIp})` : "não detectado agora (ative o Tailscale para acessar na rua)"}`,
  );
  if (keptAddress) console.log("  ⚠️  Tailscale desligado: mantive o endereço que o iPad já usava. Ligue o Tailscale para o iPad conectar.");
  console.log("\nO termpad agora sobe sozinho sempre que o Mac ligar.\n");
  await printConnectionInfo({ host: config.host, port: config.port, token, publicUrl: config.publicUrl, pairingFile: pairingFileFor(config.tokenFile) });
}

function uninstall(): void {
  if (process.platform !== "darwin") {
    console.error("O serviço em segundo plano só existe no macOS (launchd) e no Linux (systemd).");
    process.exit(1);
  }
  runLaunchctl(["bootout", target], true);
  if (existsSync(plistPath)) unlinkSync(plistPath);
  console.log(`Serviço ${SERVICE_LABEL} parado e removido.`);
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
    console.error("O serviço em segundo plano só existe no macOS (launchd) e no Linux (systemd).");
    process.exit(1);
  }
  const out = runLaunchctl(["print", target], true);
  if (!out) {
    console.log(`Serviço ${SERVICE_LABEL} não está rodando.`);
    console.log(existsSync(plistPath) ? `  plist existe em ${plistPath}` : "  não instalado.");
    warnIfNodeMissing();
    process.exit(1);
  }
  const pid = out.match(/pid = (\d+)/)?.[1] ?? "desconhecido";
  const state = out.match(/state = (\S+)/)?.[1] ?? "desconhecido";
  const tailscaleIp = findTailscaleIp(localAddresses());
  console.log(`Serviço ${SERVICE_LABEL}: ${state} (PID ${pid})`);
  console.log(`  tailscale: ${tailscaleIp ? `conectado (${tailscaleIp})` : "não detectado"}`);
  console.log(`  logs:      ${join(logDir, "server.log")}`);
  warnIfNodeMissing();
}

const cmd = process.argv[2];
const linux = process.platform === "linux";
if (cmd === "install") await (linux ? installLinux() : install());
else if (cmd === "uninstall") linux ? uninstallLinux() : uninstall();
else if (cmd === "status") linux ? statusLinux() : status();
else {
  console.error("Uso: node src/service.ts <install|uninstall|status>");
  process.exit(1);
}
