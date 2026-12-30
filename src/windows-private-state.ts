/**
 * Windows: mantém a pasta da chave (`~/.termpad`) fechada para a conta da pessoa enquanto o servidor está ligado.
 * A proteção do Codex dá às contas dela acesso a tudo na pasta onde ele roda; aberto na pasta pessoal, isso inclui a
 * chave. Aqui a permissão extra é tirada logo depois; não impede que ela exista por alguns segundos.
 */
import { spawn } from "node:child_process";
import { existsSync, watch } from "node:fs";
import { basename } from "node:path";
import { ACL_SCRIPT, encoded, POWERSHELL_TIMEOUT_MS, PowerShell, PS_PREFIX, windowsPowerShellEnv } from "./windows-service-tools.ts";

/** Fecha as pastas e os arquivos sem travar o servidor. Devolve quantos estavam abertos; null = não deu para conferir. */
export function closePrivatePaths(paths: string[], executable = new PowerShell().executable): Promise<number | null> {
  return new Promise((resolve) => {
    const child = spawn(executable, ["-NoLogo", "-NoProfile", "-NonInteractive", "-EncodedCommand", encoded(`${PS_PREFIX}${ACL_SCRIPT}$closed | ConvertTo-Json`)], {
      windowsHide: true, shell: false, stdio: ["pipe", "pipe", "ignore"], timeout: POWERSHELL_TIMEOUT_MS, env: windowsPowerShellEnv(),
    });
    let out = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (d: string) => { if (out.length < 1_000) out += d; });
    child.stdin.on("error", () => {});
    child.on("error", () => resolve(null));
    child.on("close", (code) => {
      const n = /^\uFEFF?\s*(\d+)\s*$/.exec(out);
      resolve(code === 0 && n ? Number(n[1]) : null);
    });
    child.stdin.end(JSON.stringify({ paths }));
  });
}

export interface PrivateStateOptions {
  dir: string;
  tokenFile: string;
  /** Outros caminhos com segredo (pasta e configuração do serviço). */
  extra?: string[];
  log: (line: string) => void;
  close?: (paths: string[]) => Promise<number | null>;
  /** Conferência de reserva, se o Windows não avisar da mudança. */
  everyMs?: number;
  settleMs?: number;
  /** Quanto `ready` espera, no máximo (ms). */
  readyMs?: number;
}

/**
 * Confere ao ligar, quando a permissão da chave muda e de tempos em tempos. `ready`: a primeira conferência acabou, e o servidor já pode
 * aceitar conexões. Se ela falhar ou demorar, o servidor liga assim mesmo e o log avisa: um PowerShell lento não pode deixar a pessoa sem acesso.
 */
export function keepStatePrivate(o: PrivateStateOptions): { stop: () => void; ready: Promise<void> } {
  const close = o.close ?? closePrivatePaths;
  let stopped = false;
  let running = false;
  let again = false;
  let failed = false;
  let settle: NodeJS.Timeout | undefined;
  const check = async () => {
    if (stopped) return;
    if (running) { again = true; return; }
    running = true;
    // Só o que existe: o script criaria uma pasta no lugar do que falta.
    const n = await close([o.dir, o.tokenFile, ...(o.extra ?? [])].filter((p) => existsSync(p))).catch(() => null);
    running = false;
    if (stopped) return;
    if (n) o.log("pasta da chave estava aberta para outra conta do Windows; fechada de novo.");
    if (n === null && !failed) o.log("não consegui conferir as permissões da pasta da chave.");
    failed = n === null;
    if (again) { again = false; void check(); }
  };
  const soon = () => {
    clearTimeout(settle);
    settle = setTimeout(() => void check(), o.settleMs ?? 500);
    settle.unref();
  };
  let watcher: ReturnType<typeof watch> | undefined;
  try {
    // O Windows avisa quando a permissão de um arquivo muda. A chave quase nunca é gravada; os logs, sempre.
    watcher = watch(o.dir, (_event, name) => { if (name === basename(o.tokenFile)) soon(); });
    watcher.on("error", () => watcher?.close());
    watcher.unref();
  } catch { /* fica a conferência de tempos em tempos */ }
  const timer = setInterval(() => void check(), o.everyMs ?? 5 * 60_000);
  timer.unref();
  let limit: NodeJS.Timeout | undefined;
  const ready = Promise.race([check(), new Promise<void>((r) => {
    limit = setTimeout(() => {
      o.log("pasta da chave: a conferência está demorando; o termpad liga enquanto ela termina");
      r();
    }, o.readyMs ?? 8_000);
  })]).finally(() => clearTimeout(limit));
  const stop = () => {
    stopped = true;
    clearInterval(timer);
    clearTimeout(settle);
    watcher?.close();
  };
  return { stop, ready };
}
