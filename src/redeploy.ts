/**
 * Reinstalação do app iOS disparada pelo próprio iPad (botão "Reinstalar agora" quando a
 * assinatura de 7 dias está para vencer). Roda um comando FIXO (`node src/ios-deploy.ts`),
 * sem nenhum dado vindo da requisição, um de cada vez, com cooldown anti-spam,
 * registro de quem pediu e saída em log privado (0600).
 */
import { spawn as nodeSpawn } from "node:child_process";
import { readDeployResult } from "./ios-deploy.ts";
import { chmodSync, closeSync, existsSync, openSync, readFileSync, writeSync } from "node:fs";

export const DEFAULT_REDEPLOY_COOLDOWN_MS = 60_000;
/** Depois de uma falha (ex.: iPad em outro Wi-Fi) a pessoa corrige e tenta logo: espera curta. */
export const DEFAULT_REDEPLOY_FAILURE_COOLDOWN_MS = 10_000;
const MAX_TAIL_LINES = 20;
const MAX_TAIL_CHARS = 2000;

export interface RedeployStatus {
  state: "idle" | "running" | "succeeded" | "failed";
  startedAt: string | null;
  finishedAt: string | null;
  exitCode: number | null;
  requestedBy: string | null;
  tail: string;
  /** Resultado em uma frase ("vale até…", "não renovou", motivo da falha). */
  message?: string | null;
  expiresAt?: string | null;
}

export type RedeployStartResult =
  | { started: true }
  | { started: false; reason: "already_running" }
  | { started: false; reason: "cooldown"; retryAfterSec: number }
  | { started: false; reason: "spawn_failed" };

export interface RedeployRunner {
  start(requestedBy?: string): RedeployStartResult;
  isRunning(): boolean;
  status(): RedeployStatus;
}

export interface RedeployOptions {
  /** Bloqueio em disco dividido com o "Atualizar tudo". */
  maintenance?: { acquire(): RedeployStartResult; claim?(pid?: number): void; finish(message?: string, failed?: boolean): void };
  command: string;
  args: string[];
  cwd: string;
  logPath: string;
  /** Resultado gravado pelo ios-deploy.ts: vale também depois de reiniciar o serviço. */
  resultPath?: string;
  /** Intervalo mínimo (ms) entre o fim de um deploy e o início de outro (padrão 60s). */
  cooldownMs?: number;
  /** Intervalo mínimo depois de um deploy que FALHOU (padrão 10s). */
  failureCooldownMs?: number;
  now?: () => number;
  spawn?: typeof nodeSpawn;
}

/**
 * Esconde dados pessoais do que é enviado ao iPad (o alerta pode acabar num print):
 * e-mails (assinatura da Apple, login do Tailscale), Team ID e o nome do usuário em /Users/<nome>.
 * O deploy.log no Mac (0600) continua completo para diagnóstico.
 */
export function redactForDisplay(text: string): string {
  return text
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "<e-mail>")
    .replace(/\(([A-Z0-9]{10})\)/g, "(<team>)")
    .replace(/(DEVELOPMENT_TEAM\s*=\s*)[A-Z0-9]{10}\b/g, "$1<team>")
    .replace(/\/Users\/[^/\s]+/g, "~");
}

function readLogTail(logPath: string): string {
  try {
    if (!existsSync(logPath)) return "";
    const content = readFileSync(logPath, "utf8");
    const lines = content.trimEnd().split("\n");
    const slice = lines.slice(-MAX_TAIL_LINES).join("\n");
    return slice.length > MAX_TAIL_CHARS ? slice.slice(-MAX_TAIL_CHARS) : slice;
  } catch {
    return "";
  }
}

