/**
 * Leitura do uso de cota das IAs (roteiro 2.6, item 5): `GET /api/usage`.
 *
 * - Ordem e formato fixos: `claude`, `codex`, `agy` (sempre os três).
 * - Só números (0 a 100), rótulos curtos e horários em ms saem daqui: nenhum texto de conversa,
 *   conta, e-mail, token ou caminho vai para a resposta nem para log.
 * - Dado ausente ou inválido nunca vira zero; janela já renovada (`resetsAt <= now`) é removida;
 *   uma IA com erro nunca derruba as outras.
 */
import { spawn } from "node:child_process";
import {
  accessSync,
  closeSync,
  constants as fsConstants,
  fstatSync,
  lstatSync,
  openSync,
  readdirSync,
  readSync,
  statSync,
} from "node:fs";
import { isAbsolute, join, sep, win32 } from "node:path";
import { codexHome } from "./notify-setup.ts";
import { shellEnv } from "./pty.ts";
import { realpathNative } from "./safe-path.ts";

export const USAGE_AGENTS = ["claude", "codex", "agy"] as const;
export type UsageAgent = (typeof USAGE_AGENTS)[number];

export interface UsageWindow {
  label: string;
  usedPercent: number;
  resetsAt: number | null;
}

export interface AgentUsage {
  agent: UsageAgent;
  state: "ok" | "none";
  readAt: number | null;
  windows: UsageWindow[];
}

export interface UsageReport {
  agents: AgentUsage[];
}

/** Leitura bruta de uma IA antes da normalização final e corte de janelas vencidas. */
export interface RawUsageReading {
  readAt: number;
  windows: UsageWindow[];
}

export type UsageSource = (now: number) => RawUsageReading | null | Promise<RawUsageReading | null>;

export const DEFAULT_CODEX_MAX_FILES = 24;
export const DEFAULT_CODEX_MAX_TAIL_BYTES = 512 * 1024;
const MAX_DIR_ENTRIES = 256;

/** O agy pergunta pela rede: medido entre 2 e 10 s no Mac do dono. */
export const DEFAULT_AGY_TIMEOUT_MS = 20_000;
export const DEFAULT_AGY_MAX_OUTPUT_BYTES = 256 * 1024;
export const DEFAULT_AGY_CACHE_MS = 3 * 60_000;
export const DEFAULT_AGY_ERROR_CACHE_MS = 30_000;
const FIND_BIN_TIMEOUT_MS = 4_000;
const MAX_CLOCK_SKEW_MS = 60_000;
const MAX_VALID_TIME_MS = 8_640_000_000_000_000;

export function emptyAgentUsage(agent: UsageAgent): AgentUsage {
  return { agent, state: "none", readAt: null, windows: [] };
}

export function emptyUsageReport(): UsageReport {
  return { agents: USAGE_AGENTS.map(emptyAgentUsage) };
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** Valida percentual finito em [0, 100]. Arredondar não pode dizer "0%" de quem já usou nem "100%" de quem ainda tem. */
function normalizePercent(v: unknown): number | null {
  if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > 100) return null;
  if (v === 0) return 0;
  return v === 100 ? 100 : Math.min(99, Math.max(1, Math.round(v)));
}

/**
 * Converte data ISO ou epoch (segundos ou ms) para milissegundos inteiros > 0.
 * `undefined` ou `null` viram `{ ok: true, ms: null }`; qualquer outro valor inválido vira `{ ok: false }`.
 */
function parseOptionalTimeMs(v: unknown): { ok: true; ms: number | null } | { ok: false } {
  if (v === undefined || v === null) return { ok: true, ms: null };
  if (typeof v === "string") {
    const trimmed = v.trim();
    if (!trimmed) return { ok: false };
    const parsed = Date.parse(trimmed);
    if (!Number.isFinite(parsed) || parsed <= 0 || parsed > MAX_VALID_TIME_MS) return { ok: false };
    return { ok: true, ms: Math.trunc(parsed) };
  }
  if (typeof v === "number") {
    if (!Number.isFinite(v) || v <= 0) return { ok: false };
    // Epoch < 1e11 está em segundos (até o ano 5138); acima disso já está em ms.
    const ms = v < 1e11 ? Math.round(v * 1000) : Math.trunc(v);
    return ms > 0 && ms <= MAX_VALID_TIME_MS ? { ok: true, ms } : { ok: false };
  }
  return { ok: false };
}

/** Rótulo curto e seguro: bloqueia e-mail (@), caminhos (/, \, ~), URLs (:), tokens e textos longos. */
const TOKEN_LIKE = /^(?:sk-|ghp_|gho_|ghu_|ghs_|AIza|ya29\.|eyJ|xox[baprs]-)/i;

export function sanitizeShortLabel(raw: unknown, maxLen = 24): string | null {
  if (typeof raw !== "string") return null;
  const s = raw.trim().replace(/\s+/g, " ");
  if (!s || s.length > maxLen) return null;
  if (/[@/\\~:=]/.test(s)) return null;
  if (!/^[\p{L}\p{N}][\p{L}\p{N} +·.-]*$/u.test(s)) return null;
  for (const part of s.split(" ")) {
    if (TOKEN_LIKE.test(part)) return null;
    if (part.length > 16) return null;
  }
  return s;
}

