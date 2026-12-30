/**
 * Liberação temporária de uma porta local no Tailscale (TermPad 2.0, item 6).
 *
 * - Só dentro da tailnet (`tailscale serve`), nunca `funnel`; sem proxy próprio.
 * - Em primeiro plano: a regra some com o processo (ver port-share-guard.ts). Nunca `--bg`.
 * - Na dúvida, não libera: programa trocado, porta com regra do usuário ou Funnel, Tailscale sem
 *   resposta, ou porta que não fala HTTP.
 * - Fecha sozinha: programa saiu (30 s de tolerância para reinício) ou foi trocado (na hora), ou prazo.
 */
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { request } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { PortEntry } from "./ports.ts";
import { listOwnPorts } from "./ports-linux.ts";
import { findTailscaleBinary, findTailscaleCli } from "./tailscale-serve.ts";

export const SHARE_TTL_MS = 8 * 60 * 60_000;
export const SHARE_GRACE_MS = 30_000;
export const MAX_SHARES = 5;
const WATCH_MS = 5_000;
const READY_TIMEOUT_MS = 10_000;
const READY_POLL_MS = 150;
const STOP_TIMEOUT_MS = 4_000;
const PROBE_TIMEOUT_MS = 10_000; // servidor de desenvolvimento pode compilar na primeira visita
const MAX_OUTPUT_CHARS = 4_096;

/** Argumentos do `tailscale serve` temporário; null se a porta ou o endereço não for o esperado. */
export function buildShareArgs(port: number, localHost: string | null | undefined): string[] | null {
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
  if (localHost !== "127.0.0.1" && localHost !== "[::1]") return null;
  return ["serve", `--https=${port}`, `http://${localHost}:${port}`];
}

export interface ServeRule {
  /** Porta na tailnet. */
  port: number;
  url: string;
  /** Porta local para onde a raiz ("/") encaminha. */
  targetPort: number;
  target: string;
  foreground: boolean;
}

export interface ServeState {
  rules: ServeRule[];
  /** Portas da tailnet já usadas por qualquer regra (web, TCP, primeiro plano). */
  taken: Set<number>;
  /** Portas com Funnel (públicas na internet). */
  funnel: Set<number>;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const portOf = (hostPort: string): number => Number(/:(\d{1,5})$/.exec(hostPort)?.[1] ?? 0);

/** Lê `tailscale serve status --json`. Formato inesperado = null (quem chama não libera nada). */
export function parseServeState(json: string): ServeState | null {
  let root: unknown;
  try {
    root = JSON.parse(json);
  } catch {
    return null;
  }
  const state: ServeState = { rules: [], taken: new Set(), funnel: new Set() };
  if (root === null) return state; // nenhuma regra
  if (!isObject(root)) return null;
  const configs: [Record<string, unknown>, boolean][] = [[root, false]];
  for (const fg of Object.values(isObject(root.Foreground) ? root.Foreground : {})) {
    if (isObject(fg)) configs.push([fg, true]);
  }
  for (const [cfg, foreground] of configs) {
    const tcp = isObject(cfg.TCP) ? cfg.TCP : {};
    for (const p of Object.keys(tcp)) state.taken.add(Number(p));
    for (const [hostPort, on] of Object.entries(isObject(cfg.AllowFunnel) ? cfg.AllowFunnel : {})) {
      if (on) state.funnel.add(portOf(hostPort));
    }
    for (const [hostPort, entry] of Object.entries(isObject(cfg.Web) ? cfg.Web : {})) {
      const port = portOf(hostPort);
      const host = hostPort.replace(/:\d+$/, "").toLowerCase();
      state.taken.add(port);
      const handlers = isObject(entry) && isObject(entry.Handlers) ? entry.Handlers : {};
      const proxy = isObject(handlers["/"]) ? handlers["/"].Proxy : undefined;
      const m = typeof proxy === "string" ? /^https?(?:\+insecure)?:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):(\d{1,5})\/?$/.exec(proxy) : null;
      if (!m || !/^[a-z0-9-]+(\.[a-z0-9-]+)*\.ts\.net$/.test(host)) continue;
      const tcpEntry = tcp[String(port)];
      const https = isObject(tcpEntry) && tcpEntry.HTTPS === true;
      const suffix = port === (https ? 443 : 80) ? "" : `:${port}`;
      state.rules.push({
        port,
        url: `${https ? "https" : "http"}://${host}${suffix}/`,
        targetPort: Number(m[1]),
        target: (proxy as string).replace(/\/$/, ""),
        foreground,
      });
    }
  }
  return state;
}

