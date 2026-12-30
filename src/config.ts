/**
 * Configuração do termpad, lida de variáveis de ambiente.
 * Tudo tem um padrão seguro; nada é obrigatório.
 */
import { isPowerShell, windowsShell, windowsShellArgs } from "./windows-shell.ts";
import { homedir, userInfo } from "node:os";
import { basename, join } from "node:path";
import { findTailscaleIp } from "./net.ts";
import { localAddresses } from "./qr.ts";

export interface Config {
  /** Endereço de escuta. Padrão seguro: IP do Tailscale (se ativo) ou 127.0.0.1. */
  host: string;
  /** Porta HTTP/WebSocket. */
  port: number;
  /** Shell que abre em cada sessão. */
  shell: string;
  /** Argumentos do shell ("-l" = login shell, carrega seu PATH do .zprofile). */
  shellArgs: string[];
  /** Pasta onde a sessão começa. */
  cwd: string;
  /** Token fixo vindo do ambiente (opcional; senão é gerado e salvo em disco). */
  token: string | undefined;
  /** Arquivo onde o token gerado fica guardado. */
  tokenFile: string;
  /** Pasta onde os arquivos enviados do iPad são salvos. */
  uploadDir: string;
  /** Pasta raiz permitida para downloads Mac → iPad (padrão $HOME). */
  downloadDir: string;
  /** Raiz permitida do navegador/editor de arquivos (padrão $HOME; TERMPAD_FILES_DIR=off desliga). */
  filesDir: string | undefined;
  /** Onde ficam as versões anteriores dos arquivos salvos pelo editor (para Desfazer). */
  backupDir: string;
  /** Tempo que uma sessão sem ninguém conectado continua viva (ms). */
  sessionTtlMs: number;
  /** Quanto da saída recente guardamos para reexibir ao reconectar (caracteres). */
  scrollbackChars: number;
  /** Hostnames extras aceitos no header Host (proteção anti-DNS rebinding). */
  allowedHosts: string[];
  /** URL pública opcional (ex.: https://<mac>.<tailnet>.ts.net via tailscale serve). */
  publicUrl: string | undefined;
}

type Env = Record<string, string | undefined>;

/**
 * Por quanto tempo (em minutos, contados da última atividade) uma sessão sem o iPad
 * conectado continua viva. 24 h: dá para fechar o iPad, dormir e continuar no dia seguinte.
 */
export const DEFAULT_SESSION_TTL_MIN = 24 * 60;

/** Converte um texto em inteiro positivo; usa o padrão se for inválido. */
export function parsePositiveInt(value: string | undefined, fallback: number): number {
  if (value === undefined || value.trim() === "") return fallback;
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

/** Retorna um aviso visível quando o servidor é exposto em todas as interfaces sem TLS. */
export function insecureBindWarning(host: string): string | null {
  if (host === "0.0.0.0" || host === "::") {
    return (
      `⚠️  AVISO: termpad escutando em ${host} sem criptografia (HTTP). ` +
      `Em Wi-Fi público o token pode ser capturado; prefira Tailscale ou 'tailscale serve --https=443'.`
    );
  }
  return null;
}

/** Raiz do editor de arquivos: vazio = $HOME; "off"/"0"/"false" = desligado. */
export function parseFilesDir(value: string | undefined, home: string): string | undefined {
  const v = value?.trim() ?? "";
  if (v === "") return home;
  if (/^(off|0|false|no)$/i.test(v)) return undefined;
  return v;
}

/** Shell quando nada foi informado: o do cadastro do usuário no Linux (o /bin/zsh pode nem existir). */
export function defaultShell(platform: NodeJS.Platform = process.platform, loginShell: () => string | null = () => userInfo().shell): string {
  if (platform === "win32") return windowsShell();
  if (platform !== "linux") return "/bin/zsh";
  try {
    const shell = loginShell();
    if (shell?.startsWith("/") && !/\/(nologin|false)$/.test(shell)) return shell;
  } catch {
    // usuário sem cadastro (container)
  }
  return "/bin/bash";
}

/** Nome do shell para o nome automático da aba ("bash 1"). A mesma lista está em `restoredTabName` (public/workspaces.js). */
export function shellTabName(shell: string): string {
  if (isPowerShell(shell)) return "PowerShell";
  const name = basename(shell);
  return ["zsh", "bash", "fish", "sh", "dash", "ksh"].includes(name) ? name : "shell";
}

/** Monta a configuração a partir do ambiente. Função pura quando `addresses` é fornecido. */
export function loadConfig(env: Env = process.env, opts?: { addresses?: string[]; platform?: NodeJS.Platform }): Config {
  const windows = (opts?.platform ?? process.platform) === "win32";
  // No Windows, HOME e SHELL só existem quando o Git Bash os cria, no formato dele ("/c/Users/...").
  const home = (windows ? env.USERPROFILE : env.HOME) ?? homedir();
  const shell = env.TERMPAD_SHELL ?? (windows ? windowsShell(env) : env.SHELL ?? defaultShell());
  const port = parsePositiveInt(env.TERMPAD_PORT, 7681);
  if (port > 65535) throw new Error(`TERMPAD_PORT inválida: ${port}`);

  const explicitHost = env.TERMPAD_HOST?.trim();
  const defaultHost = findTailscaleIp(opts?.addresses ?? localAddresses()) ?? "127.0.0.1";

  const allowedHosts = (env.TERMPAD_ALLOWED_HOSTS ?? "")
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);

  return {
    host: explicitHost || defaultHost,
    port,
    shell,
    shellArgs: windows ? windowsShellArgs(shell) : ["-l"],
    cwd: env.TERMPAD_CWD ?? home,
    token: env.TERMPAD_TOKEN || undefined,
    tokenFile: join(home, ".termpad", "token"),
    uploadDir: env.TERMPAD_UPLOAD_DIR ?? join(home, "termpad-uploads"),
    downloadDir: env.TERMPAD_DOWNLOAD_DIR ?? home,
    filesDir: parseFilesDir(env.TERMPAD_FILES_DIR, home),
    backupDir: join(home, ".termpad", "backups"),
    sessionTtlMs: parsePositiveInt(env.TERMPAD_SESSION_TTL_MIN, DEFAULT_SESSION_TTL_MIN) * 60_000,
    scrollbackChars: parsePositiveInt(env.TERMPAD_SCROLLBACK, 200_000),
    allowedHosts,
    publicUrl: env.TERMPAD_PUBLIC_URL?.trim().replace(/\/+$/, "") || undefined,
  };
}
