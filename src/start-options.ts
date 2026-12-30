/**
 * Cartão "Como você quer trabalhar?" (roteiro 2.6, item 9, parte A): quais IAs há NESTE computador e
 * com que modelo e esforço cada uma abre.
 *
 * Só lê. A lista de IAs é fechada; o comando que abre cada uma fica na página (public/start.js), e aqui
 * sai apenas o id. Dos arquivos de configuração saem só modelo e esforço, nunca o resto.
 */
import { spawn } from "node:child_process";
import { closeSync, openSync, readSync } from "node:fs";
import { join } from "node:path";
import { shellEnv } from "./pty.ts";
import { isPowerShell, REFRESH_PATH, windowsShell } from "./windows-shell.ts";

/** Na ordem do cartão. O Gemini CLI fica de fora: não aceita mais conta pessoal. */
export const START_AGENTS = ["codex", "claude", "agy", "opencode"] as const;
export type StartAgent = (typeof START_AGENTS)[number];

export interface StartOption {
  id: StartAgent;
  /** Ausentes = a IA não informa; a página escreve "padrão". */
  model?: string;
  effort?: string;
}

const MARK = "termpad-start:";
const END = `${MARK}fim`;
/** Uma linha por IA, sem `for`: vale em zsh, bash, sh e fish. */
const SCRIPT = [...START_AGENTS.map((c) => `command -v ${c} >/dev/null 2>&1 && echo ${MARK}${c}`), `echo ${END}`].join("\n");

export const FIND_TIMEOUT_MS = 4_000;
const MAX_OUTPUT = 256 * 1024;

const SCRIPT_WINDOWS = `${REFRESH_PATH}; foreach ($tpName in ${START_AGENTS.map((c) => `'${c}'`).join(",")}) { if (Get-Command $tpName -CommandType Application -ErrorAction SilentlyContinue) { '${MARK}' + $tpName } }; '${END}'`;

/** IAs marcadas na saída do shell; null = o shell não chegou ao fim (o que veio não é confiável). */
export function parseFound(output: string): StartAgent[] | null {
  const lines = new Set(output.split(/\r?\n/).map((l) => l.trim()));
  return lines.has(END) ? START_AGENTS.filter((c) => lines.has(MARK + c)) : null;
}

/** Uma pergunta ao shell. Nunca rejeita e nunca passa do prazo. */
function askShell(shell: string, args: string[], env: NodeJS.ProcessEnv, timeoutMs: number, windows = false): Promise<StartAgent[] | null> {
  return new Promise((resolve) => {
    // `detached`: sessão própria, para um shell interativo não mexer no terminal de quem abriu o termpad
    // e para o prazo encerrar o shell preso junto com os filhos dele.
    const child = spawn(shell, windows ? args : [...args, SCRIPT], { env, stdio: ["ignore", "pipe", "ignore"], detached: !windows, windowsHide: true });
    let out = "";
    let settled = false;
    const finish = (r: StartAgent[] | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.stdout.destroy();
      resolve(r);
    };
    // Só o shell que passou da conta é encerrado: o que um .zshrc normal deixa rodando (ssh-agent) fica.
    const giveUp = () => {
      if (child.pid && child.exitCode === null && child.signalCode === null) {
        try { windows ? child.kill() : process.kill(-child.pid, "SIGKILL"); } catch { /* já terminou */ }
      }
      finish(null);
    };
    const timer = setTimeout(giveUp, timeoutMs);
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (d: string) => {
      out += d;
      const found = parseFound(out);
      if (found) finish(found);
      else if (out.length > MAX_OUTPUT) giveUp();
    });
    child.on("error", () => finish(null));
    child.on("close", () => finish(parseFound(out)));
  });
}

/**
 * Pergunta ao mesmo shell das abas: o PATH do serviço não tem as pastas onde as IAs ficam. Primeiro como a
 * aba abre (login e interativo, lê o .zshrc/.bashrc); se isso não der certo, só login.
 */