/** Regras atuais do Tailscale; null se não der para ler. */
export function readServeState(run: typeof execFile = execFile): Promise<ServeState | null> {
  const cli = findTailscaleCli();
  if (!cli) return Promise.resolve(null);
  return new Promise((resolve) => {
    run(cli, ["serve", "status", "--json"], { timeout: 3_000, env: cliEnv(), windowsHide: true }, (err, stdout) => {
      resolve(err ? null : parseServeState(String(stdout)));
    });
  });
}

/** A porta responde HTTP? Um HEAD, só em loopback; qualquer resposta serve (até 404). */
export function probeHttp(port: number, localHost: "127.0.0.1" | "[::1]", timeoutMs = PROBE_TIMEOUT_MS): Promise<boolean> {
  return new Promise((resolve) => {
    const req = request({
      host: localHost === "[::1]" ? "::1" : localHost,
      port,
      method: "HEAD",
      path: "/",
      agent: false,
      headers: { Host: `localhost:${port}` },
      signal: AbortSignal.timeout(timeoutMs),
    });
    req.on("response", (res) => {
      res.destroy();
      resolve(true);
    });
    req.on("error", () => resolve(false));
    req.on("close", () => resolve(false));
    req.end();
  });
}

/**
 * Só o que a CLI precisa: nada de token ou chave do TermPad no ambiente dela.
 * TAILSCALE_BE_CLI: sem isso, fora de um terminal (launchd) o binário do app do Mac tenta abrir a
 * janela em vez de rodar o comando, e ainda sai com 0.
 */
export function cliEnv(env: NodeJS.ProcessEnv = process.env, platform: string = process.platform): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = { TAILSCALE_BE_CLI: "1" };
  const windows = platform === "win32" ? ["SystemRoot", "SystemDrive", "ProgramData", "ProgramFiles", "USERPROFILE", "LOCALAPPDATA", "APPDATA", "USERNAME", "TEMP", "TMP"] : [];
  for (const k of ["HOME", "PATH", "USER", "LOGNAME", "TMPDIR", "LANG", ...windows]) if (env[k] !== undefined) out[k] = env[k];
  return out;
}

function spawnGuard(port: number, localHost: string): ChildProcess | null {
  const cli = findTailscaleBinary();
  if (!cli) return null;
  const guard = join(dirname(fileURLToPath(import.meta.url)), "port-share-guard.ts");
  return spawn(process.execPath, [guard, cli, String(port), localHost], {
    stdio: ["pipe", "pipe", "pipe"],
    env: cliEnv(),
    windowsHide: true,
  });
}

export interface PortShareDeps {
  list: () => Promise<PortEntry[]>;
  serveState: () => Promise<ServeState | null>;
  probe: (port: number, localHost: "127.0.0.1" | "[::1]") => Promise<boolean>;
  spawn: (port: number, localHost: string) => ChildProcess | null;
  now: () => number;
  watchMs: number;
  readyTimeoutMs: number;
  platform: string;
}

export interface PortView {
  id: string;
  port: number;
  command: string;
  cwd: string | null;
  reach: PortEntry["reach"];
  /** Liberada agora pelo TermPad. */
  share: { url: string; expiresAt: number } | null;
  /** Publicada por uma regra do próprio usuário (o TermPad não mexe nela). */
  published: { url: string; funnel: boolean } | null;
}

export type ShareError = { ok: false; status: 400 | 403 | 404 | 409 | 422 | 429 | 500 | 502; error: string };
export type ShareResult = { ok: true; url: string; expiresAt: number } | ShareError;

interface Share {
  id: string;
  port: number;
  url: string;
  expiresAt: number;
  missingSince: number | null;
  child: ChildProcess;
}

const fail = (status: ShareError["status"], error: string): ShareError => ({ ok: false, status, error });
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const exited = (c: ChildProcess) => c.exitCode !== null || c.signalCode !== null;