/** Normaliza uma leitura bruta, removendo janelas vencidas (`resetsAt <= now`) e valores inválidos. */
export function normalizeReading(agent: UsageAgent, raw: RawUsageReading | null | undefined, now: number): AgentUsage {
  if (!raw || typeof raw.readAt !== "number" || !Number.isFinite(raw.readAt) || raw.readAt <= 0) {
    return emptyAgentUsage(agent);
  }
  if (raw.readAt > now + MAX_CLOCK_SKEW_MS || !Array.isArray(raw.windows)) {
    return emptyAgentUsage(agent);
  }
  const windows: UsageWindow[] = [];
  for (const w of raw.windows) {
    if (!isPlainObject(w)) continue;
    const label = sanitizeShortLabel(w.label, 32);
    const usedPercent = normalizePercent(w.usedPercent);
    if (!label || usedPercent === null) continue;
    let resetsAt: number | null = null;
    if (w.resetsAt !== null && w.resetsAt !== undefined) {
      if (
        typeof w.resetsAt !== "number" ||
        !Number.isFinite(w.resetsAt) ||
        w.resetsAt <= 0 ||
        w.resetsAt > MAX_VALID_TIME_MS
      ) {
        continue;
      }
      resetsAt = Math.trunc(w.resetsAt);
      // Janela que já renovou não pode mostrar o valor velho.
      if (resetsAt <= now) continue;
    }
    windows.push({ label, usedPercent, resetsAt });
  }
  if (windows.length === 0) return emptyAgentUsage(agent);
  return { agent, state: "ok", readAt: Math.trunc(raw.readAt), windows };
}

// --- Codex (~/.codex/sessions/AAAA/MM/DD/*.jsonl) ---

export function formatWindowMinutes(minutes: unknown): string | null {
  if (typeof minutes !== "number" || !Number.isFinite(minutes) || minutes <= 0 || minutes > 525_600) {
    return null;
  }
  const m = Math.round(minutes);
  if (m <= 0) return null;
  if (m % 1440 === 0) {
    const d = m / 1440;
    return d === 1 ? "1 dia" : `${d} dias`;
  }
  if (m % 60 === 0) return `${m / 60} h`;
  return `${m} min`;
}

function parseCodexWindow(slot: unknown): UsageWindow | null {
  if (!isPlainObject(slot)) return null;
  const usedPercent = normalizePercent(slot.used_percent);
  const label = formatWindowMinutes(slot.window_minutes);
  if (usedPercent === null || !label) return null;
  // No Codex, resets_at vem em segundos.
  let resetsAt: number | null = null;
  if (slot.resets_at !== undefined && slot.resets_at !== null) {
    if (typeof slot.resets_at !== "number" || !Number.isFinite(slot.resets_at) || slot.resets_at <= 0) {
      return null;
    }
    const ms = Math.round(slot.resets_at * 1000);
    if (!Number.isFinite(ms) || ms <= 0 || ms > MAX_VALID_TIME_MS) return null;
    resetsAt = ms;
  }
  return { label, usedPercent, resetsAt };
}

function parseCodexLine(line: string, fallbackMtimeMs: number, now: number): RawUsageReading | null {
  if (!line.includes("rate_limits")) return null;
  let obj: unknown;
  try {
    obj = JSON.parse(line);
  } catch {
    return null;
  }
  if (!isPlainObject(obj)) return null;
  const payload = isPlainObject(obj.payload) ? obj.payload : null;
  const rl = isPlainObject(payload?.rate_limits)
    ? payload.rate_limits
    : isPlainObject(obj.rate_limits)
      ? obj.rate_limits
      : null;
  if (!rl) return null;

  let readAt: number;
  if (obj.timestamp !== undefined) {
    const t = parseOptionalTimeMs(obj.timestamp);
    if (!t.ok || t.ms === null) return null;
    readAt = t.ms;
  } else {
    if (!Number.isFinite(fallbackMtimeMs) || fallbackMtimeMs <= 0) return null;
    readAt = Math.trunc(fallbackMtimeMs);
  }
  if (readAt > now + MAX_CLOCK_SKEW_MS) return null;

  const windows: UsageWindow[] = [];
  for (const key of ["primary", "secondary"] as const) {
    const rawSlot = rl[key];
    if (rawSlot === undefined || rawSlot === null) continue;
    const parsed = parseCodexWindow(rawSlot);
    if (!parsed) continue;
    windows.push(parsed);
  }
  if (windows.length === 0) return null;
  return { readAt, windows };
}

const OPEN_SAFE_FLAGS =
  fsConstants.O_RDONLY | (fsConstants.O_NONBLOCK ?? 0) | (fsConstants.O_NOFOLLOW ?? 0);

function readFileTailLines(realFilePath: string, maxTailBytes: number): { lines: string[]; mtimeMs: number } | null {
  let fd: number;
  try {
    fd = openSync(realFilePath, OPEN_SAFE_FLAGS);
  } catch {
    return null;
  }
  try {
    const st = fstatSync(fd);
    if (!st.isFile() || st.size <= 0) return null;
    const len = Math.min(st.size, maxTailBytes);
    const offset = st.size - len;
    const buf = Buffer.allocUnsafe(len);
    let total = 0;
    while (total < len) {
      const n = readSync(fd, buf, total, len - total, offset + total);
      if (n <= 0) break;
      total += n;
    }
    if (total <= 0) return null;
    let text = buf.toString("utf8", 0, total);
    if (offset > 0) {
      const nl = text.indexOf("\n");
      if (nl === -1) return null;
      text = text.slice(nl + 1);
    }
    return { lines: text.split(/\r?\n/), mtimeMs: st.mtimeMs };
  } catch {
    return null;
  } finally {
    try {
      closeSync(fd);
    } catch {}
  }
}

