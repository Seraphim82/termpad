/**
 * Geração do arquivo .plist do launchd (macOS) para o termpad iniciar sozinho com o Mac.
 * Lógica pura, sem efeitos colaterais — testada em test/launchd.test.ts.
 */
import { chmodSync, copyFileSync, existsSync, statSync, truncateSync } from "node:fs";
import { join } from "node:path";
import { findTailscaleIp } from "./net.ts";

export const SERVICE_LABEL = "com.termpad.server";
export const DEFAULT_MAX_LOG_BYTES = 5 * 1024 * 1024;

const SERVICE_ENV_KEYS = [
  "TERMPAD_HOST",
  "TERMPAD_PORT",
  "TERMPAD_CWD",
  "TERMPAD_SHELL",
  "TERMPAD_SESSION_TTL_MIN",
  "TERMPAD_SCROLLBACK",
  "TERMPAD_TOKEN",
  "TERMPAD_ALLOWED_HOSTS",
  "TERMPAD_UPLOAD_DIR",
  "TERMPAD_PUBLIC_URL",
] as const;

/**
 * Monta as variáveis TERMPAD_* gravadas no plist do launchd.
 * Se TERMPAD_HOST não foi informado, fixa o IP do Tailscale detectado na instalação
 * para que, após reboot, o servidor faça retry (EADDRNOTAVAIL) em vez de cair em 127.0.0.1.
 * `previousEnv` são os valores do serviço já instalado: com o Tailscale desligado não há o que
 * detectar, então o endereço de antes continua valendo (senão o iPad perderia o acesso).
 */
export function collectServiceEnv(
  env: Record<string, string | undefined>,
  addresses: string[],
  activeHttpsUrl?: string | null,
  previousEnv?: Record<string, string> | null,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of SERVICE_ENV_KEYS) {
    const val = env[key]?.trim();
    if (val) out[key] = val;
  }
  // `tailscale serve` já ativo para esta porta: mantém o HTTPS (escuta só em 127.0.0.1,
  // atrás do proxy) em vez de prender no IP do Tailscale e deixar o proxy sem destino.
  const httpsUrl = activeHttpsUrl?.trim().replace(/\/+$/, "");
  const validHttps = httpsUrl && /^https:\/\/[a-z0-9.-]+\.ts\.net$/i.test(httpsUrl) ? httpsUrl : null;
  if (!out.TERMPAD_HOST && (out.TERMPAD_PUBLIC_URL || validHttps)) {
    out.TERMPAD_HOST = "127.0.0.1";
    if (!out.TERMPAD_PUBLIC_URL && validHttps) out.TERMPAD_PUBLIC_URL = validHttps;
  }
  if (!out.TERMPAD_HOST) {
    const tailscaleIp = findTailscaleIp(addresses);
    if (tailscaleIp) out.TERMPAD_HOST = tailscaleIp;
    else if (previousEnv) Object.assign(out, previousAddress(previousEnv));
  }
  return out;
}

/** Endereço do serviço anterior, só nas duas formas que nós mesmos gravamos (HTTPS do Tailscale ou IP dele). */
function previousAddress(prev: Record<string, string>): Record<string, string> {
  const host = prev.TERMPAD_HOST ?? "";
  const url = prev.TERMPAD_PUBLIC_URL ?? "";
  if (host === "127.0.0.1" && /^https:\/\/[a-z0-9.-]+\.ts\.net$/i.test(url)) return { TERMPAD_HOST: host, TERMPAD_PUBLIC_URL: url };
  if (findTailscaleIp([host]) === host) return { TERMPAD_HOST: host };
  return {};
}

/** Lê de volta as variáveis de ambiente de um plist gerado por nós. */
export function plistEnv(plistXml: string): Record<string, string> {
  const block = /<key>EnvironmentVariables<\/key>\s*<dict>([\s\S]*?)<\/dict>/.exec(plistXml)?.[1] ?? "";
  const out: Record<string, string> = {};
  for (const m of block.matchAll(/<key>([^<]*)<\/key>\s*<string>([^<]*)<\/string>/g)) {
    out[unescapeXml(m[1] ?? "")] = unescapeXml(m[2] ?? "");
  }
  return out;
}

/** Verifica se um plist XML fixa TERMPAD_TOKEN diretamente nas variáveis de ambiente. */
export function plistHasFixedToken(plistXml: string): boolean {
  return /<key>TERMPAD_TOKEN<\/key>/.test(plistXml);
}

