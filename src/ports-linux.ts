/**
 * Portas TCP em escuta do usuário no Linux (item 10 do roteiro), lidas do /proc: sem depender de
 * lsof/ss instalados e sem rodar comando nenhum. Mesmo formato de src/ports.ts.
 *
 * /proc/net/tcp diz porta, dono e inode do socket; /proc/PID/fd diz de quem é o inode. Só entram
 * processos do próprio usuário (os dos outros o kernel nem deixa ler).
 */
import { readdirSync, readFileSync, readlinkSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { cleanCommand, groupListeners, listPorts, type PortEntry, type RawListener } from "./ports.ts";
import { listPortsWindows } from "./ports-windows.ts";

const LISTEN = "0A";

export interface ProcSocket {
  host: string;
  port: number;
  uid: number;
  inode: string;
}

/** Endereço do /proc/net/tcp{,6}: palavras de 32 bits em little-endian. Devolve no formato do lsof. */
export function decodeProcAddress(hex: string): string | null {
  if (!/^(?:[0-9A-Fa-f]{8}|[0-9A-Fa-f]{32})$/.test(hex)) return null;
  const bytes: number[] = [];
  for (let w = 0; w < hex.length; w += 8) {
    for (let b = 6; b >= 0; b -= 2) bytes.push(parseInt(hex.slice(w + b, w + b + 2), 16));
  }
  if (bytes.every((b) => b === 0)) return "*";
  if (bytes.length === 4) return bytes.join(".");
  // IPv4 dentro de IPv6 (::ffff:a.b.c.d): comum em Java e em Node com "::ffff:127.0.0.1".
  if (bytes.slice(0, 10).every((b) => b === 0) && bytes[10] === 0xff && bytes[11] === 0xff) {
    const v4 = bytes.slice(12);
    return v4.every((b) => b === 0) ? "*" : v4.join(".");
  }
  if (bytes.slice(0, 15).every((b) => b === 0) && bytes[15] === 1) return "[::1]";
  const groups: string[] = [];
  for (let i = 0; i < 16; i += 2) groups.push(((bytes[i]! << 8) | bytes[i + 1]!).toString(16));
  return `[${groups.join(":")}]`;
}

/** Linhas em escuta de /proc/net/tcp ou tcp6. */
export function parseProcNetTcp(text: string): ProcSocket[] {
  const out: ProcSocket[] = [];
  for (const line of text.split("\n").slice(1)) {
    const f = line.trim().split(/\s+/);
    if (f.length < 10 || f[3] !== LISTEN) continue;
    const m = /^([0-9A-Fa-f]+):([0-9A-Fa-f]{4})$/.exec(f[1]!);
    const host = m ? decodeProcAddress(m[1]!) : null;
    const port = m ? parseInt(m[2]!, 16) : 0;
    if (host === null || port === 0 || !/^\d+$/.test(f[7]!) || !/^[1-9]\d*$/.test(f[9]!)) continue;
    out.push({ host, port, uid: Number(f[7]), inode: f[9]! });
  }
  return out;
}

function attempt<T>(fn: () => T): T | null {
  try {
    return fn();
  } catch {
    return null; // o processo saiu no meio, ou o kernel não deixa ler
  }
}

/**
 * Nome do programa pelo executável, e não por /proc/PID/comm: o próprio processo troca o comm
 * quando quer (o Node põe "MainThread"), e o nome faz parte da identidade da porta.
 */
function processName(dir: string): string {
  const exe = attempt(() => readlinkSync(join(dir, "exe")))?.replace(/ \(deleted\)$/, "");
  return cleanCommand(exe ? basename(exe) : (attempt(() => readFileSync(join(dir, "comm"), "utf8")) ?? ""));
}

/** Rejeita se não der para ler a tabela de sockets (nunca "lista vazia"). */
export async function listPortsLinux(uid: number = process.getuid?.() ?? -1, proc = "/proc"): Promise<PortEntry[]> {
  if (!Number.isInteger(uid) || uid < 0) throw new Error("uid desconhecido");
  const v6 = attempt(() => readFileSync(join(proc, "net", "tcp6"), "utf8")) ?? ""; // IPv6 pode estar desligado
  const sockets = parseProcNetTcp(readFileSync(join(proc, "net", "tcp"), "utf8"))
    .concat(parseProcNetTcp(v6))
    .filter((s) => s.uid === uid);
  if (sockets.length === 0) return [];
  const byInode = new Map(sockets.map((s) => [s.inode, s]));

  const listeners: RawListener[] = [];
  const cwds = new Map<number, string>();
  for (const name of readdirSync(proc)) {
    if (!/^\d+$/.test(name)) continue;
    const dir = join(proc, name);
    if (attempt(() => statSync(dir).uid) !== uid) continue;
    const mine = new Set<ProcSocket>();
    for (const fd of attempt(() => readdirSync(join(dir, "fd"))) ?? []) {
      const inode = /^socket:\[(\d+)\]$/.exec(attempt(() => readlinkSync(join(dir, "fd", fd))) ?? "")?.[1];
      const s = inode ? byInode.get(inode) : undefined;
      if (s) mine.add(s);
    }
    if (mine.size === 0) continue;
    const pid = Number(name);
    const command = processName(dir);
    const cwd = attempt(() => readlinkSync(join(dir, "cwd")));
    if (cwd?.startsWith("/")) cwds.set(pid, cwd);
    for (const s of mine) listeners.push({ pid, command, host: s.host, port: s.port });
  }
  return groupListeners(listeners, cwds);
}

/** A lista do sistema em que o termpad está rodando. */
export function listOwnPorts(platform: NodeJS.Platform = process.platform): Promise<PortEntry[]> {
  if (platform === "win32") return listPortsWindows();
  return platform === "linux" ? listPortsLinux() : listPorts();
}