function isInsideDir(realParent: string, candidatePath: string): string | null {
  try {
    const real = realpathNative(candidatePath);
    return real.startsWith(realParent + sep) ? real : null;
  } catch {
    return null;
  }
}

function resolveSafeSessionsRoot(opts: CodexUsageOptions): string | null {
  if (opts.sessionsDir) {
    try {
      if (lstatSync(opts.sessionsDir).isSymbolicLink()) return null;
      const real = realpathNative(opts.sessionsDir);
      return statSync(real).isDirectory() ? real : null;
    } catch {
      return null;
    }
  }
  const home = opts.home;
  if (!home) return null;
  const env = opts.env ?? {};
  const customCodex = env.CODEX_HOME?.trim();
  try {
    let realCodex: string;
    if (customCodex) {
      if (lstatSync(customCodex).isSymbolicLink()) return null;
      realCodex = realpathNative(customCodex);
    } else {
      const realHome = realpathNative(home);
      const inside = isInsideDir(realHome, join(home, ".codex"));
      if (!inside) return null;
      realCodex = inside;
    }
    const realSessions = isInsideDir(realCodex, join(realCodex, "sessions"));
    if (!realSessions) return null;
    return statSync(realSessions).isDirectory() ? realSessions : null;
  } catch {
    return null;
  }
}

function listSubdirsDesc(realSessions: string, dirPath: string, pattern: RegExp): string[] {
  let names: string[];
  try {
    names = readdirSync(dirPath)
      .filter((n) => pattern.test(n))
      .sort()
      .reverse()
      .slice(0, MAX_DIR_ENTRIES);
  } catch {
    return [];
  }
  const out: string[] = [];
  for (const name of names) {
    const real = isInsideDir(realSessions, join(dirPath, name));
    if (!real) continue;
    try {
      if (statSync(real).isDirectory()) out.push(real);
    } catch {}
  }
  return out;
}

function listRecentCodexFiles(realSessions: string, maxFiles: number): string[] {
  const files: string[] = [];
  const seen = new Set<string>();
  const years = listSubdirsDesc(realSessions, realSessions, /^\d{4}$/);
  for (const yDir of years) {
    const months = listSubdirsDesc(realSessions, yDir, /^(?:0[1-9]|1[0-2])$/);
    for (const mDir of months) {
      const days = listSubdirsDesc(realSessions, mDir, /^(?:0[1-9]|[12]\d|3[01])$/);
      for (const dDir of days) {
        let entries: string[];
        try {
          entries = readdirSync(dDir)
            .filter((n) => n.endsWith(".jsonl"))
            .sort()
            .reverse()
            .slice(0, MAX_DIR_ENTRIES);
        } catch {
          continue;
        }
        const dayFiles: Array<{ real: string; mtimeMs: number; name: string }> = [];
        for (const name of entries) {
          const real = isInsideDir(realSessions, join(dDir, name));
          if (!real || seen.has(real)) continue;
          try {
            const st = lstatSync(real);
            if (st.isFile()) {
              seen.add(real);
              dayFiles.push({ real, mtimeMs: st.mtimeMs, name });
            }
          } catch {}
        }
        dayFiles.sort((a, b) => b.mtimeMs - a.mtimeMs || (a.name < b.name ? 1 : a.name > b.name ? -1 : 0));
        for (const f of dayFiles) {
          files.push(f.real);
          if (files.length >= maxFiles) return files;
        }
      }
    }
  }
  return files;
}

export interface CodexUsageOptions {
  home?: string;
  env?: NodeJS.ProcessEnv;
  /** Caminho explícito de `sessions` (para testes). */
  sessionsDir?: string;
  maxFiles?: number;
  maxTailBytes?: number;
}

export function readCodexUsage(opts: CodexUsageOptions, now = Date.now()): RawUsageReading | null {
  const maxFiles = Math.max(1, opts.maxFiles ?? DEFAULT_CODEX_MAX_FILES);
  const maxTailBytes = Math.max(256, opts.maxTailBytes ?? DEFAULT_CODEX_MAX_TAIL_BYTES);
  const realSessions = resolveSafeSessionsRoot(opts);
  if (!realSessions) return null;

  const files = listRecentCodexFiles(realSessions, maxFiles);
  let best: RawUsageReading | null = null;
  for (const file of files) {
    const tail = readFileTailLines(file, maxTailBytes);
    if (!tail) continue;
    for (let i = tail.lines.length - 1; i >= 0; i--) {
      const line = tail.lines[i];
      if (!line) continue;
      const reading = parseCodexLine(line, tail.mtimeMs, now);
      if (!reading) continue;
      if (!best || reading.readAt > best.readAt) best = reading;
      // Linhas de um mesmo arquivo são cronológicas: a última válida já é a mais recente dele.
      break;
    }
  }
  return best;
}

// --- agy (`agy usage --json`) ---

interface ParsedBucket {
  windowLabel: string;
  bucketLabel: string | null;
  sortMinutes: number;
  usedPercent: number;
  resetsAt: number | null;
  index: number;
}

