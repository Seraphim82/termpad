/**
 * Rotaciona o token do termpad (`npm run token:rotate`):
 * gera novo token 0600, reinicia o serviço launchd (se instalado) e exibe o novo QR Code.
 */
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { rotateToken } from "./auth.ts";
import { loadConfig } from "./config.ts";
import { plistPathForHome, SERVICE_LABEL } from "./launchd.ts";
import { printConnectionInfo } from "./qr.ts";

const config = loadConfig();
const token = rotateToken(config.tokenFile);
console.log(`Novo token gerado e salvo em ${config.tokenFile} (permissão 0600).`);

if (process.platform === "darwin") {
  const plistPath = plistPathForHome(homedir());
  if (existsSync(plistPath)) {
    const uid = typeof process.getuid === "function" ? process.getuid() : 0;
    const target = `gui/${uid}/${SERVICE_LABEL}`;
    try {
      execFileSync("/bin/launchctl", ["kickstart", "-k", target], { stdio: "ignore" });
      console.log(`Serviço ${SERVICE_LABEL} reiniciado com o novo token.`);
    } catch {
      console.log(`Aviso: reinicie o serviço manualmente com 'npm run service:install'.`);
    }
  }
}

console.log("\nReescaneie no iPad (o token anterior deixou de valer):\n");
await printConnectionInfo({ host: config.host, port: config.port, token });
