/**
 * Endereços locais e QR Code no terminal para parear o iPad sem digitar nada.
 */
import { idioma, tr } from "./idioma.ts";
import { networkInterfaces } from "node:os";
import QRCode from "qrcode";
import { findTailscaleIp, isTailscaleIp } from "./net.ts";
import { buildHttpsTermpadUrl, detectActiveTailscaleHttpsUrl } from "./tailscale-serve.ts";
import { dirname, join } from "node:path";
import { createPairingCode, PAIRING_TTL_MS } from "./pairing.ts";
import { openQrWindow, qrWindowErrorText, qrWindowSkipReason } from "./qr-window.ts";

/** IPs IPv4 desta máquina (Wi-Fi, Tailscale etc.), sem o loopback. */
export function localAddresses(): string[] {
  return Object.values(networkInterfaces())
    .flat()
    .filter((a) => a && a.family === "IPv4" && !a.internal)
    .map((a) => a!.address);
}

/** Prefere IP do Tailscale (100.64.0.0/10, funciona fora de casa); senão usa o primeiro da rede local. */
export function pickPrimaryAddress(hosts: string[]): string | null {
  return findTailscaleIp(hosts) ?? hosts[0] ?? null;
}

/** Monta a URL completa do termpad com o token no fragmento (#t=...). */
export function buildTermpadUrl(host: string, port: number, token: string): string {
  return `http://${host}:${port}/#t=${token}`;
}

/** Gera o QR Code compacto (blocos Unicode) pronto para imprimir no terminal. */
export async function renderTerminalQr(url: string): Promise<string> {
  // Correção "L": menos módulos no mesmo espaço = quadradinhos maiores, mais fácil para a câmera.
  return QRCode.toString(url, { type: "terminal", small: true, errorCorrectionLevel: "L" });
}

export interface ConnectionResolution {
  urls: string[];
  primaryUrl: string | null;
  primaryLabel: string | null;
  warning: string | null;
}

/**
 * Resolve quais URLs devem ser exibidas ao usuário (função pura testável).
 * - Se `publicUrl` ou `httpsDnsName` estiver ativo, usa somente a URL HTTPS.
 * - Se o host for loopback (`127.0.0.1` / `::1`) sem URL pública, não gera QR inútil.
 */
export function resolveConnectionUrls(opts: {
  host: string;
  port: number;
  token: string;
  addresses: string[];
  publicUrl?: string | null;
  httpsDnsName?: string | null;
}): ConnectionResolution {
  const cleanPublic = opts.publicUrl?.trim().replace(/\/+$/, "");
  if (cleanPublic) {
    const url = `${cleanPublic}/#t=${opts.token}`;
    return {
      urls: [url],
      primaryUrl: url,
      primaryLabel: `HTTPS Tailscale — ${cleanPublic.replace(/^https?:\/\//, "")}`,
      warning: null,
    };
  }
  if (opts.httpsDnsName) {
    const url = buildHttpsTermpadUrl(opts.httpsDnsName, opts.token);
    return {
      urls: [url],
      primaryUrl: url,
      primaryLabel: `HTTPS Tailscale — ${opts.httpsDnsName}`,
      warning: null,
    };
  }
  if (opts.host === "127.0.0.1" || opts.host === "::1" || opts.host === "localhost") {
    return {
      urls: [],
      primaryUrl: null,
      primaryLabel: null,
      warning:
        tr("O servidor só aceita conexões deste computador (127.0.0.1). Para conectar do iPad, ative o Tailscale/HTTPS com `npm run setup`.", "The server only accepts connections from this computer (127.0.0.1). To connect from the iPad, turn on Tailscale/HTTPS with `npm run setup`."),
    };
  }
  const hosts = opts.host === "0.0.0.0" ? opts.addresses : [opts.host];
  if (hosts.length === 0) {
    return {
      urls: [],
      primaryUrl: null,
      primaryLabel: null,
      warning: tr("Nenhuma interface de rede disponível para parear o iPad. Conecte o Wi-Fi ou Tailscale.", "No network available to pair the iPad. Connect to Wi-Fi or Tailscale."),
    };
  }
  const urls = hosts.map((h) => buildTermpadUrl(h, opts.port, opts.token));
  const primary = pickPrimaryAddress(hosts);
  const primaryUrl = primary ? buildTermpadUrl(primary, opts.port, opts.token) : null;
  const primaryLabel = primary
    ? `${isTailscaleIp(primary) ? "Tailscale" : tr("rede local", "local network")} — ${primary}`
    : null;
  return { urls, primaryUrl, primaryLabel, warning: null };
}

/** Interpreta argumentos de CLI do `npm run qr` (função pura testável). */
export function parseQrCliArgs(argv: string[]): { showLink: boolean; noWindow: boolean } {
  return { showLink: argv.includes("--show-link"), noWindow: argv.includes("--no-window") };
}

