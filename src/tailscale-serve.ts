/**
 * Integração opcional com `tailscale serve` para habilitar HTTPS/WSS automático
 * (certificado TLS válido na tailnet, liberando contexto seguro no Safari/PWA).
 */
import { tr } from "./idioma.ts";
import { execFileSync } from "node:child_process";
import { closeSync, existsSync, openSync, readSync } from "node:fs";

const TAILSCALE_BIN_CANDIDATES = [
  "/opt/homebrew/bin/tailscale",
  "/usr/local/bin/tailscale",
  "/Applications/Tailscale.app/Contents/MacOS/Tailscale",
  "/usr/bin/tailscale",
  "C:\\Program Files\\Tailscale\\tailscale.exe",
];

/**
 * Localiza o binário CLI do Tailscale se estiver instalado.
 * `TERMPAD_TAILSCALE_CLI` troca a busca por um caminho fixo (e nunca cai nos caminhos reais):
 * os testes usam isso para nunca mexer no `tailscale serve` de verdade do Mac — antes, o teste
 * do desinstalador desligava o HTTPS real do termpad (`serve --https=443 off`) a cada npm test.
 */
export function findTailscaleCli(
  candidates = TAILSCALE_BIN_CANDIDATES,
  env: Record<string, string | undefined> = process.env,
): string | null {
  const override = env.TERMPAD_TAILSCALE_CLI?.trim();
  if (override !== undefined && override !== "") return existsSync(override) ? override : null;
  for (const p of candidates) {
    if (existsSync(p)) return p;
  }
  return null;
}

function isScript(path: string): boolean {
  let fd: number | undefined;
  try {
    fd = openSync(path, "r");
    const head = Buffer.alloc(2);
    readSync(fd, head, 0, 2, 0);
    return head.toString("latin1") === "#!";
  } catch {
    return true; // não deu para conferir: não serve
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

/**
 * Programa real do Tailscale, para processos que precisam ser encerrados (liberação temporária de
 * porta). O app do Mac instala em /usr/local/bin um script que chama o binário: encerrar o script
 * deixaria o binário órfão com a porta ainda liberada. Só há script = null (não libera).
 */
export function findTailscaleBinary(
  candidates = TAILSCALE_BIN_CANDIDATES,
  env: Record<string, string | undefined> = process.env,
): string | null {
  if (env.TERMPAD_TAILSCALE_CLI?.trim()) return findTailscaleCli(candidates, env);
  return candidates.find((p) => existsSync(p) && !isScript(p)) ?? null;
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

/**
 * Extrai a URL HTTPS ativa de `tailscale serve status --json` que encaminha para `127.0.0.1:<port>`.
 * Retorna ex.: "https://mac.tail1234.ts.net" ou null se não houver proxy ativo para essa porta.
 */
export function parseTailscaleServeHttpsUrl(serveStatusJson: string, port: number): string | null {
  try {
    const parsed = JSON.parse(serveStatusJson) as {
      Web?: Record<string, { Handlers?: Record<string, { Proxy?: unknown }> }>;
    };
    const web = parsed?.Web;
    if (!web || typeof web !== "object") return null;
    const expectedProxy = `http://127.0.0.1:${port}`;
    for (const [hostPort, entry] of Object.entries(web)) {
      const handlers = entry?.Handlers;
      if (!handlers || typeof handlers !== "object") continue;
      for (const h of Object.values(handlers)) {
        if (typeof h?.Proxy === "string" && h.Proxy.replace(/\/+$/, "") === expectedProxy) {
          const host = hostPort.replace(/:443$/, "").toLowerCase();
          if (host.endsWith(".ts.net")) return `https://${host}`;
        }
      }
    }
    return null;
  } catch {
    return null;
  }
}

/** Detecta em tempo real se há um `tailscale serve` ativo apontando para `127.0.0.1:<port>`. */
export function detectActiveTailscaleHttpsUrl(port: number): string | null {
  const cli = findTailscaleCli();
  if (!cli) return null;
  try {
    const raw = execFileSync(cli, ["serve", "status", "--json"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 3_000,
    });
    return parseTailscaleServeHttpsUrl(raw, port);
  } catch {
    return null;
  }
}

/** Ativa `tailscale serve --bg --https=443 http://127.0.0.1:<port>` e devolve o DNSName se funcionar. */
export function enableTailscaleHttps(port: number): { ok: true; dnsName: string } | { ok: false; reason: string } {
  const cli = findTailscaleCli();
  if (!cli) return { ok: false, reason: tr("CLI do Tailscale não encontrada.", "Tailscale command line not found.") };
  try {
    console.log(tr("   Configurando `tailscale serve`… (se o Tailscale exibir um link abaixo, abra no navegador para habilitar HTTPS na sua conta)", "   Setting up `tailscale serve`… (if Tailscale shows a link below, open it in the browser to allow HTTPS on your account)"));
    // stdio: "inherit" garante que o link de ativação interativa do Tailscale apareça na tela em vez de travar em silêncio.
    execFileSync(cli, buildTailscaleServeArgs(port), { stdio: "inherit", timeout: 60_000 });
    const statusRaw = execFileSync(cli, ["status", "--json"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    const dnsName = parseTailscaleDnsName(statusRaw);
    if (!dnsName) {
      return { ok: false, reason: tr("MagicDNS não está ativo nesta tailnet (ative MagicDNS + HTTPS no painel do Tailscale).", "MagicDNS is off on this tailnet (turn on MagicDNS + HTTPS in the Tailscale admin console).") };
    }
    return { ok: true, dnsName };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, reason: msg.split("\n")[0] || tr("falha ao executar tailscale serve", "tailscale serve failed") };
  }
}
