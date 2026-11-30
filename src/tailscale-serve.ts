/**
 * Integração opcional com `tailscale serve` para habilitar HTTPS/WSS automático
 * (certificado TLS válido na tailnet, liberando contexto seguro no Safari/PWA).
 */
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";

const TAILSCALE_BIN_CANDIDATES = [
  "/opt/homebrew/bin/tailscale",
  "/usr/local/bin/tailscale",
  "/Applications/Tailscale.app/Contents/MacOS/Tailscale",
  "/usr/bin/tailscale",
];

/** Localiza o binário CLI do Tailscale se estiver instalado. */
export function findTailscaleCli(candidates = TAILSCALE_BIN_CANDIDATES): string | null {
  for (const p of candidates) {
    if (existsSync(p)) return p;
  }
  return null;
}

/** Extrai o nome MagicDNS (`<maquina>.<tailnet>.ts.net`) da saída JSON de `tailscale status --json`. */
export function parseTailscaleDnsName(statusJson: string): string | null {
  try {
    const parsed = JSON.parse(statusJson) as { Self?: { DNSName?: unknown } };
    const raw = typeof parsed?.Self?.DNSName === "string" ? parsed.Self.DNSName.trim() : "";
    const clean = raw.replace(/\.+$/, "").toLowerCase();
    if (!clean || !clean.endsWith(".ts.net") || clean.length <= ".ts.net".length) return null;
    return clean;
  } catch {
    return null;
  }
}

/** Argumentos para publicar o servidor local via HTTPS dentro da tailnet (nunca Funnel público). */
export function buildTailscaleServeArgs(port: number): string[] {
  return ["serve", "--bg", "--https=443", `http://127.0.0.1:${port}`];
}

/** Monta a URL HTTPS com token no fragmento (#t=...). */
export function buildHttpsTermpadUrl(dnsName: string, token: string): string {
  return `https://${dnsName}/#t=${token}`;
}

/** Ativa `tailscale serve --bg --https=443 http://127.0.0.1:<port>` e devolve o DNSName se funcionar. */
export function enableTailscaleHttps(port: number): { ok: true; dnsName: string } | { ok: false; reason: string } {
  const cli = findTailscaleCli();
  if (!cli) return { ok: false, reason: "CLI do Tailscale não encontrada." };
  try {
    console.log("   Configurando `tailscale serve`… (se o Tailscale exibir um link abaixo, abra no navegador para habilitar HTTPS na sua conta)");
    // stdio: "inherit" garante que o link de ativação interativa do Tailscale apareça na tela em vez de travar em silêncio.
    execFileSync(cli, buildTailscaleServeArgs(port), { stdio: "inherit", timeout: 60_000 });
    const statusRaw = execFileSync(cli, ["status", "--json"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    const dnsName = parseTailscaleDnsName(statusRaw);
    if (!dnsName) {
      return { ok: false, reason: "MagicDNS não está ativo nesta tailnet (ative MagicDNS + HTTPS no painel do Tailscale)." };
    }
    return { ok: true, dnsName };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, reason: msg.split("\n")[0] || "falha ao executar tailscale serve" };
  }
}