export async function findAgents(o: { shell: string; shellArgs: string[]; env?: NodeJS.ProcessEnv; timeoutMs?: number }): Promise<StartAgent[]> {
  const env: NodeJS.ProcessEnv = { ...shellEnv(o.env ?? process.env), TERM: "dumb" };
  // Isto não é uma aba: os blocos e a função do Codex (shell/) não devem carregar.
  delete env.TERMPAD;
  const timeoutMs = o.timeoutMs ?? FIND_TIMEOUT_MS;
  if (process.platform === "win32") {
    // Shell da pessoa pode ser outro (cmd, Git Bash); quem responde é sempre o PowerShell do Windows.
    const shell = isPowerShell(o.shell) ? o.shell : windowsShell();
    return (await askShell(shell, ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", SCRIPT_WINDOWS], env, timeoutMs, true)) ?? [];
  }
  return (
    (await askShell(o.shell, [...o.shellArgs, "-i", "-c"], env, timeoutMs)) ??
    (await askShell(o.shell, [...o.shellArgs, "-c"], env, timeoutMs)) ??
    []
  );
}

const MAX_CONFIG = 256 * 1024;

function readConfig(path: string): string {
  try {
    const fd = openSync(path, "r");
    try {
      const buf = Buffer.alloc(MAX_CONFIG + 1);
      const n = readSync(fd, buf, 0, buf.length, 0);
      return n > MAX_CONFIG ? "" : buf.toString("utf8", 0, n);
    } finally {
      closeSync(fd);
    }
  } catch {
    return "";
  }
}

function readJson(path: string): Record<string, unknown> {
  try {
    const v: unknown = JSON.parse(readConfig(path));
    return typeof v === "object" && v !== null ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** Texto curto, de uma linha e só com caracteres de nome de modelo; o resto vira "não informado". */
function label(v: unknown): string | undefined {
  return typeof v === "string" && /^[\p{L}\p{N}][\p{L}\p{N} ._:/@()[\]+-]{0,59}$/u.test(v) ? v.trim() : undefined;
}

/** `chave = "valor"` do começo do TOML (antes da primeira seção). */
function tomlTop(text: string, key: string): string | undefined {
  const top = text.split(/^\s*\[/m, 1)[0]!;
  return new RegExp(`^[ \\t]*${key}[ \\t]*=[ \\t]*(?:"([^"\\n]*)"|'([^'\\n]*)')`, "m").exec(top)?.slice(1).find((v) => v !== undefined);
}

/** Modelo e esforço com que a IA abre, lidos da configuração dela. */
export function readSettings(id: StartAgent, home: string): { model?: string; effort?: string } {
  let model: unknown;
  let effort: unknown;
  if (id === "codex") {
    const text = readConfig(join(home, ".codex", "config.toml"));
    model = tomlTop(text, "model");
    effort = tomlTop(text, "model_reasoning_effort");
  } else if (id === "claude") {
    ({ model, effortLevel: effort } = readJson(join(home, ".claude", "settings.json")));
  } else if (id === "agy") {
    // "Gemini Carbon (Medium)": o esforço vem entre parênteses, no fim.
    const raw = readJson(join(home, ".gemini", "antigravity-cli", "settings.json")).model;
    const m = typeof raw === "string" ? /^(.*\S)\s*\(([^()]+)\)$/.exec(raw) : null;
    [model, effort] = m ? [m[1], m[2]] : [raw, undefined];
  } else {
    model = readJson(join(home, ".config", "opencode", "opencode.json")).model;
  }
  const out: { model?: string; effort?: string } = {};
  const m = label(model);
  const e = label(effort);
  if (m) out.model = m;
  if (e) out.effort = e;
  return out;
}

/** Várias abas abrindo juntas dividem a mesma pergunta ao shell. */
export function createStartOptions(o: { shell: string; shellArgs: string[]; home: string; env?: NodeJS.ProcessEnv }): () => Promise<StartOption[]> {
  let running: Promise<StartOption[]> | null = null;
  return () =>
    (running ??= findAgents(o)
      .then((ids) => ids.map((id) => ({ id, ...readSettings(id, o.home) })))
      .finally(() => { running = null; }));
}