export class PortShares {
  private readonly deps: PortShareDeps;
  private readonly shares = new Map<number, Share>();
  private readonly pending = new Set<number>();
  /** Todo guarda ainda vivo, inclusive o de uma liberação que não terminou. */
  private readonly children = new Set<ChildProcess>();
  private watcher: NodeJS.Timeout | undefined;
  private checking = false;
  private closed = false;

  constructor(deps: Partial<PortShareDeps> = {}) {
    this.deps = {
      list: () => listOwnPorts(),
      serveState: () => readServeState(),
      probe: (port, host) => probeHttp(port, host),
      spawn: spawnGuard,
      now: Date.now,
      watchMs: WATCH_MS,
      readyTimeoutMs: READY_TIMEOUT_MS,
      platform: process.platform,
      ...deps,
    };
  }

  /** Portas do usuário, sem as deste próprio processo. */
  async view(): Promise<{ tailscale: boolean; ports: PortView[] }> {
    const [list, state] = await Promise.all([this.deps.list(), this.deps.serveState()]);
    const ports = list
      .filter((p) => !p.pids.includes(process.pid))
      .map((p): PortView => {
        const share = this.shares.get(p.port);
        const mine = share?.id === p.id ? share : undefined;
        const rule = p.localHost ? state?.rules.find((r) => r.targetPort === p.port && !r.foreground) : undefined;
        return {
          id: p.id,
          port: p.port,
          command: p.command,
          cwd: p.cwd,
          reach: p.reach,
          share: mine ? { url: mine.url, expiresAt: mine.expiresAt } : null,
          published: !mine && rule ? { url: rule.url, funnel: state!.funnel.has(rule.port) } : null,
        };
      });
    return { tailscale: state !== null, ports };
  }

  /** Libera a porta que o usuário viu na tela (`id` = porta + programa + pasta). */
  async share(port: unknown, id: unknown): Promise<ShareResult> {
    if (!Number.isInteger(port) || (port as number) < 1 || (port as number) > 65535 || typeof id !== "string") {
      return fail(400, "invalid_request");
    }
    if (this.closed) return fail(500, "share_failed");
    const p = port as number;
    const current = this.shares.get(p);
    if (current?.id === id) return { ok: true, url: current.url, expiresAt: current.expiresAt };
    if (current || this.pending.has(p)) return fail(409, "share_busy");
    if (this.shares.size + this.pending.size >= MAX_SHARES) return fail(429, "too_many_shares");
    this.pending.add(p);
    try {
      return await this.open(p, id);
    } catch {
      return fail(500, "share_failed");
    } finally {
      this.pending.delete(p);
    }
  }

  /** A porta segue com o mesmo programa, e só ele atende em loopback? */
  private static pick(list: PortEntry[], port: number, id: string): { same?: PortEntry; intruder: boolean } {
    const here = list.filter((e) => e.port === port);
    return { same: here.find((e) => e.id === id), intruder: here.some((e) => e.id !== id && e.localHost !== null) };
  }

  private async open(port: number, id: string): Promise<ShareResult> {
    const { same, intruder } = PortShares.pick(await this.deps.list(), port, id);
    if (!same || intruder) return fail(409, "port_changed");
    if (same.pids.includes(process.pid)) return fail(403, "own_port");
    if (same.cwd === null && !same.owned) return fail(403, "unknown_process");
    if (same.reach !== "loopback" || !same.localHost) return fail(409, "share_not_needed");
    const localHost = same.localHost;

    const before = await this.deps.serveState();
    if (!before) return fail(502, "tailscale_unavailable");
    if (before.funnel.has(port)) return fail(409, "funnel_on");
    if (before.taken.has(port)) return fail(409, "port_taken");
    if (!(await this.deps.probe(port, localHost))) return fail(422, "not_http");
    if (this.closed) return fail(500, "share_failed");

    const child = this.deps.spawn(port, localHost);
    if (!child) return fail(502, "tailscale_unavailable");
    this.children.add(child);
    let output = "";
    const collect = (d: Buffer) => {
      if (output.length < MAX_OUTPUT_CHARS) output += d.toString("utf8");
    };
    child.stdout?.on("data", collect);
    child.stderr?.on("data", collect);
    child.stdin?.on("error", () => {});
    child.on("error", () => this.children.delete(child));
    child.on("exit", () => {
      this.children.delete(child);
      if (this.shares.get(port)?.child === child) this.shares.delete(port);
      this.updateWatcher();
    });

    const rule = await this.waitReady(child, port, `http://${localHost}:${port}`);
    if (!rule) {
      await this.stop(child);
      // A CLI imprime um link de login quando o HTTPS/Serve está desligado na conta: só o tipo do erro sai daqui.
      if (/serve config denied|watch ipn bus access denied|--operator=/i.test(output)) return fail(502, "serve_denied"); // Linux: conta sem permissão no Tailscale
      return /login\.tailscale\.com|not enabled/i.test(output) ? fail(502, "serve_disabled") : fail(502, "share_failed");
    }
    // O programa pode ter sido trocado enquanto a regra subia.
    const again = PortShares.pick(await this.deps.list().catch(() => []), port, id);
    if (!again.same || again.intruder || this.closed || exited(child)) {
      await this.stop(child);
      return fail(409, "port_changed");
    }
    const expiresAt = this.deps.now() + SHARE_TTL_MS;
    this.shares.set(port, { id, port, url: rule.url, expiresAt, missingSince: null, child });
    this.updateWatcher();
    return { ok: true, url: rule.url, expiresAt };
  }

