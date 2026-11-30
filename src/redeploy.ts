/**
 * Reinstalação do app iOS disparada pelo próprio iPad (botão "Reinstalar agora" quando a
 * assinatura de 7 dias está para vencer). Roda um comando FIXO (`node src/ios-deploy.ts`),
 * sem nenhum dado vindo da requisição, um de cada vez, com saída em log privado (0600).
 */
import { spawn as nodeSpawn } from "node:child_process";
import { chmodSync, closeSync, openSync } from "node:fs";

export interface RedeployRunner {
  start(): { started: true } | { started: false; reason: "already_running" };
  isRunning(): boolean;
}

export interface RedeployOptions {
  command: string;
  args: string[];
  cwd: string;
  logPath: string;
  spawn?: typeof nodeSpawn;
}

export function createRedeployRunner(opts: RedeployOptions): RedeployRunner {
  const spawnFn = opts.spawn ?? nodeSpawn;
  let running = false;
  return {
    isRunning: () => running,
    start() {
      if (running) return { started: false, reason: "already_running" };
      const fd = openSync(opts.logPath, "w", 0o600);
      try {
        chmodSync(opts.logPath, 0o600);
        const child = spawnFn(opts.command, opts.args, {
          cwd: opts.cwd,
          stdio: ["ignore", fd, fd],
          env: process.env,
        });
        running = true;
        const done = () => {
          running = false;
        };
        child.once("exit", done);
        child.once("error", done);
      } finally {
        closeSync(fd);
      }
      return { started: true };
    },
  };
}
