/**
 * Geração do arquivo .plist do launchd (macOS) para o termpad iniciar sozinho com o Mac.
 * Lógica pura, sem efeitos colaterais — testada em test/launchd.test.ts.
 */
import { existsSync, renameSync, statSync } from "node:fs";
import { join } from "node:path";

export const SERVICE_LABEL = "com.termpad.server";
export const DEFAULT_MAX_LOG_BYTES = 5 * 1024 * 1024;

/** Rotaciona um arquivo de log para `<arquivo>.1` quando ultrapassa `maxBytes`. */
export function rotateLogIfOversized(logPath: string, maxBytes = DEFAULT_MAX_LOG_BYTES): boolean {
  try {
    if (!existsSync(logPath)) return false;
    if (statSync(logPath).size <= maxBytes) return false;
    renameSync(logPath, `${logPath}.1`);
    return true;
  } catch {
    return false;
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
    "  <key>StandardOutPath</key>",
    `  <string>${escapeXml(stdoutPath)}</string>`,
    "  <key>StandardErrorPath</key>",
    `  <string>${escapeXml(stderrPath)}</string>`,
    "</dict>",
    "</plist>",
    "",
  ].join("\n");
}