  private async waitReady(child: ChildProcess, port: number, target: string): Promise<ServeRule | null> {
    const deadline = Date.now() + this.deps.readyTimeoutMs;
    while (Date.now() < deadline && !exited(child) && !this.closed) {
      const state = await this.deps.serveState();
      if (state?.funnel.has(port)) return null;
      const rule = state?.rules.find((r) => r.foreground && r.port === port && r.target === target);
      if (rule) return rule;
      await sleep(READY_POLL_MS);
    }
    return null;
  }

  /** Encerra o guarda e espera ele sair. Nunca SIGKILL nele: deixaria o `tailscale` órfão. */
  private async stop(child: ChildProcess): Promise<boolean> {
    if (exited(child) || child.pid === undefined) return true;
    const done = new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => resolve(false), STOP_TIMEOUT_MS);
      child.once("exit", () => {
        clearTimeout(timer);
        resolve(true);
      });
    });
    child.stdin?.end();
    // No Windows, kill() encerra o guarda na hora, sem deixá-lo fechar o `tailscale`: lá basta o stdin.
    if (this.deps.platform !== "win32") child.kill("SIGTERM");
    return done;
  }

  async unshare(port: unknown, id: unknown): Promise<{ ok: true } | ShareError> {
    if (!Number.isInteger(port) || typeof id !== "string") return fail(400, "invalid_request");
    const s = this.shares.get(port as number);
    if (!s || s.id !== id) return fail(404, "not_shared");
    // Só sai da lista quando o processo sai de verdade (evento "exit"): nunca diz "fechada" à toa.
    return (await this.stop(s.child)) ? { ok: true } : fail(500, "unshare_failed");
  }

  private updateWatcher(): void {
    if (this.shares.size > 0 && !this.watcher && !this.closed) {
      this.watcher = setInterval(() => void this.check(), this.deps.watchMs);
      this.watcher.unref();
    } else if (this.shares.size === 0 && this.watcher) {
      clearInterval(this.watcher);
      this.watcher = undefined;
    }
  }

  /** Uma ronda: fecha o que venceu, sumiu ou foi trocado. Lista que falha conta como "sumiu". */
  async check(): Promise<void> {
    if (this.checking || this.shares.size === 0) return;
    this.checking = true;
    try {
      const list = await this.deps.list().catch((): PortEntry[] => []);
      const now = this.deps.now();
      for (const s of [...this.shares.values()]) {
        const { same, intruder } = PortShares.pick(list, s.port, s.id);
        if (same) s.missingSince = null;
        else s.missingSince ??= now;
        const gone = s.missingSince !== null && now - s.missingSince >= SHARE_GRACE_MS;
        if (intruder || gone || now >= s.expiresAt) await this.stop(s.child);
      }
    } finally {
      this.checking = false;
    }
  }

  async close(): Promise<void> {
    this.closed = true;
    clearInterval(this.watcher);
    this.watcher = undefined;
    await Promise.all([...this.children].map((c) => this.stop(c)));
  }
}
