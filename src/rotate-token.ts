/**
 * Rotaciona o token do termpad (`npm run token:rotate`):
 * gera novo token 0600, reinicia o serviço (launchd ou systemd, se instalado) e exibe o novo QR Code.
 */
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

const config = loadConfig();
const plistPath = process.platform === "darwin" ? plistPathForHome(homedir()) : null;
const hasPlist = plistPath !== null && existsSync(plistPath);
const fixedInEnv = Boolean(process.env.TERMPAD_TOKEN?.trim());
const unitPath = process.platform === "linux" ? unitPathForHome(homedir()) : null;
const hasUnit = unitPath !== null && existsSync(unitPath);
const fixedInPlist =
  (hasPlist && plistHasFixedToken(readFileSync(plistPath, "utf8"))) || (hasUnit && unitHasFixedToken(readFileSync(unitPath, "utf8")));

if (fixedInEnv || fixedInPlist) {
  console.error("⚠️  ATENÇÃO: TERMPAD_TOKEN está fixo no ambiente ou na configuração do serviço.");
  console.error("   Enquanto TERMPAD_TOKEN estiver definido, o servidor ignora ~/.termpad/token e a rotação não tem efeito.");
  console.error("   Remova TERMPAD_TOKEN (e rode `npm run service:install` se usar serviço) antes de rotacionar.");
  process.exit(1);
}

const token = rotateToken(config.tokenFile);
console.log(`Novo token gerado e salvo em ${config.tokenFile} (permissão 0600).`);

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

if (restartedService) {
  console.log("\nReescaneie no iPad (o token anterior deixou de valer):\n");
} else {
  console.log("\nSe o servidor estiver rodando manualmente (`npm start`), reinicie-o para o novo token valer.");
  console.log("Depois reescaneie no iPad:\n");
}
await printConnectionInfo({ host: config.host, port: config.port, token, publicUrl: config.publicUrl, pairingFile: pairingFileFor(config.tokenFile), openWindow: true });
