/** `npm run service:install | service:uninstall | service:status` no Linux (systemd de usuário). */
import { tr } from "./idioma.ts";
import { spawnSync } from "node:child_process";
import { chmodSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadOrCreateToken } from "./auth.ts";
import { loadConfig } from "./config.ts";
import { collectServiceEnv, hardenLogPermissions, stableNodePath } from "./launchd.ts";
import { findTailscaleIp } from "./net.ts";
import { pairingFileFor } from "./pairing.ts";
import { localAddresses, printConnectionInfo } from "./qr.ts";
import {
  buildUnit,
  missingUnitNodeWarning,
  readUnitStatus,
  reloadUnits,
  type RunResult,
  startUnit,
  stopUnit,
  SYSTEMCTL,
  SYSTEMD_UNIT,
  unitEnv,
  unitPathForHome,
  userBusEnv,
} from "./systemd.ts";
import { detectActiveTailscaleHttpsUrl } from "./tailscale-serve.ts";

const projectDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const home = homedir();
const logDir = join(home, ".termpad");
const unitPath = unitPathForHome(home);

/** Sem timeout curto: `restart` espera as abas abertas encerrarem. */
export function runCommand(file: string, args: string[]): RunResult {
  const r = spawnSync(file, args, {
    encoding: "utf8",
    env: { ...userBusEnv(process.env, userInfo().uid), LC_ALL: "C" },
    timeout: 120_000,
  });
  return { ok: r.status === 0, stdout: r.stdout ?? "", stderr: r.stderr || (r.error?.message ?? "") };
}

function requireSystemd(): void {
  const why = !existsSync(SYSTEMCTL) ? tr("o systemctl não existe aqui", "systemctl does not exist here") : readUnitStatus(runCommand) ? null : tr("o systemd do usuário não respondeu", "the user systemd did not answer");
  if (why === null) return;
  console.error(tr(`O serviço automático precisa do systemd de usuário, e ${why}.`, `The automatic service needs the user systemd, and ${why}.`));
  console.error(tr("Sem ele, inicie o termpad à mão: npm start", "Without it, start termpad by hand: npm start"));
  process.exit(1);
}

function tailscaleLine(): string {
  const ip = findTailscaleIp(localAddresses());
  return ip ? tr(`conectado (${ip})`, `connected (${ip})`) : tr("não detectado agora", "not found right now");
}