/** Remove o fragmento `#t=...` de uma URL para exibição segura sem expor o token. */
export function stripTokenFragment(url: string): string {
  return url.replace(/#[tp]=.*$/, "");
}

/** Troca o token permanente (`#t=`) pelo código de pareamento de uso único (`#p=`). */
export function withPairingCode(url: string, code: string): string {
  return url.replace(/#t=.*$/, `#p=${code}`);
}

/** Imprime os links e o QR Code do endereço principal para abrir no iPad. */
export async function printConnectionInfo(opts: {
  host: string;
  port: number;
  token: string;
  publicUrl?: string | null;
  httpsDnsName?: string | null;
  /**
   * Mostra o link completo com `#t=TOKEN` em texto. Padrão false em TODOS os comandos
   * (setup, service:install, token:rotate, npm start, update): o token só aparece dentro do
   * QR Code, ou com `npm run qr -- --show-link`.
   */
  showLink?: boolean;
  /**
   * Arquivo do código de pareamento (~/.termpad/pairing.json). Com ele, o QR leva um código de
   * uso único que vale 3 minutos (`#p=`) em vez do token permanente: um print do QR depois não
   * serve para nada. Sem ele, mantém o formato antigo (`#t=`).
   */
  pairingFile?: string;
  /**
   * No Mac, abre também o QR grande e nítido numa janela do navegador (só com o código de
   * pareamento `#p=`, nunca com o token). Ligado em `npm run qr`, `setup` e `token:rotate`;
   * desligue com `--no-window` ou TERMPAD_QR_WINDOW=0.
   */
  openWindow?: boolean;
}): Promise<void> {
  const showLink = opts.showLink ?? false;
  const detectedHttps =
    !opts.publicUrl && !opts.httpsDnsName ? detectActiveTailscaleHttpsUrl(opts.port) : null;
  const res = resolveConnectionUrls({
    host: opts.host,
    port: opts.port,
    token: opts.token,
    addresses: localAddresses(),
    publicUrl: opts.publicUrl ?? detectedHttps,
    httpsDnsName: opts.httpsDnsName,
  });

  if (res.warning) {
    console.log(`⚠️  ${res.warning}`);
    return;
  }
  let expiresAt = 0;
  if (opts.pairingFile && res.primaryUrl) {
    const created = createPairingCode(opts.pairingFile);
    const code = created.code;
    expiresAt = created.expiresAt;
    res.urls = res.urls.map((u) => withPairingCode(u, code));
    res.primaryUrl = withPairingCode(res.primaryUrl, code);
  }
  if (!process.stdout.isTTY) {
    console.error(tr("⚠️  Aviso: a saída não é um terminal interativo; evite colar o QR/token em chats ou logs.", "⚠️  Warning: the output is not an interactive terminal; do not paste the QR/token into chats or logs."));
  }
  for (const u of res.urls) {
    console.log(showLink ? `  ${u}` : tr(`  ${stripTokenFragment(u)}  (use --show-link para ver o link completo)`, `  ${stripTokenFragment(u)}  (use --show-link to see the full link)`));
  }
  if (res.primaryUrl && res.primaryLabel) {
    console.log(tr(`\nAponte a câmera do iPad para este QR Code (${res.primaryLabel}):\n`, `\nPoint the iPad camera at this QR code (${res.primaryLabel}):\n`));
    console.log(await renderTerminalQr(res.primaryUrl));
    if (opts.pairingFile) {
      console.log(
        tr(`⏱️  Este QR vale ${PAIRING_TTL_MS / 60_000} minutos e para UM aparelho. Para outro aparelho (ou se expirar), rode: npm run qr`, `⏱️  This QR lasts ${PAIRING_TTL_MS / 60_000} minutes and works for ONE device. For another device (or if it expires), run: npm run qr`),
      );
    }
    const skip = qrWindowSkipReason({
      platform: process.platform,
      isTTY: Boolean(process.stdout.isTTY),
      env: process.env,
      url: res.primaryUrl,
      noWindow: !opts.openWindow,
    });
    if (skip === null && opts.pairingFile) {
      try {
        await openQrWindow({ url: res.primaryUrl, expiresAt, label: res.primaryLabel, dir: join(dirname(opts.pairingFile), "qr") });
        console.log(tr("🪟 Abri o QR grande numa janela do navegador (mais fácil para a câmera). Ela some sozinha quando o código vencer.", "🪟 I opened a large QR in a browser window (easier for the camera). It disappears when the code expires."));
      } catch (err) {
        if (idioma() === "en") console.log(`(Could not open the large QR window: ${qrWindowErrorText(err)}. Use the QR above.)`);
        else console.log(`(Não consegui abrir a janela do QR grande: ${qrWindowErrorText(err)}. Use o QR acima.)`);
      }
    } else if (opts.openWindow && process.platform === "darwin") {
      // Pedido de janela que não vai abrir: diz por quê (antes era silencioso).
      if (idioma() === "en") console.log(`(Large QR window not opened: ${skip ?? "no one-time code (#p=)"}.)`);
      else console.log(`(Janela do QR grande não aberta: ${skip ?? "sem o código de uso único (#p=)"}.)`);
    }
  }
  if (!res.primaryUrl?.startsWith("https://")) {
    console.log(tr("(IPs 100.64.0.0/10 são do Tailscale: funcionam fora de casa.)", "(100.64.0.0/10 addresses belong to Tailscale: they work away from home.)"));
  }
}