/**
 * Rotaciona um arquivo de log quando ultrapassa `maxBytes`, copiando para `<arquivo>.1`
 * e truncando o original em 0 bytes (preserva o file descriptor já aberto pelo launchd).
 */
export function rotateLogIfOversized(logPath: string, maxBytes = DEFAULT_MAX_LOG_BYTES): boolean {
  try {
    if (!existsSync(logPath)) return false;
    if (statSync(logPath).size <= maxBytes) return false;
    copyFileSync(logPath, `${logPath}.1`);
    chmodSync(`${logPath}.1`, 0o600);
    truncateSync(logPath, 0);
    return true;
  } catch {
    return false;
  }
}

/**
 * Garante modo 0600 nos logs do serviço (e nas cópias .1). O launchd cria os arquivos
 * de StandardOutPath antes do processo rodar; isto corrige instalações antigas que
 * nasceram 0644. Não cria arquivos e ignora os que não existem.
 */
export function hardenLogPermissions(logDir: string): void {
  for (const name of ["server.log", "server.err.log", "server.log.1", "server.err.log.1"]) {
    const p = join(logDir, name);
    try {
      if (existsSync(p)) chmodSync(p, 0o600);
    } catch {
      // melhor esforço: nunca derruba o servidor por causa de permissão de log
    }
  }
}

export interface LaunchdOptions {
  label?: string;
  nodePath: string;
  entryPath: string;
  workingDir: string;
  homeDir: string;
  logDir: string;
  /** Quando true, envolve o servidor com `caffeinate -s` (impede repouso do Mac na tomada). */
  keepAwake?: boolean;
  env?: Record<string, string>;
}

/** Escapa caracteres especiais para XML válido em um .plist. */
export function escapeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

/** Desfaz o `escapeXml` (para ler de volta valores do plist gerado por nós). */
export function unescapeXml(value: string): string {
  return value
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&apos;", "'")
    .replaceAll("&amp;", "&");
}

/**
 * Caminho do Node que sobrevive a `brew upgrade`.
 * `process.execPath` aponta para a pasta versionada do Homebrew
 * (ex.: /opt/homebrew/Cellar/node/26.13.1_4/bin/node), que some quando o Node é atualizado,
 * deixando o serviço preso em "spawn" com "No such file or directory".
 * Troca pelo link fixo do Homebrew (`<prefixo>/opt/<fórmula>/bin/node`, ou `<prefixo>/bin/node`
 * para a fórmula `node`), desde que ele exista. Fora do Homebrew devolve o caminho original.
 */
export function stableNodePath(execPath: string, exists: (p: string) => boolean = existsSync): string {
  const m = /^(.+)\/Cellar\/(node(?:@[^/]+)?)\/[^/]+\/bin\/node$/.exec(execPath);
  if (!m) return execPath;
  const [, prefix, formula] = m;
  const candidates = [`${prefix}/opt/${formula}/bin/node`];
  // `<prefixo>/bin/node` pode ser de outra fórmula (ex.: node@22 instalado junto com node).
  if (formula === "node") candidates.push(`${prefix}/bin/node`);
  return candidates.find((c) => exists(c)) ?? execPath;
}

/** Lê do plist o executável do Node que o serviço vai rodar (pulando o `caffeinate -s`). */
export function plistNodePath(plistXml: string): string | null {
  const block = /<key>ProgramArguments<\/key>\s*<array>([\s\S]*?)<\/array>/.exec(plistXml)?.[1];
  if (!block) return null;
  const args = [...block.matchAll(/<string>([^<]*)<\/string>/g)].map((m) => unescapeXml(m[1] ?? ""));
  if (args[0] === "/usr/bin/caffeinate") {
    return args.slice(1).find((a) => !a.startsWith("-")) ?? null;
  }
  return args[0] ?? null;
}

/**
 * Aviso para o `service:status` quando o Node gravado no plist não existe mais
 * (Node atualizado/removido depois do `service:install`). null = está tudo certo.
 */
export function missingNodeWarning(plistXml: string, exists: (p: string) => boolean = existsSync): string | null {
  const nodePath = plistNodePath(plistXml);
  if (!nodePath || exists(nodePath)) return null;
  return (
    `O Node configurado no serviço não existe mais (${nodePath}).\n` +
    "  Provavelmente o Node foi atualizado (ex.: brew upgrade). Para corrigir, rode: npm run service:install"
  );
}