function parseAgyWindowCode(windowField: unknown, nameField: unknown): { label: string; sortMinutes: number } | null {
  const candidates = [windowField, nameField].filter((x): x is string => typeof x === "string");
  for (const raw of candidates) {
    const s = raw.trim().toLowerCase();
    if (!s) continue;
    if (s === "5h" || s === "5 h" || /\bfive\s+hour\b/.test(s)) return { label: "5 h", sortMinutes: 300 };
    if (s === "weekly" || /\bweekly\b/.test(s)) return { label: "7 dias", sortMinutes: 10_080 };
    if (s === "daily" || /\bdaily\b/.test(s)) return { label: "24 h", sortMinutes: 1_440 };
    if (s === "monthly" || /\bmonthly\b/.test(s)) return { label: "30 dias", sortMinutes: 43_200 };
    const m = /^(\d{1,4})\s*(m|min|mins|minutes?|h|hr|hrs|hours?|d|days?|w|weeks?)$/.exec(s);
    if (m) {
      const n = Number(m[1]);
      const unit = m[2]![0]!;
      if (n <= 0) continue;
      if (unit === "m") return { label: `${n} min`, sortMinutes: n };
      if (unit === "h") return { label: `${n} h`, sortMinutes: n * 60 };
      if (unit === "d") return { label: n === 1 ? "1 dia" : `${n} dias`, sortMinutes: n * 1_440 };
      if (unit === "w") {
        const days = n * 7;
        return { label: `${days} dias`, sortMinutes: days * 1_440 };
      }
    }
  }
  const shortWin = sanitizeShortLabel(windowField, 16);
  if (shortWin) return { label: shortWin, sortMinutes: 999_999 };
  const cleanedName =
    typeof nameField === "string"
      ? nameField.replace(/\s*(?:limit\s+remaining|remaining|quota|limit)\s*$/i, "").trim()
      : null;
  const shortName = sanitizeShortLabel(cleanedName, 20);
  return shortName ? { label: shortName, sortMinutes: 999_999 } : null;
}

function shortGroupLabel(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (/^gemini\s+models$/i.test(trimmed)) return "Gemini";
  if (/^claude\s+and\s+gpt\s+models$/i.test(trimmed)) return "Claude e GPT";
  const stripped = trimmed.replace(/\s+models$/i, "").trim();
  return sanitizeShortLabel(stripped, 14);
}

function parseAgyTsvResponse(response: string): Array<Record<string, unknown>> | null {
  const byGroup = new Map<string, Array<Record<string, unknown>>>();
  for (const rawLine of response.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || !line.includes("\t")) continue;
    const cols = rawLine.split("\t");
    if (cols.length < 3 || cols.length > 5) continue;
    const groupName = cols[0]!.trim();
    const bucketName = cols[1]!.trim();
    const pctMatch = /^(\d{1,3}(?:\.\d+)?)%$/.exec(cols[2]!.trim());
    if (!groupName || !bucketName || !pctMatch) continue;
    if (!shortGroupLabel(groupName) || !parseAgyWindowCode(undefined, bucketName)) continue;
    const remainingPct = Number(pctMatch[1]);
    if (!Number.isFinite(remainingPct) || remainingPct < 0 || remainingPct > 100) continue;
    const resetRaw = (cols[3] ?? "").trim();
    const resetTime = resetRaw === "" || resetRaw === "-" ? null : resetRaw;
    if (resetTime !== null && !parseOptionalTimeMs(resetTime).ok) continue;
    let buckets = byGroup.get(groupName);
    if (!buckets) {
      buckets = [];
      byGroup.set(groupName, buckets);
    }
    buckets.push({
      name: bucketName,
      remaining_fraction: remainingPct / 100,
      used_percent: 100 - remainingPct,
      reset_time: resetTime,
    });
  }
  if (byGroup.size === 0) return null;
  return [...byGroup.entries()].map(([name, buckets]) => ({ name, buckets }));
}

