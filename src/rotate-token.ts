/**
 * Rotaciona o token do termpad (`npm run token:rotate`):
 * gera novo token 0600, reinicia o serviço (launchd ou systemd, se instalado) e exibe o novo QR Code.
 */
import { WindowsService, rotateWindowsToken } from "./service-windows.ts";
import { tr } from "./idioma.ts";
import { pairingFileFor } from "./pairing.ts";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { rotateToken } from "./auth.ts";
import { loadConfig } from "./config.ts";
import { plistHasFixedToken, plistPathForHome, SERVICE_LABEL } from "./launchd.ts";
import { printConnectionInfo } from "./qr.ts";
import { runCommand } from "./service-linux.ts";
import { SYSTEMCTL, SYSTEMD_UNIT, unitHasFixedToken, unitPathForHome } from "./systemd.ts";

const windows = process.platform === "win32" ? new WindowsService() : null;
const windowsConfig = windows?.config();
const config = loadConfig(windows ? { ...process.env, ...windowsConfig?.env, USERPROFILE: windows.home } : process.env);
const plistPath = process.platform === "darwin" ? plistPathForHome(homedir()) : null;
const hasPlist = plistPath !== null && existsSync(plistPath);
const say = (pt: string, en: string) => windows ? tr(pt, en) : pt;
const fixedInEnv = Boolean(process.env.TERMPAD_TOKEN?.trim());
const unitPath = process.platform === "linux" ? unitPathForHome(homedir()) : null;
const hasUnit = unitPath !== null && existsSync(unitPath);
const fixedInPlist =
  (hasPlist && plistHasFixedToken(readFileSync(plistPath, "utf8"))) || (hasUnit && unitHasFixedToken(readFileSync(unitPath, "utf8")));

if (fixedInEnv || fixedInPlist || windowsConfig?.env.TERMPAD_TOKEN?.trim()) {
  console.error(say("⚠️  ATENÇÃO: TERMPAD_TOKEN está fixo no ambiente ou na configuração do serviço.", "⚠️ TERMPAD_TOKEN is fixed in the environment or service configuration."));
  console.error(say("   Enquanto TERMPAD_TOKEN estiver definido, o servidor ignora ~/.termpad/token e a rotação não tem efeito.", "   While TERMPAD_TOKEN is set, the server ignores ~/.termpad/token and rotation has no effect."));
  console.error(say("   Remova TERMPAD_TOKEN (e rode `npm run service:install` se usar serviço) antes de rotacionar.", "   Remove TERMPAD_TOKEN (and run npm run service:install if using a service) before rotating."));
  process.exit(1);
}

const windowsRotation = windows ? await rotateWindowsToken(windows) : null;
const token = windowsRotation?.token ?? rotateToken(config.tokenFile);
console.log(windows ? tr(`Novo token salvo em ${config.tokenFile}, só para esta conta.`, `New token saved in ${config.tokenFile}, for this account only.`) : `Novo token gerado e salvo em ${config.tokenFile} (permissão 0600).`);

let restartedService = false;
if (hasPlist) {
  const uid = typeof process.getuid === "function" ? process.getuid() : 0;
  const target = `gui/${uid}/${SERVICE_LABEL}`;
  try {
    execFileSync("/bin/launchctl", ["kickstart", "-k", target], { stdio: "ignore" });
    restartedService = true;
    console.log(`Serviço ${SERVICE_LABEL} reiniciado com o novo token (todas as abas abertas foram encerradas).`);
  } catch {
    console.log(`Aviso: reinicie o serviço manualmente com 'npm run service:install'.`);
  }
}
if (hasUnit) {
  restartedService = runCommand(SYSTEMCTL, ["--user", "restart", SYSTEMD_UNIT]).ok;
  console.log(
    restartedService
      ? `Serviço ${SYSTEMD_UNIT} reiniciado com o novo token (todas as abas abertas foram encerradas).`
      : "Aviso: reinicie o serviço manualmente com 'npm run service:install'.",
  );
}

if (windowsRotation?.restarted) {
  restartedService = true;
  console.log(tr("Serviço reiniciado com o novo token (as abas foram encerradas).", "Service restarted with the new token (tabs were closed)."));
}

if (restartedService) {
  console.log(say("\nReescaneie no iPad (o token anterior deixou de valer):\n", "\nScan again on the iPad (the previous token no longer works):\n"));
} else {
  console.log(say("\nSe o servidor estiver rodando manualmente (`npm start`), reinicie-o para o novo token valer.", "\nIf the server is running manually (npm start), restart it to use the new token."));
  console.log(say("Depois reescaneie no iPad:\n", "Then scan again on the iPad:\n"));
}
await printConnectionInfo({ host: config.host, port: config.port, token, publicUrl: config.publicUrl, pairingFile: pairingFileFor(config.tokenFile), openWindow: true });