/** Caminho padrão do LaunchAgent do usuário no macOS. */
export function plistPathForHome(homeDir: string, label = SERVICE_LABEL): string {
  return join(homeDir, "Library", "LaunchAgents", `${label}.plist`);
}

/** Gera o conteúdo XML completo do LaunchAgent. */
export function buildPlistXml(opts: LaunchdOptions): string {
  const label = opts.label ?? SERVICE_LABEL;
  const envVars: Record<string, string> = {
    HOME: opts.homeDir,
    PATH: "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin",
    TERMPAD_DAEMON: "1",
    ...opts.env,
  };

  const envEntries = Object.entries(envVars)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(
      ([k, v]) =>
        `    <key>${escapeXml(k)}</key>\n    <string>${escapeXml(v)}</string>`,
    )
    .join("\n");

  const stdoutPath = join(opts.logDir, "server.log");
  const stderrPath = join(opts.logDir, "server.err.log");
  const programArgs = opts.keepAwake
    ? ["/usr/bin/caffeinate", "-s", opts.nodePath, opts.entryPath]
    : [opts.nodePath, opts.entryPath];
  const programArgsXml = programArgs
    .map((arg) => `    <string>${escapeXml(arg)}</string>`)
    .join("\n");

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    "<dict>",
    "  <key>Label</key>",
    `  <string>${escapeXml(label)}</string>`,
    "  <key>ProgramArguments</key>",
    "  <array>",
    programArgsXml,
    "  </array>",
    "  <key>WorkingDirectory</key>",
    `  <string>${escapeXml(opts.workingDir)}</string>`,
    "  <key>EnvironmentVariables</key>",
    "  <dict>",
    envEntries,
    "  </dict>",
    "  <key>RunAtLoad</key>",
    "  <true/>",
    "  <key>KeepAlive</key>",
    "  <true/>",
    "  <key>Umask</key>",
    "  <integer>63</integer>",
    "  <key>StandardOutPath</key>",
    `  <string>${escapeXml(stdoutPath)}</string>`,
    "  <key>StandardErrorPath</key>",
    `  <string>${escapeXml(stderrPath)}</string>`,
    "</dict>",
    "</plist>",
    "",
  ].join("\n");
}

export interface LaunchctlResult {
  ok: boolean;
  stderr: string;
}

export interface ReloadOptions {
  sleep?: (ms: number) => Promise<void>;
  /** Tempo máximo esperando o `bootout` descarregar o serviço. */
  unloadTimeoutMs?: number;
  pollMs?: number;
  bootstrapAttempts?: number;
  retryDelayMs?: number;
}

/** Erros do `launchctl bootstrap` que somem sozinhos quando o serviço antigo termina de sair. */
function isTransientBootstrapError(stderr: string): boolean {
  return /\b5: Input\/output error|\b37: Operation already in progress|service already loaded/i.test(stderr);
}

/**
 * Reinicia o serviço com segurança. O `launchctl bootout` é assíncrono: chamar `bootstrap`
 * logo em seguida falha com "Bootstrap failed: 5: Input/output error" enquanto o serviço
 * antigo ainda está descarregando. Aqui esperamos o `print` deixar de achar o serviço e,
 * se mesmo assim o bootstrap der erro transitório, tentamos de novo algumas vezes.
 */
export async function reloadLaunchdService(
  run: (args: string[]) => LaunchctlResult,
  domain: string,
  target: string,
  plistPath: string,
  opts: ReloadOptions = {},
): Promise<void> {
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const pollMs = opts.pollMs ?? 200;
  const unloadTimeoutMs = opts.unloadTimeoutMs ?? 10_000;
  const attempts = Math.max(1, opts.bootstrapAttempts ?? 5);
  const retryDelayMs = opts.retryDelayMs ?? 1_000;

  run(["bootout", target]);
  for (let waited = 0; waited < unloadTimeoutMs && run(["print", target]).ok; waited += pollMs) {
    await sleep(pollMs);
  }

  let lastErr = "";
  for (let i = 1; i <= attempts; i++) {
    const res = run(["bootstrap", domain, plistPath]);
    if (res.ok) return;
    lastErr = res.stderr.trim() || "launchctl bootstrap falhou";
    if (!isTransientBootstrapError(lastErr) || i === attempts) break;
    await sleep(retryDelayMs);
  }
  throw new Error(lastErr);
}