/** Extrai as janelas de `agy usage --json` sem reter nenhum texto de resposta, conta ou conversa. */
export function parseAgyUsageJson(stdout: string, readAt: number): RawUsageReading | null {
  let root: unknown;
  try {
    root = JSON.parse(stdout);
  } catch {
    return null;
  }
  if (!isPlainObject(root)) return null;
  if (typeof root.status === "string" && root.status.trim().toUpperCase() !== "SUCCESS") return null;
  const command = isPlainObject(root.command) ? root.command : null;
  const data = isPlainObject(command?.data) ? command.data : null;
  const groups = Array.isArray(data?.groups)
    ? data.groups
    : typeof root.response === "string"
      ? parseAgyTsvResponse(root.response)
      : null;
  if (!groups) return null;

  const parsedGroups: Array<{ groupLabel: string | null; buckets: ParsedBucket[] }> = [];
  for (const g of groups) {
    if (!isPlainObject(g) || !Array.isArray(g.buckets)) continue;
    const buckets: ParsedBucket[] = [];
    for (let i = 0; i < g.buckets.length; i++) {
      const b = g.buckets[i];
      if (!isPlainObject(b)) continue;
      const rf = b.remaining_fraction;
      if (typeof rf !== "number" || !Number.isFinite(rf) || rf < 0 || rf > 1) continue;
      const rawUsed = typeof b.used_percent === "number" ? b.used_percent : (1 - rf) * 100;
      const usedPercent = normalizePercent(rawUsed);
      if (usedPercent === null) continue;
      const reset = parseOptionalTimeMs(b.reset_time);
      if (!reset.ok) continue;
      const win = parseAgyWindowCode(b.window, b.name);
      if (!win) continue;
      const cleanedBucketName =
        typeof b.name === "string"
          ? sanitizeShortLabel(b.name.replace(/\s*(?:limit\s+remaining|remaining|quota|limit)\s*$/i, ""), 16)
          : null;
      buckets.push({
        windowLabel: win.label,
        bucketLabel: cleanedBucketName && cleanedBucketName !== win.label ? cleanedBucketName : null,
        sortMinutes: win.sortMinutes,
        usedPercent,
        resetsAt: reset.ms,
        index: i,
      });
    }
    if (buckets.length === 0) continue;
    buckets.sort((a, b) => a.sortMinutes - b.sortMinutes || a.index - b.index);
    parsedGroups.push({ groupLabel: shortGroupLabel(g.name), buckets });
  }

  if (parsedGroups.length === 0) return null;
  const multiGroup = parsedGroups.length > 1;
  const windows: UsageWindow[] = [];

  for (let gi = 0; gi < parsedGroups.length; gi++) {
    const grp = parsedGroups[gi]!;
    const counts = new Map<string, number>();
    for (const b of grp.buckets) counts.set(b.windowLabel, (counts.get(b.windowLabel) ?? 0) + 1);
    const prefix = multiGroup ? (grp.groupLabel ?? `G${gi + 1}`) : null;
    for (const b of grp.buckets) {
      const needDisambig = (counts.get(b.windowLabel) ?? 0) > 1 && b.bucketLabel;
      const inner = needDisambig ? `${b.bucketLabel} · ${b.windowLabel}` : b.windowLabel;
      const label = prefix ? `${prefix} · ${inner}` : inner;
      windows.push({ label, usedPercent: b.usedPercent, resetsAt: b.resetsAt });
    }
  }
  return windows.length > 0 ? { readAt, windows } : null;
}

function isWindowsPath(p: string): boolean {
  return /^[A-Za-z]:[\\/]|^\\\\/.test(p);
}

function joinPlatformPath(isWin: boolean, base: string, ...parts: string[]): string {
  return isWin && isWindowsPath(base) ? win32.join(base, ...parts) : join(base, ...parts);
}

function envGet(env: NodeJS.ProcessEnv | undefined, key: string, isWin: boolean): string | undefined {
  if (!env) return undefined;
  const direct = env[key];
  if (direct !== undefined) return direct;
  if (!isWin) return undefined;
  const target = key.toLowerCase();
  for (const [k, v] of Object.entries(env)) {
    if (k.toLowerCase() === target) return v;
  }
  return undefined;
}

export function isExecutableFileFor(
  path: string,
  platform: NodeJS.Platform = process.platform,
  customCheck?: (path: string) => boolean,
): boolean {
  const isWin = platform === "win32";
  const abs = isWin ? win32.isAbsolute(path) || isAbsolute(path) : isAbsolute(path);
  if (!abs || path.includes("\0")) return false;
  if (isWin && !/\.exe$/i.test(path)) return false;
  if (customCheck) return Boolean(customCheck(path));
  try {
    accessSync(path, isWin ? fsConstants.F_OK : fsConstants.X_OK);
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

function findInDirs(
  name: string,
  dirs: Iterable<string>,
  isWin: boolean,
  checkExe: (path: string) => boolean,
): string | null {
  for (const dir of dirs) {
    if (!dir) continue;
    const candidate = joinPlatformPath(isWin, dir, name);
    if (checkExe(candidate)) return candidate;
  }
  return null;
}

function cleanSpawnEnv(
  base?: NodeJS.ProcessEnv,
  home?: string,
  platform: NodeJS.Platform = process.platform,
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...shellEnv(base ?? process.env, undefined, platform), TERM: "dumb" };
  delete env.TERMPAD;
  if (home) {
    env.HOME = home;
    if (platform === "win32") env.USERPROFILE = home;
  }
  return env;
}

const START_MARK = "termpad-uso:inicio";
const END_MARK = "termpad-uso:fim";
/** `name` nunca vem de fora: só os nomes fixos deste módulo e do `usage-claude.ts`. */
const findScript = (name: "agy" | "claude") =>
  [`echo ${START_MARK}`, `command -v ${name} >/dev/null 2>&1 && command -v ${name}`, `echo ${END_MARK}`].join("\n");

function parseShellPath(output: string): { done: true; path: string | null } | { done: false } {
  const lines = output.split(/\r?\n/).map((l) => l.trim());
  const endIdx = lines.lastIndexOf(END_MARK);
  if (endIdx === -1) return { done: false };
  const startIdx = lines.lastIndexOf(START_MARK, endIdx);
  if (startIdx === -1) return { done: true, path: null };
  for (let i = startIdx + 1; i < endIdx; i++) {
    const candidate = lines[i]!;
    if (isExecutableFileFor(candidate, "linux")) return { done: true, path: candidate };
  }
  return { done: true, path: null };
}

/** Opção do agy que diz onde está o login. Quem a põe no `.bashrc`/`.zshrc` a tem nas abas, mas o serviço não. */
const AGY_FILE_LOGIN = "AGY_CLI_FORCE_FILE_TOKEN_STORAGE";
const AGY_LOGIN_SCRIPT = [`echo ${START_MARK}`, `test -n "$${AGY_FILE_LOGIN}" && echo sim`, `echo ${END_MARK}`].join("\n");

const AGY_FILE_LOGIN_MS = 60 * 60_000;

function parseShellYes(output: string): { done: true; path: string | null } | { done: false } {
  const lines = output.split(/\r?\n/).map((l) => l.trim());
  const end = lines.lastIndexOf(END_MARK);
  if (end === -1) return { done: false };
  const start = lines.lastIndexOf(START_MARK, end);
  return { done: true, path: start !== -1 && lines.slice(start + 1, end).includes("sim") ? "sim" : null };
}

function killProcessGroup(pid: number | undefined, fallbackKill: () => void): void {
  if (pid) {
    try {
      process.kill(-pid, "SIGKILL");
      return;
    } catch {}
  }
  try {
    fallbackKill();
  } catch {}
}

function killWindowsProcessTree(
  pid: number | undefined,
  fallbackKill: () => void,
  spawnFn: typeof spawn = spawn,
): void {
  if (typeof pid === "number" && Number.isInteger(pid) && pid > 0) {
    try {
      // Caminho fixo: pelo nome, o Windows aceitaria um taskkill.exe da pasta atual.
      const taskkill = win32.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "taskkill.exe");
      const killer = spawnFn(taskkill, ["/PID", String(pid), "/T", "/F"], {
        stdio: "ignore",
        windowsHide: true,
      });
      const fallback = () => {
        try {
          fallbackKill();
        } catch {}
      };
      killer.on("error", fallback);
      killer.on("exit", (code) => {
        if (code !== 0) fallback();
      });
      killer.unref();
      return;
    } catch {}
  }
  try {
    fallbackKill();
  } catch {}
}

