/**
 * Serviço no Linux: unit do systemd de usuário (item 10 do roteiro), no lugar do launchd do Mac.
 * Tudo sem sudo: a unit fica em ~/.config/systemd/user e quem manda nela é `systemctl --user`.
 * Montagem e leitura são puras; os comandos entram por parâmetro (testado em test/systemd.test.ts).
 */
import { existsSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";

export const SYSTEMD_UNIT = "termpad.service";
export const SYSTEMCTL = "/usr/bin/systemctl";
export const LOGINCTL = "/usr/bin/loginctl";

export function unitPathForHome(homeDir: string, unit = SYSTEMD_UNIT): string {
  return join(homeDir, ".config", "systemd", "user", unit);
}

/** Quebra de linha ou controle criaria outra diretiva na unit: recusa em vez de tentar escapar. */
function assertClean(value: string): string {
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(value)) throw new Error("valor com quebra de linha ou caractere de controle na configuração do serviço");
  return value;
}

/** `%` inicia um especificador do systemd (%h, %u…). */
function escapePercent(value: string): string {
  return assertClean(value).replaceAll("%", "%%");
}

/** Valor entre aspas (Environment=, ExecStart=). */
export function quoteUnitValue(value: string): string {
  return `"${escapePercent(value).replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;
}

/** Argumento do ExecStart: além das aspas, `$` seria trocado por variável de ambiente. */
export function quoteExecArg(value: string): string {
  return quoteUnitValue(value).replaceAll("$", () => "$$");
}

export interface SystemdOptions {
  nodePath: string;
  entryPath: string;
  workingDir: string;
  homeDir: string;
  logDir: string;
  env?: Record<string, string>;
}

export function buildUnit(opts: SystemdOptions): string {
  for (const p of [opts.nodePath, opts.entryPath, opts.workingDir, opts.homeDir, opts.logDir]) {
    if (!isAbsolute(p)) throw new Error(`o serviço precisa de caminho completo: ${p}`);
  }
  const env: Record<string, string> = {
    // A pasta do Node vem primeiro: no Linux ele costuma ficar fora do PATH do sistema.
    PATH: [...new Set([dirname(opts.nodePath), join(opts.homeDir, ".local", "bin"), "/usr/local/bin", "/usr/bin", "/bin", "/usr/local/sbin", "/usr/sbin", "/sbin"])].join(":"),
    TERMPAD_DAEMON: "1",
    ...opts.env,
  };
  return [
    "# Gerado por npm run service:install (termpad). Rode de novo em vez de editar.",
    "[Unit]",
    "Description=termpad (terminal web para o iPad)",
    // Como o KeepAlive do launchd: nunca desiste (ex.: Tailscale demorando a subir depois do boot).
    "StartLimitIntervalSec=0",
    "",
    "[Service]",
    "Type=simple",
    `WorkingDirectory=${escapePercent(opts.workingDir)}`,
    ...Object.entries(env)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([k, v]) => `Environment=${quoteUnitValue(`${k}=${v}`)}`),
    `ExecStart=${quoteExecArg(opts.nodePath)} ${quoteExecArg(opts.entryPath)}`,
    "Restart=always",
    "RestartSec=2",
    // Um build que estoura a memória numa aba não pode derrubar o servidor e as outras abas.
    "OOMPolicy=continue",
    "UMask=0077",
    `StandardOutput=append:${escapePercent(join(opts.logDir, "server.log"))}`,
    `StandardError=append:${escapePercent(join(opts.logDir, "server.err.log"))}`,
    "",
    "[Install]",
    "WantedBy=default.target",
    "",
  ].join("\n");
}

export function unitHasFixedToken(unit: string): boolean {
  return /^Environment="?TERMPAD_TOKEN=/m.test(unit);
}

/** Lê de volta as variáveis de ambiente de uma unit gerada por nós. */
export function unitEnv(unit: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of unit.matchAll(/^Environment="([A-Z_]+)=((?:[^"\\]|\\.)*)"$/gm)) {
    out[m[1]!] = m[2]!.replace(/\\(.)/g, "$1").replaceAll("%%", "%");
  }
  return out;
}

/** O Node gravado no ExecStart (desfazendo as aspas); null se a unit não for das nossas. */
export function unitNodePath(unit: string): string | null {
  const m = /^ExecStart="((?:[^"\\]|\\.)*)"/m.exec(unit);
  return m ? m[1]!.replace(/\\(.)/g, "$1").replaceAll("%%", "%").replaceAll("$$", () => "$") : null;
}

export function missingUnitNodeWarning(unit: string, exists: (p: string) => boolean = existsSync): string | null {
  const nodePath = unitNodePath(unit);
  if (!nodePath || exists(nodePath)) return null;
  return (
    `O Node configurado no serviço não existe mais (${nodePath}).\n` +
    "  Provavelmente o Node foi atualizado. Para corrigir, rode: npm run service:install"
  );
}

/**
 * Ambiente para o `systemctl --user`: por SSH ou `su` pode faltar XDG_RUNTIME_DIR, e sem ele o
 * systemctl não acha o systemd do usuário, mesmo com ele rodando.
 */
export function userBusEnv(
  env: NodeJS.ProcessEnv,
  uid: number,
  exists: (p: string) => boolean = existsSync,
): NodeJS.ProcessEnv {
  const dir = `/run/user/${uid}`;
  if (env.XDG_RUNTIME_DIR || !exists(dir)) return env;
  return { ...env, XDG_RUNTIME_DIR: dir };
}

export interface RunResult {
  ok: boolean;
  stdout: string;
  stderr: string;
}
export type Run = (file: string, args: string[]) => RunResult;

export interface UnitStatus {
  installed: boolean;
  active: string;
  sub: string;
  pid: number;
}

/** Lê `systemctl show` (chave=valor); null = não deu para falar com o systemd do usuário. */
export function readUnitStatus(run: Run): UnitStatus | null {
  const r = run(SYSTEMCTL, ["--user", "show", SYSTEMD_UNIT, "-p", "LoadState,ActiveState,SubState,MainPID"]);
  if (!r.ok) return null;
  const get = (k: string) => new RegExp(`^${k}=(.*)$`, "m").exec(r.stdout)?.[1]?.trim() ?? "";
  return {
    installed: get("LoadState") === "loaded",
    active: get("ActiveState") || "desconhecido",
    sub: get("SubState") || "desconhecido",
    pid: Number(get("MainPID")) || 0,
  };
}

/**
 * Carrega a unit gravada e (re)inicia. O `restart` é o último: rodado de dentro de uma aba do
 * termpad ele encerra a própria aba, mas o pedido já está com o systemd e termina sozinho.
 */
export function startUnit(run: Run): { linger: boolean } {
  const must = (args: string[]) => {
    const r = run(SYSTEMCTL, ["--user", ...args]);
    if (!r.ok) throw new Error(r.stderr.trim() || `systemctl --user ${args[0]} falhou`);
  };
  must(["daemon-reload"]);
  must(["enable", SYSTEMD_UNIT]);
  // Sem "linger" o systemd do usuário só vive enquanto ele está logado: não subiria no boot.
  const linger = run(LOGINCTL, ["enable-linger"]).ok;
  must(["restart", SYSTEMD_UNIT]);
  return { linger };
}

export function stopUnit(run: Run): void {
  run(SYSTEMCTL, ["--user", "disable", "--now", SYSTEMD_UNIT]);
}

export function reloadUnits(run: Run): void {
  run(SYSTEMCTL, ["--user", "daemon-reload"]);
}