export function createRedeployRunner(opts: RedeployOptions): RedeployRunner {
  const spawnFn = opts.spawn ?? nodeSpawn;
  const cooldownMs = opts.cooldownMs ?? DEFAULT_REDEPLOY_COOLDOWN_MS;
  const failureCooldownMs = Math.min(opts.failureCooldownMs ?? DEFAULT_REDEPLOY_FAILURE_COOLDOWN_MS, cooldownMs);
  const nowFn = opts.now ?? (() => Date.now());

  let state: RedeployStatus["state"] = "idle";
  let startedAt: string | null = null;
  let finishedAt: string | null = null;
  let exitCode: number | null = null;
  let requestedBy: string | null = null;
  let lastFinishedMs = -Infinity;

  return {
    isRunning: () => state === "running",
    status: () => {
      const base: RedeployStatus = {
        state,
        startedAt,
        finishedAt,
        exitCode,
        requestedBy: requestedBy === null ? null : redactForDisplay(requestedBy),
        tail: redactForDisplay(readLogTail(opts.logPath)),
        message: null,
        expiresAt: null,
      };
      const saved = state !== "running" && opts.resultPath ? readDeployResult(opts.resultPath) : null;
      // Resultado de antes deste pedido não serve; o de depois (ou de antes de reiniciar) vale.
      if (!saved || (startedAt !== null && Date.parse(saved.finishedAt) < Date.parse(startedAt))) return base;
      return {
        ...base,
        state: saved.ok ? "succeeded" : "failed",
        finishedAt: finishedAt ?? saved.finishedAt,
        exitCode: exitCode ?? (saved.ok ? 0 : 1),
        message: redactForDisplay(saved.message).slice(0, MAX_TAIL_CHARS),
        expiresAt: saved.expiresAt,
      };
    },
    start(requester = "desconhecido") {
      if (state === "running") return { started: false, reason: "already_running" };
      const now = nowFn();
      const wait = state === "failed" ? failureCooldownMs : cooldownMs;
      if (wait > 0 && now - lastFinishedMs < wait) {
        const retryAfterSec = Math.max(1, Math.ceil((wait - (now - lastFinishedMs)) / 1000));
        return { started: false, reason: "cooldown", retryAfterSec };
      }

      const shared = opts.maintenance?.acquire();
      if (shared && !shared.started) return shared;

      const isoStart = new Date(now).toISOString();
      const cleanRequester = requester.replace(/[\r\n]/g, " ").trim() || "desconhecido";
      let fd: number;
      try {
        fd = openSync(opts.logPath, "w", 0o600);
      } catch {
        opts.maintenance?.finish(undefined, true);
        return { started: false, reason: "spawn_failed" };
      }
      try {
        chmodSync(opts.logPath, 0o600);
        writeSync(fd, `[${isoStart}] redeploy solicitado por ${cleanRequester}\n`);
        let child: ReturnType<typeof spawnFn>;
        try {
          child = spawnFn(opts.command, opts.args, {
            cwd: opts.cwd,
            stdio: ["ignore", fd, fd],
            env: process.env,
          });
        } catch (err) {
          // Erro síncrono (ex.: EACCES): registra como falha em vez de derrubar o servidor HTTP.
          writeSync(fd, `[erro] não foi possível iniciar o deploy: ${(err as Error).message}\n`);
          const endMs = nowFn();
          state = "failed";
          startedAt = isoStart;
          finishedAt = new Date(endMs).toISOString();
          exitCode = 1;
          requestedBy = cleanRequester;
          lastFinishedMs = endMs;
          opts.maintenance?.finish(undefined, true);
          return { started: false, reason: "spawn_failed" };
        }
        // Sem o pid o bloqueio ainda vale, só vence mais cedo: não é motivo para perder o controle de quem já está rodando.
        try { opts.maintenance?.claim?.(child.pid); } catch {}
        state = "running";
        startedAt = isoStart;
        finishedAt = null;
        exitCode = null;
        requestedBy = cleanRequester;

        let settled = false;
        const finish = (code: number | null) => {
          if (settled) return;
          settled = true;
          const endMs = nowFn();
          lastFinishedMs = endMs;
          finishedAt = new Date(endMs).toISOString();
          exitCode = code;
          state = code === 0 ? "succeeded" : "failed";
          opts.maintenance?.finish(undefined, code !== 0);
        };
        child.once("exit", (code) => finish(typeof code === "number" ? code : 1));
        child.once("error", () => finish(1));
      } finally {
        closeSync(fd);
      }
      return { started: true };
    },
  };
}