function askShellFor(
  script: string,
  parse: typeof parseShellPath,
  shell: string,
  args: string[],
  env: NodeJS.ProcessEnv,
  timeoutMs: number,
): Promise<{ done: boolean; path: string | null }> {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(shell, [...args, script], {
        env,
        stdio: ["ignore", "pipe", "ignore"],
        detached: true,
      });
    } catch {
      resolve({ done: false, path: null });
      return;
    }
    let out = "";
    let settled = false;
    let reapTimer: NodeJS.Timeout | undefined;
    const finish = (res: { done: boolean; path: string | null }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(reapTimer);
      child.stdout.destroy();
      resolve(res);
    };
    const abort = () => {
      // Mesmo com o principal encerrado: um filho dele ainda segura a saída.
      killProcessGroup(child.pid, () => child.kill("SIGKILL"));
      reapTimer ??= setTimeout(() => finish({ done: false, path: null }), 200);
      reapTimer.unref();
    };
    const timer = setTimeout(abort, timeoutMs);
    timer.unref();
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      out += chunk;
      if (Buffer.byteLength(out, "utf8") > DEFAULT_AGY_MAX_OUTPUT_BYTES) {
        abort();
        return;
      }
      const parsed = parse(out);
      // Só encerra o grupo em timeout/excesso: o que um .zshrc normal deixa rodando (ex.: ssh-agent) fica.
      if (parsed.done) finish(parsed);
    });
    child.on("error", () => finish({ done: false, path: null }));
    child.on("close", () => {
      const parsed = parse(out);
      finish(parsed.done ? parsed : { done: false, path: null });
    });
  });
}

/**
 * Descobre o caminho completo do executável de uma IA mesmo quando o PATH do serviço não tem as pastas
 * do usuário (`~/.local/bin` ou `PATH` definido em `.zshrc`/`.bashrc`).
 */
export async function findAgentExecutable(name: "agy" | "claude", opts: {
  home?: string;
  env?: NodeJS.ProcessEnv;
  shell?: string;
  shellArgs?: string[];
  timeoutMs?: number;
  platform?: NodeJS.Platform;
  isExecutable?: (path: string) => boolean;
  spawnImpl?: typeof spawn;
}): Promise<string | null> {
  const platform = opts.platform ?? process.platform;
  const isWin = platform === "win32";
  const checkExe = (p: string) => isExecutableFileFor(p, platform, opts.isExecutable);

  if (isWin) {
    const exeName = `${name}.exe`;
    const pathDirs = (envGet(opts.env, "PATH", true) ?? "")
      .split(";")
      .map((d) => d.trim().replace(/^"+|"+$/g, ""))
      .filter(Boolean);
    const userHome = opts.home || envGet(opts.env, "USERPROFILE", true)?.trim() || "";
    const localAppData =
      envGet(opts.env, "LOCALAPPDATA", true)?.trim() ||
      (userHome ? joinPlatformPath(true, userHome, "AppData", "Local") : "");
    const knownDirs =
      name === "agy"
        ? [
            localAppData ? joinPlatformPath(true, localAppData, "agy", "bin") : "",
            localAppData ? joinPlatformPath(true, localAppData, "Programs", "agy", "bin") : "",
            userHome ? joinPlatformPath(true, userHome, ".local", "bin") : "",
          ]
        : [
            userHome ? joinPlatformPath(true, userHome, ".local", "bin") : "",
            userHome ? joinPlatformPath(true, userHome, ".claude", "local") : "",
            localAppData ? joinPlatformPath(true, localAppData, "Programs", "claude", "bin") : "",
            localAppData ? joinPlatformPath(true, localAppData, "claude", "bin") : "",
          ];
    // No Windows nunca monta comando em texto para shell: só caminho conhecido + pastas do PATH com .exe.
    return findInDirs(exeName, [...pathDirs, ...knownDirs], true, checkExe);
  }

  const pathDirs = (opts.env?.PATH ?? "").split(":").filter(Boolean);
  const quickDirs = opts.home ? [...pathDirs, join(opts.home, ".local", "bin"), join(opts.home, `.${name}`, "local")] : pathDirs;
  const direct = findInDirs(name, quickDirs, false, checkExe);
  if (direct) return direct;
  if (!opts.shell) return null;

  const env = cleanSpawnEnv(opts.env, opts.home, platform);
  const timeoutMs = opts.timeoutMs ?? FIND_BIN_TIMEOUT_MS;
  const shellArgs = opts.shellArgs ?? [];
  const interactive = await askShellFor(findScript(name), parseShellPath, opts.shell, [...shellArgs, "-i", "-c"], env, timeoutMs);
  if (interactive.done) return interactive.path;
  const login = await askShellFor(findScript(name), parseShellPath, opts.shell, [...shellArgs, "-c"], env, timeoutMs);
  return login.done ? login.path : null;
}

