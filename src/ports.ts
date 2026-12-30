/**
 * Portas TCP abertas pelos processos do usuário (TermPad 2.0, item 6). Só leitura.
 * macOS: `lsof` por caminho fixo, com argumentos separados (sem `sh -c`) e só do próprio usuário.
 * Linux: src/ports-linux.ts (lê o /proc); Windows: src/ports-windows.ts. listOwnPorts() escolhe.
 */
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { isTailscaleIp } from "./net.ts";

const LSOF = "/usr/sbin/lsof";
const LSOF_TIMEOUT_MS = 5_000;
const LSOF_MAX_BUFFER = 4 * 1024 * 1024;

/** De onde dá para chegar na porta: só deste Mac, pela rede (inclui o Tailscale) ou só por outro IP. */
export type PortReach = "loopback" | "network" | "other";

export interface PortEntry {
  /** Programa confirmado como da própria conta mesmo sem pasta (Windows). */
  owned?: true;
  /** Identidade opaca: porta + programa + pasta. Muda se outro programa tomar a porta. */
  id: string;
  port: number;
  command: string;
  /** Pasta atual do processo (null se não der para saber). */
  cwd: string | null;
  pids: number[];
  reach: PortReach;
  /** Endereço local para chegar nela (`127.0.0.1` ou `[::1]`); null se não atende em loopback. */
  localHost: "127.0.0.1" | "[::1]" | null;
}

export interface RawListener {
  pid: number;
  command: string;
  host: string;
  port: number;
}

/** Nome vindo de fora: sem caracteres de controle/invisíveis de direção e com tamanho limitado. */
export function cleanCommand(raw: string): string {
  const clean = raw.replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, "").trim().slice(0, 80);
  return clean || "?";
}

/** Lê `lsof -F pcn`: `p<pid>`, `c<programa>` e um `n<host>:<porta>` por socket. */
export function parseLsofListeners(output: string): RawListener[] {
  const out: RawListener[] = [];
  let pid = 0;
  let command = "?";
  for (const line of output.split("\n")) {
    const value = line.slice(1);
    if (line[0] === "p") {
      pid = /^\d+$/.test(value) ? Number(value) : 0;
      command = "?";
    } else if (line[0] === "c") {
      command = cleanCommand(value);
    } else if (line[0] === "n") {
      const m = /^(\*|\[[0-9a-fA-F:.%a-z]+\]|[0-9.]+):(\d{1,5})$/.exec(value);
      const port = m ? Number(m[2]) : 0;
      if (m && pid > 0 && port > 0 && port <= 65535) out.push({ pid, command, host: m[1], port });
    }
  }
  return out;
}

/** Lê `lsof -d cwd -F pn`: pid → pasta atual. */
export function parseLsofCwds(output: string): Map<number, string> {
  const out = new Map<number, string>();
  let pid = 0;
  for (const line of output.split("\n")) {
    if (line[0] === "p") pid = Number(line.slice(1)) || 0;
    else if (line.startsWith("n/") && pid > 0) out.set(pid, line.slice(1));
  }
  return out;
}

export function portId(port: number, command: string, cwd: string | null): string {
  return createHash("sha256").update(JSON.stringify([port, command, cwd])).digest("hex").slice(0, 24);
}

/** Junta os sockets da mesma porta, programa e pasta (IPv4 + IPv6, processos filhos) numa linha só. */
export function groupListeners(listeners: RawListener[], cwds: Map<number, string>): PortEntry[] {
  const groups = new Map<string, { entry: PortEntry; hosts: Set<string> }>();
  for (const l of listeners) {
    const cwd = cwds.get(l.pid) ?? null;
    const id = portId(l.port, l.command, cwd);
    let g = groups.get(id);
    if (!g) {
      g = { entry: { id, port: l.port, command: l.command, cwd, pids: [], reach: "other", localHost: null }, hosts: new Set() };
      groups.set(id, g);
    }
    if (!g.entry.pids.includes(l.pid)) g.entry.pids.push(l.pid);
    g.hosts.add(l.host);
  }
  const out: PortEntry[] = [];
  for (const { entry, hosts } of groups.values()) {
    const any = hosts.has("*");
    if (any || hosts.has("127.0.0.1")) entry.localHost = "127.0.0.1";
    else if (hosts.has("[::1]")) entry.localHost = "[::1]";
    if (any || [...hosts].some(isTailscaleIp)) entry.reach = "network";
    else if (entry.localHost) entry.reach = "loopback";
    out.push(entry);
  }
  return out.sort((a, b) => a.port - b.port || (a.id < b.id ? -1 : 1));
}

function runLsof(args: string[], run: typeof execFile): Promise<string> {
  return new Promise((resolve, reject) => {
    run(LSOF, args, { timeout: LSOF_TIMEOUT_MS, maxBuffer: LSOF_MAX_BUFFER }, (err, stdout) => {
      // lsof sai com 1 quando nada casa ou quando um dos processos acabou de sair: a saída ainda vale.
      if (err && (err as { code?: unknown }).code !== 1) reject(err);
      else resolve(String(stdout));
    });
  });
}

/** Portas TCP em escuta dos processos do usuário `uid`. Rejeita se o lsof falhar (nunca "lista vazia"). */
export async function listPorts(
  uid: number = process.getuid?.() ?? -1,
  run: typeof execFile = execFile,
): Promise<PortEntry[]> {
  if (!Number.isInteger(uid) || uid < 0) throw new Error("uid desconhecido");
  const listeners = parseLsofListeners(
    await runLsof(["-nP", "-a", "-u", String(uid), "-iTCP", "-sTCP:LISTEN", "-Fpcn"], run),
  );
  if (listeners.length === 0) return [];
  const pids = [...new Set(listeners.map((l) => l.pid))];
  const cwds = parseLsofCwds(await runLsof(["-a", "-p", pids.join(","), "-d", "cwd", "-Fpn"], run));
  return groupListeners(listeners, cwds);
}
