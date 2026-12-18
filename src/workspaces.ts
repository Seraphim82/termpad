/**
 * Workspaces (item 8): um projeto salvo = abas (nome + pasta), qual está ativa e os pares de abas
 * divididas (item 8b; o formato antigo, com um único `split`, ainda é lido e vira um par).
 *
 * Não existe campo de comando: restaurar só abre shells nas pastas, nunca reexecuta nada.
 * Guardado no Mac (`~/.termpad/workspaces.json`, 0600, troca atômica) para o Safari e o app nativo
 * verem a mesma lista. Arquivo ilegível = lista vazia para ler e recusa para gravar: nada é
 * sobrescrito por cima de um arquivo que não entendemos (fail-closed).
 */
import { chmodSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, basename } from "node:path";
import { randomBytes } from "node:crypto";
import { sanitizeSessionName } from "./sessions.ts";

export const MAX_WORKSPACES = 20;
export const MAX_WORKSPACE_TABS = 9;
export const MAX_WORKSPACE_DIR_CHARS = 512;
/** Pares por workspace (9 abas = 4 pares e uma solta; igual ao app). */
export const MAX_WORKSPACE_PAIRS = 4;
/** Arquivo maior que isto não é lido (20 × 9 abas cabem com folga). */
export const MAX_WORKSPACES_FILE_BYTES = 256 * 1024;

export interface WorkspaceTab {
  name: string;
  /** Pasta relativa à raiz de arquivos, no formato `~/proj`; null = pasta padrão. */
  dir: string | null;
}

export interface Workspace {
  name: string;
  tabs: WorkspaceTab[];
  /** Índice da aba ativa. */
  active: number;
  /** Pares de abas divididas: [esquerda, direita], índices distintos, cada aba em no máximo um par. */
  pairs: Array<[number, number]>;
}

/** Nome de workspace: mesma regra do nome de aba (sem controle/ANSI, até 40 caracteres). */
export function sanitizeWorkspaceName(raw: unknown): string | null {
  return typeof raw === "string" ? sanitizeSessionName(raw) : null;
}

/** Pasta guardada: só `~` ou `~/…`, sem controle, sem `..`, até 512 caracteres. */
export function sanitizeWorkspaceDir(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  if (raw.length === 0 || raw.length > MAX_WORKSPACE_DIR_CHARS || /[\x00-\x1f\x7f]/.test(raw)) return null;
  if (raw !== "~" && !raw.startsWith("~/")) return null;
  if (raw.split("/").some((seg) => seg === "..")) return null;
  return raw;
}

function isIndex(n: unknown, len: number): n is number {
  return typeof n === "number" && Number.isInteger(n) && n >= 0 && n < len;
}

/** Pares válidos: até 4, cada um com 2 índices distintos e nenhuma aba em dois pares. Inválido = null. */
export function parsePairs(raw: unknown, len: number): Array<[number, number]> | null {
  if (!Array.isArray(raw) || raw.length > MAX_WORKSPACE_PAIRS) return null;
  const used = new Set<number>();
  const out: Array<[number, number]> = [];
  for (const p of raw) {
    if (!Array.isArray(p) || p.length !== 2) return null;
    const [l, r] = p as unknown[];
    if (!isIndex(l, len) || !isIndex(r, len) || l === r || used.has(l) || used.has(r)) return null;
    used.add(l);
    used.add(r);
    out.push([l, r]);
  }
  return out;
}

/**
 * Pares a partir do que veio: `pairs` (formato do item 8b) ou o `split` antigo (item 8), que vira
 * um par com a ativa (a que vem antes na barra à esquerda, como o app faz). Os dois juntos,
 * nenhum dos dois quando `requireOne`, ou valor inválido = null.
 */
function pairsFrom(r: Record<string, unknown>, active: number, len: number, requireOne: boolean): Array<[number, number]> | null {
  const hasPairs = r.pairs !== undefined;
  const hasSplit = r.split !== undefined;
  if (hasPairs && hasSplit) return null;
  if (hasPairs) return parsePairs(r.pairs, len);
  if (!hasSplit) return requireOne ? null : [];
  if (r.split === null) return [];
  if (!isIndex(r.split, len) || r.split === active) return null;
  return [[Math.min(active, r.split), Math.max(active, r.split)]];
}

