/**
 * Mostra o QR Code (e opcionalmente o link completo com `--show-link`) para parear o iPad
 * sem iniciar outro servidor.
 * Uso: `npm run qr` ou `npm run qr -- --show-link`
 */
import { pairingFileFor } from "./pairing.ts";
import { loadOrCreateToken } from "./auth.ts";
import { loadConfig } from "./config.ts";
import { parseQrCliArgs, printConnectionInfo } from "./qr.ts";

const { showLink } = parseQrCliArgs(process.argv.slice(2));
const config = loadConfig();
const token = config.token ?? loadOrCreateToken(config.tokenFile);

console.log("Escaneie o QR Code no iPad:\n");
await printConnectionInfo({ host: config.host, port: config.port, token, publicUrl: config.publicUrl, showLink, pairingFile: pairingFileFor(config.tokenFile) });
