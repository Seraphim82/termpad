/**
 * CLI para instalar, remover e verificar o serviço em segundo plano no macOS (launchd).
 * Uso:
 *   npm run service:install
 *   npm run service:uninstall
 *   npm run service:status
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadOrCreateToken } from "./auth.ts";
import { loadConfig } from "./config.ts";
import { buildPlistXml, plistPathForHome, SERVICE_LABEL } from "./launchd.ts";
import { findTailscaleIp } from "./net.ts";
import { localAddresses, printConnectionInfo } from "./qr.ts";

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

function collectTermpadEnv(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of [
    "TERMPAD_HOST",
    "TERMPAD_PORT",
    "TERMPAD_CWD",
    "TERMPAD_SHELL",
    "TERMPAD_SESSION_TTL_MIN",
    "TERMPAD_SCROLLBACK",
    "TERMPAD_TOKEN",
  ]) {
    if (process.env[key]) out[key] = process.env[key]!;
  }
  return out;
}

async function install(): Promise<void> {
  if (process.platform !== "darwin") {
    console.error("O serviço launchd só funciona no macOS.");
    process.exit(1);
  }
  const config = loadConfig();
  const token = config.token ?? loadOrCreateToken(config.tokenFile);

  mkdirSync(logDir, { recursive: true, mode: 0o700 });
  mkdirSync(dirname(plistPath), { recursive: true });

  const keepAwake = process.env.TERMPAD_KEEP_AWAKE !== "0";
  const xml = buildPlistXml({
    nodePath: process.execPath,
    entryPath,
    workingDir: projectDir,
    homeDir: home,
    logDir,
    keepAwake,
    env: collectTermpadEnv(),
  });
  writeFileSync(plistPath, xml, { mode: 0o600 });

  // Remove versão anterior se já estiver carregada e inicia a nova.
  runLaunchctl(["bootout", target], true);
  runLaunchctl(["bootstrap", domain, plistPath]);

  const tailscaleIp = findTailscaleIp(localAddresses());
  console.log(`Serviço ${SERVICE_LABEL} instalado e rodando em segundo plano!`);
  console.log(`  plist:      ${plistPath}`);
  console.log(`  logs:       ${join(logDir, "server.log")}`);
  console.log(`  keep-awake: ${keepAwake ? "ativo (caffeinate -s: Mac não dorme na tomada)" : "desativado"}`);
  console.log(
    `  tailscale:  ${tailscaleIp ? `conectado (${tailscaleIp})` : "não detectado agora (ative o Tailscale para acessar na rua)"}`,
  );
  console.log("\nO termpad agora sobe sozinho sempre que o Mac ligar.\n");
  await printConnectionInfo({ host: config.host, port: config.port, token });
}

function uninstall(): void {
  if (process.platform !== "darwin") {
    console.error("O serviço launchd só funciona no macOS.");
    process.exit(1);
  }
  runLaunchctl(["bootout", target], true);
  if (existsSync(plistPath)) unlinkSync(plistPath);
  console.log(`Serviço ${SERVICE_LABEL} parado e removido.`);
}

function status(): void {
  if (process.platform !== "darwin") {
    console.error("O serviço launchd só funciona no macOS.");
    process.exit(1);
  }
  const out = runLaunchctl(["print", target], true);
  if (!out) {
    console.log(`Serviço ${SERVICE_LABEL} não está rodando.`);
    console.log(existsSync(plistPath) ? `  plist existe em ${plistPath}` : "  não instalado.");
    process.exit(1);
  }
  const pid = out.match(/pid = (\d+)/)?.[1] ?? "desconhecido";
  const state = out.match(/state = (\S+)/)?.[1] ?? "desconhecido";
  const tailscaleIp = findTailscaleIp(localAddresses());
  console.log(`Serviço ${SERVICE_LABEL}: ${state} (PID ${pid})`);
  console.log(`  tailscale: ${tailscaleIp ? `conectado (${tailscaleIp})` : "não detectado"}`);
  console.log(`  logs:      ${join(logDir, "server.log")}`);
}

const cmd = process.argv[2];
if (cmd === "install") await install();
else if (cmd === "uninstall") uninstall();
else if (cmd === "status") status();
else {
  console.error("Uso: node src/service.ts <install|uninstall|status>");
  process.exit(1);
}