/** Executa a consulta de uso diretamente (sem shell), com limite de tempo e de bytes, sem deixar processo aberto. */
export function execUsageCommand(opts: {
  executable: string;
  args: readonly string[];
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  home?: string;
  timeoutMs?: number;
  maxOutputBytes?: number;
  platform?: NodeJS.Platform;
  isExecutable?: (path: string) => boolean;
  spawnImpl?: typeof spawn;
}): Promise<string | null> {
  const platform = opts.platform ?? process.platform;
  const isWin = platform === "win32";
  const spawnFn = opts.spawnImpl ?? spawn;
  const { executable } = opts;
  if (!isExecutableFileFor(executable, platform, opts.isExecutable)) return Promise.resolve(null);
  const timeoutMs = Math.max(50, opts.timeoutMs ?? DEFAULT_AGY_TIMEOUT_MS);
  const maxBytes = Math.max(1024, opts.maxOutputBytes ?? DEFAULT_AGY_MAX_OUTPUT_BYTES);
  const env = cleanSpawnEnv(opts.env, opts.home, platform);

  return new Promise((resolve) => {
    let child;
    try {
      child = spawnFn(executable, [...opts.args], {
        cwd: opts.cwd,
        env,
        stdio: ["ignore", "pipe", "ignore"],
        // No Windows, `detached: true` aloca console próprio e anula `windowsHide: true`.
        detached: !isWin,
        windowsHide: true,
      });
    } catch {
      resolve(null);
      return;
    }

    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let aborted = false;
    let settled = false;
    let reapTimer: NodeJS.Timeout | undefined;

    const finish = (value: string | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(reapTimer);
      child.stdout.destroy();
      resolve(value);
    };

    const abort = () => {
      if (aborted) return;
      aborted = true;
      // Mesmo com o principal encerrado: se a saída não fechou, um filho dele ainda a segura.
      if (isWin) {
        killWindowsProcessTree(child.pid, () => child.kill(), spawnFn);
      } else {
        killProcessGroup(child.pid, () => child.kill("SIGKILL"));
      }
      // Espera o sistema recolher a árvore/grupo encerrado antes de resolver, evitando órfãos/zumbis.
      reapTimer = setTimeout(() => finish(null), 200);
      reapTimer.unref();
    };

    const timer = setTimeout(abort, timeoutMs);
    timer.unref();

    child.stdout.on("data", (chunk: Buffer) => {
      if (aborted) return;
      totalBytes += chunk.length;
      if (totalBytes > maxBytes) {
        chunks.length = 0;
        abort();
        return;
      }
      chunks.push(chunk);
    });

    child.on("error", () => finish(null));
    child.on("close", (code, signal) => {
      if (aborted || code !== 0 || signal !== null) {
        finish(null);
        return;
      }
      finish(Buffer.concat(chunks, totalBytes).toString("utf8"));
    });
  });
}

/** Consulta por comando: no máximo uma em andamento, resultado guardado por alguns minutos e erro por menos tempo. */
export function cachedCommand(opts: {
  clock: () => number;
  cacheMs: number;
  errorCacheMs: number;
  find: () => string | null | Promise<string | null>;
  run: (executable: string) => Promise<string | null>;
  parse: (stdout: string, readAt: number) => RawUsageReading | null;
  isExecutable?: (path: string) => boolean;
}): UsageSource {
  const checkExe = opts.isExecutable ?? ((p: string) => isExecutableFileFor(p));
  let bin: string | null = null;
  let cache: { reading: RawUsageReading | null; expiresAt: number } | null = null;
  let inFlight: Promise<RawUsageReading | null> | null = null;

  async function consult(): Promise<RawUsageReading | null> {
    let reading: RawUsageReading | null = null;
    try {
      if (!bin || !checkExe(bin)) bin = await opts.find();
      const stdout = bin ? await opts.run(bin) : null;
      if (stdout !== null) reading = opts.parse(stdout, opts.clock());
    } catch {
      reading = null;
    }
    const ttl = reading ? opts.cacheMs : opts.errorCacheMs;
    cache = ttl > 0 ? { reading, expiresAt: opts.clock() + ttl } : null;
    return reading;
  }

  return (now) => {
    if (cache && now < cache.expiresAt) return cache.reading;
    return (inFlight ??= consult().finally(() => { inFlight = null; }));
  };
}

