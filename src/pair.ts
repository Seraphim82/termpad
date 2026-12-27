/**
 * Mostra o QR Code (e opcionalmente o link completo com `--show-link`) para parear o iPad
 * sem iniciar outro servidor.
 * Uso: `npm run qr`, `npm run qr -- --show-link` ou `npm run qr -- --no-window`
 * (no Mac, o QR grande também abre numa janela do navegador; some quando o código vence).
 */
import { tr } from "./idioma.ts";
import { pairingFileFor } from "./pairing.ts";
import { loadOrCreateToken } from "./auth.ts";
import { loadConfig } from "./config.ts";
import { parseQrCliArgs, printConnectionInfo } from "./qr.ts";

const { showLink, noWindow } = parseQrCliArgs(process.argv.slice(2));
const config = loadConfig();
const token = config.token ?? loadOrCreateToken(config.tokenFile);

console.log(tr("Escaneie o QR Code no iPad:\n", "Scan the QR code with the iPad:\n"));
await printConnectionInfo({ host: config.host, port: config.port, token, publicUrl: config.publicUrl, showLink, pairingFile: pairingFileFor(config.tokenFile), openWindow: !noWindow });
