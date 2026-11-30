/**
 * Endereços locais e QR Code no terminal para parear o iPad sem digitar nada.
 */
import { networkInterfaces } from "node:os";
import QRCode from "qrcode";
import { findTailscaleIp, isTailscaleIp } from "./net.ts";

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
  return QRCode.toString(url, { type: "terminal", small: true });
}

import { buildHttpsTermpadUrl } from "./tailscale-serve.ts";

/** Imprime os links e o QR Code do endereço principal para abrir no iPad. */
export async function printConnectionInfo(opts: {
  host: string;
  port: number;
  token: string;
  httpsDnsName?: string | null;
}): Promise<void> {
  if (opts.httpsDnsName) {
    const httpsUrl = buildHttpsTermpadUrl(opts.httpsDnsName, opts.token);
    console.log(`  ${httpsUrl}  (HTTPS via Tailscale Serve ✅)`);
    console.log(`\nAponte a câmera do iPad para este QR Code (HTTPS Tailscale — ${opts.httpsDnsName}):\n`);
    console.log(await renderTerminalQr(httpsUrl));
    return;
  }
  const hosts = opts.host === "0.0.0.0" ? localAddresses() : [opts.host];
  if (hosts.length === 0) {
    console.log(`  http://127.0.0.1:${opts.port}/#t=${opts.token}`);
    return;
  }
  for (const h of hosts) {
    console.log(`  ${buildTermpadUrl(h, opts.port, opts.token)}`);
  }
  const primary = pickPrimaryAddress(hosts);
  if (primary) {
    const primaryUrl = buildTermpadUrl(primary, opts.port, opts.token);
    const label = isTailscaleIp(primary) ? "Tailscale" : "rede local";
    console.log(`\nAponte a câmera do iPad para este QR Code (${label} — ${primary}):\n`);
    console.log(await renderTerminalQr(primaryUrl));
  }
  console.log("(IPs 100.x.x.x são do Tailscale: funcionam fora de casa.)");
}