export interface CreateUsageReaderOptions {
  home?: string;
  env?: NodeJS.ProcessEnv;
  shell?: string;
  shellArgs?: string[];
  now?: () => number;
  /** Leitura do Claude Code (`createClaudeUsage`). Ausente = sem informação. */
  claude?: UsageSource;
  /** Sobrescreve a pasta `sessions` do Codex (testes) ou limites de leitura. */
  codexSessionsDir?: string;
  codexMaxFiles?: number;
  codexMaxTailBytes?: number;
  /** Caminho fixo do executável `agy` (testes) ou resolvedor customizado. */
  agyExecutable?: string | null | (() => string | null | Promise<string | null>);
  agyTimeoutMs?: number;
  agyMaxOutputBytes?: number;
  agyCacheMs?: number;
  agyErrorCacheMs?: number;
  platform?: NodeJS.Platform;
  isExecutable?: (path: string) => boolean;
  spawnImpl?: typeof spawn;
}

/**
 * Cria o leitor de uso para `GET /api/usage`.
 * - `agy` tem no máximo 1 chamada em voo por vez e guarda o resultado em cache por alguns minutos.
 * - Falha em qualquer fonte afeta apenas aquela IA (`state: "none"`).
 */
export function createUsageReader(opts: CreateUsageReaderOptions = {}): () => Promise<UsageReport> {
  const platform = opts.platform ?? process.platform;
  const isWin = platform === "win32";
  const checkExe = (p: string) => isExecutableFileFor(p, platform, opts.isExecutable);
  const clock = opts.now ?? Date.now;
  const claudeSource = opts.claude ?? (() => null);
  const cacheMs = Math.max(0, opts.agyCacheMs ?? DEFAULT_AGY_CACHE_MS);
  const errorCacheMs = Math.max(0, opts.agyErrorCacheMs ?? Math.min(cacheMs, DEFAULT_AGY_ERROR_CACHE_MS));

  /** Até quando repetir direto com a opção, sem perguntar de novo ao terminal da pessoa: ela pode tirá-la de lá. */
  let fileLoginUntil = 0;
  const readAgy = cachedCommand({
    clock,
    cacheMs,
    errorCacheMs,
    isExecutable: checkExe,
    find: async () => {
      if (typeof opts.agyExecutable === "function") return opts.agyExecutable();
      if (opts.agyExecutable !== undefined) return opts.agyExecutable;
      return findAgentExecutable("agy", {
        home: opts.home,
        env: opts.env,
        shell: opts.shell,
        shellArgs: opts.shellArgs,
        timeoutMs: opts.agyTimeoutMs ? Math.min(FIND_BIN_TIMEOUT_MS, opts.agyTimeoutMs) : FIND_BIN_TIMEOUT_MS,
        platform,
        isExecutable: opts.isExecutable,
        spawnImpl: opts.spawnImpl,
      });
    },
    run: async (executable) => {
      const ask = (env = opts.env) => execUsageCommand({
        executable,
        args: ["usage", "--json"],
        env,
        home: opts.home,
        timeoutMs: opts.agyTimeoutMs,
        maxOutputBytes: opts.agyMaxOutputBytes,
        platform,
        isExecutable: opts.isExecutable,
        spawnImpl: opts.spawnImpl,
      });
      const base = opts.env ?? process.env;
      const asInTab = { ...base, [AGY_FILE_LOGIN]: "1" };
      if (clock() < fileLoginUntil) {
        const again = await ask(asInTab);
        if (again === null) fileLoginUntil = 0;
        return again;
      }
      const first = await ask();
      if (first !== null || isWin || base[AGY_FILE_LOGIN] || !opts.shell) return first;
      // Falhou: na aba a pessoa pode ter a opção do login em arquivo. Só repete se o terminal dela disser que sim.
      const said = await askShellFor(AGY_LOGIN_SCRIPT, parseShellYes, opts.shell, [...(opts.shellArgs ?? []), "-i", "-c"], cleanSpawnEnv(opts.env, opts.home, platform), FIND_BIN_TIMEOUT_MS);
      if (said.path === null) return first;
      const second = await ask(asInTab);
      if (second !== null) fileLoginUntil = clock() + AGY_FILE_LOGIN_MS;
      return second;
    },
    parse: parseAgyUsageJson,
  });

  async function safeSource(agent: UsageAgent, fn: (now: number) => RawUsageReading | null | Promise<RawUsageReading | null>, now: number): Promise<AgentUsage> {
    try {
      const raw = await fn(now);
      // Usa o maior entre `now` do início do pedido e o relógio atual (caso `agy` tenha acabado de medir).
      const checkNow = Math.max(now, clock());
      return normalizeReading(agent, raw, checkNow);
    } catch {
      return emptyAgentUsage(agent);
    }
  }

  return async (): Promise<UsageReport> => {
    const now = clock();
    const [claude, codex, agy] = await Promise.all([
      safeSource("claude", claudeSource, now),
      safeSource(
        "codex",
        (t) =>
          readCodexUsage(
            {
              home: opts.home,
              env: opts.env ?? {},
              sessionsDir: opts.codexSessionsDir,
              maxFiles: opts.codexMaxFiles,
              maxTailBytes: opts.codexMaxTailBytes,
            },
            t,
          ),
        now,
      ),
      safeSource("agy", readAgy, now),
    ]);
    return { agents: [claude, codex, agy] };
  };
}

/** Atalho para saber a pasta padrão de sessões do Codex de uma conta. */
export function codexSessionsDirFor(env: Record<string, string | undefined>, home: string): string {
  return join(codexHome(env, home), "sessions");
}