/** Valida um workspace vindo do disco. Qualquer campo errado = null (o arquivo inteiro vira ilegível). */
export function parseWorkspace(raw: unknown): Workspace | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const name = sanitizeWorkspaceName(r.name);
  if (!name || name !== r.name) return null;
  if (!Array.isArray(r.tabs) || r.tabs.length === 0 || r.tabs.length > MAX_WORKSPACE_TABS) return null;
  const tabs: WorkspaceTab[] = [];
  for (const t of r.tabs) {
    if (!t || typeof t !== "object") return null;
    const tt = t as Record<string, unknown>;
    const tabName = sanitizeWorkspaceName(tt.name);
    if (!tabName || tabName !== tt.name) return null;
    if (tt.dir !== null && sanitizeWorkspaceDir(tt.dir) === null) return null;
    tabs.push({ name: tabName, dir: tt.dir as string | null });
  }
  if (!isIndex(r.active, tabs.length)) return null;
  const pairs = pairsFrom(r, r.active, tabs.length, true);
  if (!pairs) return null;
  return { name, tabs, active: r.active, pairs };
}

export type StoreRead = { ok: true; workspaces: Workspace[] } | { ok: false };

/** Lê o conteúdo do arquivo. Texto vazio = lista vazia; JSON ou formato inválido = ilegível. */
export function parseStore(text: string): StoreRead {
  if (text.trim() === "") return { ok: true, workspaces: [] };
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false };
  }
  const list = (data as { workspaces?: unknown } | null)?.workspaces;
  if (!data || typeof data !== "object" || !Array.isArray(list) || list.length > MAX_WORKSPACES) return { ok: false };
  const out: Workspace[] = [];
  const seen = new Set<string>();
  for (const item of list) {
    const ws = parseWorkspace(item);
    if (!ws || seen.has(ws.name.toLowerCase())) return { ok: false };
    seen.add(ws.name.toLowerCase());
    out.push(ws);
  }
  return { ok: true, workspaces: out };
}

/** Lê o arquivo. Não existe = lista vazia; ilegível/grande demais/sem permissão = { ok: false }. */
export function loadWorkspaces(file: string): StoreRead {
  let buf: Buffer;
  try {
    buf = readFileSync(file);
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "ENOENT" ? { ok: true, workspaces: [] } : { ok: false };
  }
  if (buf.length > MAX_WORKSPACES_FILE_BYTES) return { ok: false };
  return parseStore(buf.toString("utf8"));
}

/** Grava a lista inteira com troca atômica (arquivo temporário + rename), sempre 0600. */
export function saveWorkspaces(file: string, workspaces: Workspace[]): void {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const tmp = join(dirname(file), `.${basename(file)}.${randomBytes(6).toString("hex")}.tmp`);
  try {
    writeFileSync(tmp, JSON.stringify({ workspaces }, null, 2) + "\n", { mode: 0o600, flag: "wx" });
    chmodSync(tmp, 0o600);
    renameSync(tmp, file);
  } catch (err) {
    rmSync(tmp, { force: true });
    throw err;
  }
}

/** Troca o de mesmo nome (sem diferenciar maiúsculas) ou acrescenta no fim. Cheio = null. */
export function upsertWorkspace(list: Workspace[], ws: Workspace): Workspace[] | null {
  const key = ws.name.toLowerCase();
  const idx = list.findIndex((w) => w.name.toLowerCase() === key);
  if (idx !== -1) return list.map((w, i) => (i === idx ? ws : w));
  if (list.length >= MAX_WORKSPACES) return null;
  return [...list, ws];
}

/** Tira pelo nome (sem diferenciar maiúsculas). Não achou = null. */
export function removeWorkspace(list: Workspace[], name: string): Workspace[] | null {
  const key = name.toLowerCase();
  const next = list.filter((w) => w.name.toLowerCase() !== key);
  return next.length === list.length ? null : next;
}

/** O que o app manda para salvar: as abas abertas (sessão + nome), a ativa e os pares (ou o `split` antigo). */
export interface SaveRequest {
  name: string;
  tabs: Array<{ session: string | null; name: string }>;
  active: number;
  pairs: Array<[number, number]>;
}

const SESSION_ID_RE = /^[0-9a-f-]{36}$/i;

/** Valida o corpo do PUT. Qualquer campo errado = null (400). */
export function parseSaveRequest(raw: unknown): SaveRequest | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const name = sanitizeWorkspaceName(r.name);
  if (!name) return null;
  if (!Array.isArray(r.tabs) || r.tabs.length === 0 || r.tabs.length > MAX_WORKSPACE_TABS) return null;
  const tabs: SaveRequest["tabs"] = [];
  for (const t of r.tabs) {
    if (!t || typeof t !== "object") return null;
    const tt = t as Record<string, unknown>;
    const tabName = sanitizeWorkspaceName(tt.name);
    if (!tabName) return null;
    let session: string | null = null;
    if (tt.session !== null && tt.session !== undefined) {
      if (typeof tt.session !== "string" || !SESSION_ID_RE.test(tt.session)) return null;
      session = tt.session;
    }
    tabs.push({ session, name: tabName });
  }
  if (!isIndex(r.active, tabs.length)) return null;
  const pairs = pairsFrom(r, r.active, tabs.length, false);
  if (!pairs) return null;
  return { name, tabs, active: r.active, pairs };
}
