/**
 * Mostra os links e o QR Code para parear o iPad sem iniciar outro servidor.
 * Uso: `npm run qr`
 */
import { loadOrCreateToken } from "./auth.ts";
import { loadConfig } from "./config.ts";
import { printConnectionInfo } from "./qr.ts";

const config = loadConfig();
const token = config.token ?? loadOrCreateToken(config.tokenFile);

console.log("Abra no Safari do iPad (ou escaneie o QR Code):\n");
await printConnectionInfo({ host: config.host, port: config.port, token, publicUrl: config.publicUrl });