export async function installLinux(): Promise<void> {
  requireSystemd();
  const addresses = localAddresses();
  const port = loadConfig({ ...process.env }, { addresses }).port;
  const explicitBind = Boolean(process.env.TERMPAD_HOST?.trim() || process.env.TERMPAD_PUBLIC_URL?.trim());
  const previousEnv = existsSync(unitPath) ? unitEnv(readFileSync(unitPath, "utf8")) : null;
  const serviceEnv = collectServiceEnv(process.env, addresses, explicitBind ? null : detectActiveTailscaleHttpsUrl(port), previousEnv);
  const config = loadConfig({ ...process.env, ...serviceEnv }, { addresses });
  const token = config.token ?? loadOrCreateToken(config.tokenFile);

  mkdirSync(logDir, { recursive: true, mode: 0o700 });
  // Os logs nascem 0600 aqui, antes de o systemd abri-los.
  for (const name of ["server.log", "server.err.log"]) closeSync(openSync(join(logDir, name), "a", 0o600));
  hardenLogPermissions(logDir);
  const unit = buildUnit({
    nodePath: stableNodePath(process.execPath),
    entryPath: join(projectDir, "src", "main.ts"),
    workingDir: projectDir,
    homeDir: home,
    logDir,
    env: serviceEnv,
  });
  mkdirSync(dirname(unitPath), { recursive: true });
  writeFileSync(unitPath, unit, { mode: 0o600 });
  chmodSync(unitPath, 0o600); // pode levar TERMPAD_TOKEN; `mode` só vale para arquivo novo

  let linger: boolean;
  try {
    ({ linger } = startUnit(runCommand));
  } catch (err) {
    console.error(tr(`Não foi possível iniciar o serviço: ${(err as Error).message}`, `Could not start the service: ${(err as Error).message}`));
    console.error(tr(`Veja o motivo com: systemctl --user status ${SYSTEMD_UNIT}`, `See why with: systemctl --user status ${SYSTEMD_UNIT}`));
    process.exit(1);
  }
  await new Promise((r) => setTimeout(r, 1_500));
  const st = readUnitStatus(runCommand);
  if (st?.active !== "active") {
    console.error(tr(`O serviço foi instalado, mas não ficou de pé (${st?.active ?? "sem resposta"}).`, `The service was installed but did not stay up (${st?.active ?? "no answer"}).`));
    console.error(tr(`Veja o motivo em: ${join(logDir, "server.err.log")}`, `See why in: ${join(logDir, "server.err.log")}`));
    process.exit(1);
  }

  console.log(tr(`Serviço ${SYSTEMD_UNIT} instalado e rodando em segundo plano!`, `Service ${SYSTEMD_UNIT} installed and running in the background!`));
  console.log(`  unit:       ${unitPath}`);
  console.log(`  logs:       ${join(logDir, "server.log")}`);
  console.log(`  tailscale:  ${tailscaleLine()}`);
  if (linger) {
    console.log(tr("\nO termpad agora sobe sozinho sempre que esta máquina ligar, mesmo sem ninguém entrar na conta.\n", "\ntermpad now starts by itself whenever this machine turns on, even if nobody signs in.\n"));
  } else {
    console.log(tr("\n⚠️  O serviço só roda enquanto você estiver com a sessão aberta. Para subir junto com a máquina, rode:", "\n⚠️  The service only runs while you are signed in. To start it with the machine, run:"));
    console.log(`     sudo loginctl enable-linger ${userInfo().username}\n`);
  }
  await printConnectionInfo({ host: config.host, port: config.port, token, publicUrl: config.publicUrl, pairingFile: pairingFileFor(config.tokenFile) });
}

export function uninstallLinux(): void {
  // Tira o arquivo mesmo sem systemd respondendo: senão o serviço voltaria no próximo boot.
  stopUnit(runCommand);
  if (existsSync(unitPath)) unlinkSync(unitPath);
  reloadUnits(runCommand);
  const st = readUnitStatus(runCommand);
  if (st && (st.active === "active" || st.pid > 0)) {
    console.error(tr(`O serviço ${SYSTEMD_UNIT} ainda está rodando (PID ${st.pid}). Pare com: systemctl --user stop ${SYSTEMD_UNIT}`, `Service ${SYSTEMD_UNIT} is still running (PID ${st.pid}). Stop it with: systemctl --user stop ${SYSTEMD_UNIT}`));
    process.exit(1);
  }
  console.log(tr(`Serviço ${SYSTEMD_UNIT} parado e removido.`, `Service ${SYSTEMD_UNIT} stopped and removed.`));
}

export function statusLinux(): void {
  requireSystemd();
  const st = readUnitStatus(runCommand)!;
  const warning = existsSync(unitPath) ? missingUnitNodeWarning(readFileSync(unitPath, "utf8")) : null;
  if (st.active === "active") {
    console.log(tr(`Serviço ${SYSTEMD_UNIT}: ${st.sub} (PID ${st.pid})`, `Service ${SYSTEMD_UNIT}: ${st.sub} (PID ${st.pid})`));
    console.log(`  tailscale: ${tailscaleLine()}`);
  } else {
    console.log(tr(`Serviço ${SYSTEMD_UNIT} não está rodando (${st.installed ? `${st.active}/${st.sub}` : "não instalado"}).`, `Service ${SYSTEMD_UNIT} is not running (${st.installed ? `${st.active}/${st.sub}` : "not installed"}).`));
  }
  console.log(`  logs:      ${join(logDir, "server.log")}`);
  if (warning) console.log(`  ⚠️  ${warning}`);
  if (st.active !== "active") process.exit(1);
}
