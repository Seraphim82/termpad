/**
 * Mini-diff do cartão de aprovação (item 13): o que a edição tira e põe no arquivo.
 *
 * Roda dentro do hook (src/claude-hook.ts), com o `tool_input` do pedido e o arquivo como está
 * agora. O resultado só vai para o app, pelo canal autenticado: nunca para push nem log.
 *
 * Regras:
 * - Nada é cortado em silêncio: todo corte ou limite vira um aviso (`notes`) no cartão.
 * - `.env`, chaves e pastas sensíveis: o conteúdo nunca sai daqui, só o caminho e o aviso.
 * - Nunca lança: sem conseguir montar, o cartão mostra o caminho e "não deu para montar o diff".
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { sanitizeApprovalText } from "./approvals.ts";
import { decodeText } from "./files.ts";
import { isProtectedFile } from "./git-check.ts";
import { createGitRunner, type GitRunner } from "./git.ts";
import { unsafeRepoConfigKeys } from "./git-safe.ts";
import { isBlockedRelative, realpathNative } from "./safe-path.ts";

/** Linhas mostradas no cartão (contexto e separadores inclusos). */
export const MAX_APPROVAL_DIFF_LINES = 200;
/** Uma linha maior que isto é cortada, com marcador (arquivo minificado). */
export const MAX_APPROVAL_DIFF_LINE_CHARS = 400;
/** Soma dos textos de todas as linhas. */
export const MAX_APPROVAL_DIFF_CHARS = 24_000;
/** Arquivo atual maior que isto não é lido. */
const MAX_FILE_BYTES = 2 * 1024 * 1024;
/** Miolo maior que isto (linhas antigas × novas) sai como "tira tudo, põe tudo". */
const MAX_LCS_CELLS = 2_000_000;
const CONTEXT = 3;

/** "+" entra, "-" sai, " " contexto, "@" separador de trecho, "f" nome do arquivo (patch com vários). */
export const DIFF_LINE_KINDS = ["+", "-", " ", "@", "f"] as const;
export type DiffLineKind = (typeof DIFF_LINE_KINDS)[number];
/** [tipo, número da linha (0 = sem número), texto] */
export type ApprovalDiffLine = [DiffLineKind, number, string];

/**
 * - `new`: o arquivo não existe, será criado.
 * - `truncated`: há mais linhas (ou texto de linha) do que aparece.
 * - `protected`: conteúdo escondido (.env, chaves).
 * - `unavailable`: não deu para montar o diff.
 * - `binary`: o arquivo atual não é texto (ou é grande demais para comparar).
 * - `fragment`: trecho não localizado no arquivo; mostra só o que o pedido trouxe.
 * - `partial`: mostra só o texto novo (célula de notebook).
 * - `eol`: muda também quebras de linha ou o fim do arquivo.
 * - `dirty`: o arquivo já tem alteração sem commit.
 * - `unchecked`: não deu para conferir isso (git lento, configuração do repositório que executa programa).
 */
export const DIFF_NOTES = ["new", "truncated", "protected", "unavailable", "binary", "fragment", "partial", "eol", "dirty", "unchecked"] as const;
export type DiffNote = (typeof DIFF_NOTES)[number];

export interface ApprovalDiff {
  lines: ApprovalDiffLine[];
  /** Linhas do diff inteiro (sem os separadores); maior que o mostrado quando houve corte. */
  total: number;
  add: number;
  del: number;
  notes: DiffNote[];
}

export interface BuiltDiff {
  /** Caminho(s) do pedido, já seguros para mostrar: substitui o `detail`. */
  detail: string;
  diff: ApprovalDiff;
  /** Caminhos absolutos, para conferir se já há alteração sem commit. */
  paths: string[];
}

const EDIT_TOOLS = new Set(["Edit", "Write", "NotebookEdit", "apply_patch", "edit_file", "write_file"]);

/** Ferramentas que gravam arquivo e ganham diff (Claude Code, Codex e agy). */
export function isEditTool(tool: unknown): boolean {
  return typeof tool === "string" && EDIT_TOOLS.has(tool);
}

type Op = [kind: "+" | "-" | " ", oldNo: number, newNo: number, text: string];

function splitLines(text: string): string[] {
  if (text === "") return [];
  const lines = text.split("\n");
  if (lines.at(-1) === "") lines.pop();
  return lines;
}

/** Diferença linha a linha (LCS no miolo que sobra depois de tirar começo e fim iguais). */
export function diffLines(a: string[], b: string[]): Op[] {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const ops: Op[] = [];
  for (let i = 0; i < start; i++) ops.push([" ", i + 1, i + 1, a[i]!]);
  const n = endA - start;
  const m = endB - start;
  let i = 0;
  let j = 0;
  if (n > 0 && m > 0 && n * m <= MAX_LCS_CELLS) {
    const w = m + 1;
    const t = new Uint32Array((n + 1) * w);
    for (let x = n - 1; x >= 0; x--) {
      for (let y = m - 1; y >= 0; y--) {
        t[x * w + y] = a[start + x] === b[start + y] ? t[(x + 1) * w + y + 1]! + 1 : Math.max(t[(x + 1) * w + y]!, t[x * w + y + 1]!);
      }
    }
    while (i < n && j < m) {
      if (a[start + i] === b[start + j]) {
        ops.push([" ", start + i + 1, start + j + 1, a[start + i]!]);
        i++;
        j++;
      } else if (t[(i + 1) * w + j]! >= t[i * w + j + 1]!) {
        ops.push(["-", start + i + 1, 0, a[start + i]!]);
        i++;
      } else {
        ops.push(["+", 0, start + j + 1, b[start + j]!]);
        j++;
      }
    }
  }
  for (; i < n; i++) ops.push(["-", start + i + 1, 0, a[start + i]!]);
  for (; j < m; j++) ops.push(["+", 0, start + j + 1, b[start + j]!]);
  for (let k = 0; endA + k < a.length; k++) ops.push([" ", endA + k + 1, endB + k + 1, a[endA + k]!]);
  return ops;
}

/** Só as mudanças, com 3 linhas de contexto e "@" entre os trechos. */
function toHunks(ops: Op[], numbered: boolean): ApprovalDiffLine[] {
  const keep = new Uint8Array(ops.length);
  for (let i = 0; i < ops.length; i++) {
    if (ops[i]![0] === " ") continue;
    for (let k = Math.max(0, i - CONTEXT); k <= Math.min(ops.length - 1, i + CONTEXT); k++) keep[k] = 1;
  }
  const out: ApprovalDiffLine[] = [];
  let last = -1;
  for (let i = 0; i < ops.length; i++) {
    if (!keep[i]) continue;
    if (last >= 0 && i !== last + 1) out.push(["@", 0, ""]);
    const [kind, oldNo, newNo, text] = ops[i]!;
    out.push([kind, numbered ? (kind === "-" ? oldNo : newNo) : 0, text]);
    last = i;
  }
  return out;
}

/** Aplica os limites e deixa cada linha segura para mostrar. Todo corte vira `truncated`. */
function finish(all: ApprovalDiffLine[], notes: DiffNote[]): ApprovalDiff {
  let add = 0;
  let del = 0;
  let total = 0;
  for (const [kind] of all) {
    if (kind === "+") add++;
    else if (kind === "-") del++;
    if (kind !== "@") total++;
  }
  const lines: ApprovalDiffLine[] = [];
  let chars = 0;
  let cut = false;
  for (const [kind, no, raw] of all) {
    // Corta antes de limpar: uma linha de vários MB não é percorrida à toa.
    const head = raw.slice(0, MAX_APPROVAL_DIFF_LINE_CHARS + 1);
    let text = sanitizeApprovalText(head, Number.MAX_SAFE_INTEGER);
    if (raw.length > MAX_APPROVAL_DIFF_LINE_CHARS || text.length > MAX_APPROVAL_DIFF_LINE_CHARS) {
      text = `${text.slice(0, MAX_APPROVAL_DIFF_LINE_CHARS - 1).replace(/[\uD800-\uDBFF]$/, "")}…`;
      cut = true;
    }
    if (lines.length >= MAX_APPROVAL_DIFF_LINES || chars + text.length > MAX_APPROVAL_DIFF_CHARS) {
      cut = true;
      break;
    }
    lines.push([kind, no, text]);
    chars += text.length;
  }
  return { lines, total, add, del, notes: cut ? [...notes, "truncated"] : notes };
}

const bare = (note: DiffNote): ApprovalDiff => ({ lines: [], total: 0, add: 0, del: 0, notes: [note] });

/** Caminho sensível (o nome pedido ou o destino real de um link)? */
export function isSensitivePath(path: string, home: string): boolean {
  const candidates = [path];
  try {
    candidates.push(realpathNative(path));
  } catch {
    // Arquivo novo: a pasta pode ser um link para um lugar sensível.
    try {
      candidates.push(join(realpathNative(dirname(path)), path.slice(dirname(path).length + 1)));
    } catch {}
  }
  let realHome = home;
  try {
    realHome = realpathNative(home);
  } catch {}
  return candidates.some((p) => {
    if (isProtectedFile(p)) return true;
    for (const root of [home, realHome]) {
      const rel = relative(root, p);
      if (rel && !rel.startsWith("..") && !isAbsolute(rel)) return isBlockedRelative(rel);
    }
    return isBlockedRelative(process.platform === "win32" ? p.replace(/^[a-z]:/i, "").replace(/^[\\/]+/, "") : p.replace(/^\/+/, ""));
  });
}

type Current = { kind: "missing" } | { kind: "opaque" } | { kind: "text"; text: string };

function readCurrent(path: string): Current {
  let st;
  try {
    st = statSync(path);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    return code === "ENOENT" || code === "ENOTDIR" ? { kind: "missing" } : { kind: "opaque" };
  }
  // Só arquivo comum: ler um FIFO ou dispositivo travaria o hook.
  if (!st.isFile() || st.size > MAX_FILE_BYTES) return { kind: "opaque" };
  try {
    const text = decodeText(readFileSync(path));
    return text === null ? { kind: "opaque" } : { kind: "text", text };
  } catch {
    return { kind: "opaque" };
  }
}

/** Todas as quebras são CRLF? */
function isCrlf(text: string): boolean {
  return text.includes("\r\n") && !/(^|[^\r])\n/.test(text);
}

function compare(before: string, after: string, notes: DiffNote[]): ApprovalDiff {
  const crlfA = isCrlf(before);
  const crlfB = isCrlf(after);
  // CRLF em tudo não vira um ␍ em cada linha; misturado fica visível.
  const a = crlfA ? before.replaceAll("\r\n", "\n") : before;
  const b = crlfB ? after.replaceAll("\r\n", "\n") : after;
  const eolChanged = before !== "" && after !== "" && (a.endsWith("\n") !== b.endsWith("\n") || (crlfA !== crlfB && a.includes("\n") && b.includes("\n")));
  return finish(toHunks(diffLines(splitLines(a), splitLines(b)), true), eolChanged ? [...notes, "eol"] : notes);
}

function editDiff(path: string, oldText: string, newText: string, all: boolean): ApprovalDiff {
  const cur = readCurrent(path);
  if (cur.kind === "missing" && oldText === "") return compare("", newText, ["new"]);
  if (cur.kind === "text") {
    // O Claude Code lê CRLF como LF: compara do mesmo jeito.
    const file = isCrlf(cur.text) && !oldText.includes("\r\n") ? cur.text.replaceAll("\r\n", "\n") : cur.text;
    if (oldText === "" && file === "") return compare("", newText, []);
    if (oldText !== "") {
      const at = file.indexOf(oldText);
      const again = at >= 0 && file.indexOf(oldText, at + 1) >= 0;
      if (at >= 0 && all) return compare(file, file.split(oldText).join(newText), []);
      if (at >= 0 && !again) return compare(file, file.slice(0, at) + newText + file.slice(at + oldText.length), []);
    }
  }
  return finish(toHunks(diffLines(splitLines(oldText), splitLines(newText)), false), ["fragment"]);
}

function writeDiff(path: string, content: string): ApprovalDiff {
  const cur = readCurrent(path);
  if (cur.kind === "missing") return compare("", content, ["new"]);
  if (cur.kind === "opaque") return compare("", content, ["binary"]);
  return compare(cur.text, content, []);
}

/** Texto do `apply_patch` do Codex: arquivos citados e linhas prontas. null = formato desconhecido. */
export function parseCodexPatch(patch: string): { files: string[]; lines: ApprovalDiffLine[] } | null {
  const files: string[] = [];
  const lines: ApprovalDiffLine[] = [];
  const rows = patch.replace(/\r\n/g, "\n").split("\n");
  const begin = rows.findIndex((r) => r.trim() === "*** Begin Patch");
  if (begin < 0) return null;
  let ended = false;
  for (const row of rows.slice(begin + 1)) {
    if (row.trim() === "*** End Patch") {
      ended = true;
      break;
    }
    const h = /^\*\*\* (Add File|Update File|Delete File|Move to): (.+)$/.exec(row);
    if (h) {
      const path = h[2]!.trim();
      files.push(path);
      const label = { "Add File": "cria", "Update File": "altera", "Delete File": "apaga", "Move to": "move para" }[h[1]!]!;
      lines.push(["f", 0, `${label}: ${path}`]);
    } else if (row.startsWith("*** End of File")) continue;
    else if (row.startsWith("@@")) lines.push(["@", 0, row.slice(2).trim()]);
    else if (row.startsWith("+")) lines.push(["+", 0, row.slice(1)]);
    else if (row.startsWith("-")) lines.push(["-", 0, row.slice(1)]);
    else lines.push([" ", 0, row.startsWith(" ") ? row.slice(1) : row]);
  }
  return ended && files.length > 0 ? { files, lines } : null;
}

const str = (v: unknown): string | null => (typeof v === "string" ? v : null);

/**
 * Monta o diff do pedido. null = a ferramenta não grava arquivo (o cartão fica como sempre foi).
 * `cwd` vem do evento da IA e resolve caminho relativo.
 */
export function buildApprovalDiff(tool: unknown, input: unknown, cwd: unknown, home: string = homedir()): BuiltDiff | null {
  if (!isEditTool(tool)) return null;
  const i = (typeof input === "object" && input !== null ? input : {}) as Record<string, unknown>;
  const base = typeof cwd === "string" && isAbsolute(cwd) ? cwd : home;
  try {
    if (tool === "apply_patch") {
      const raw = Array.isArray(i.command) ? i.command.filter((x) => typeof x === "string").join("\n") : (str(i.command) ?? str(i.input) ?? "");
      const patch = parseCodexPatch(raw);
      if (!patch) {
        // Formato desconhecido: não dá para saber quais arquivos toca, então o texto não é mostrado.
        return { detail: "", diff: bare("unavailable"), paths: [] };
      }
      const detail = sanitizeApprovalText([...new Set(patch.files)].join("\n"));
      const paths = [...new Set(patch.files)].map((f) => resolve(base, f));
      if (paths.some((p) => isSensitivePath(p, home))) return { detail, diff: bare("protected"), paths };
      return { detail, diff: finish(patch.lines, []), paths };
    }
    const rawPath = str(i.file_path) ?? str(i.notebook_path) ?? str(i.Path);
    if (!rawPath) return { detail: "", diff: bare("unavailable"), paths: [] };
    const detail = sanitizeApprovalText(rawPath);
    const path = resolve(base, rawPath);
    const paths = [path];
    const built = (diff: ApprovalDiff): BuiltDiff => ({ detail, diff, paths });
    try {
      if (isSensitivePath(path, home)) return built(bare("protected"));
      const source = str(i.new_source);
      if (tool === "NotebookEdit") return built(source === null ? bare("unavailable") : finish(splitLines(source).map((t) => ["+", 0, t]), ["partial"]));
      const oldText = str(i.old_string) ?? str(i.Target);
      const newText = str(i.new_string) ?? str(i.Replacement);
      if (oldText !== null && newText !== null) return built(editDiff(path, oldText, newText, i.replace_all === true));
      const content = str(i.content) ?? str(i.Content);
      return built(content === null ? bare("unavailable") : writeDiff(path, content));
    } catch {
      return built(bare("unavailable"));
    }
  } catch {
    return { detail: "", diff: bare("unavailable"), paths: [] };
  }
}

/** Quanto a conferência do git pode atrasar o cartão (a 1ª execução do git da Apple passa de 0,7 s). */
export const GIT_CHECK_BUDGET_MS = 2_000;

/** `checkUncommitted` só com sim ou não ("não deu para conferir" = não). */
export async function hasUncommittedChanges(paths: string[], budgetMs?: number, run?: GitRunner): Promise<boolean> {
  return (await checkUncommitted(paths, budgetMs, run)) === true;
}

/**
 * Algum dos arquivos já tem alteração sem commit? Responde em até `budgetMs`. Fora de repositório =
 * false. null = não deu para conferir (git lento ou ausente, configuração que executa programa).
 */
export async function checkUncommitted(paths: string[], budgetMs = GIT_CHECK_BUDGET_MS, run: GitRunner = createGitRunner()): Promise<boolean | null> {
  if (paths.length === 0) return false;
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<null>((r) => {
    timer = setTimeout(() => r(null), budgetMs);
  });
  const check = async (): Promise<boolean | null> => {
    const dir = dirname(paths[0]!);
    // Arquivo novo numa pasta que ainda não existe: não há o que conferir.
    if (!existsSync(dir)) return false;
    const opts = { timeoutMs: budgetMs, env: { GIT_OPTIONAL_LOCKS: "0" } };
    const cfg = await run(dir, ["config", "--list", "--show-scope", "-z"], opts);
    if (cfg.code !== 0 || cfg.truncated || unsafeRepoConfigKeys(cfg.stdout.toString("utf8")).length > 0) return null;
    const args = ["status", "--porcelain=v2", "-z", "--untracked-files=all", "--ignore-submodules=all", "--"];
    const r = await run(dir, [...args, ...paths.slice(0, 50).map((p) => `:(literal)${p}`)], opts);
    if (r.code !== 0) return /not a git repository/i.test(r.stderr) ? false : null;
    return r.stdout.length > 0;
  };
  try {
    return await Promise.race([check().catch(() => null), late]);
  } finally {
    clearTimeout(timer);
  }
}

/** Valida o diff que chega ao servidor. null = inválido. Devolve só os campos conhecidos. */
export function parseApprovalDiff(raw: unknown): ApprovalDiff | null {
  if (typeof raw !== "object" || raw === null) return null;
  const d = raw as Record<string, unknown>;
  const count = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
  if (!count(d.total) || !count(d.add) || !count(d.del) || !Array.isArray(d.lines) || !Array.isArray(d.notes)) return null;
  if (d.lines.length > MAX_APPROVAL_DIFF_LINES || d.notes.length > DIFF_NOTES.length) return null;
  if (!d.notes.every((n) => (DIFF_NOTES as readonly unknown[]).includes(n))) return null;
  const lines: ApprovalDiffLine[] = [];
  let chars = 0;
  for (const l of d.lines as unknown[]) {
    if (!Array.isArray(l) || l.length !== 3) return null;
    const [kind, no, text] = l as unknown[];
    if (!(DIFF_LINE_KINDS as readonly unknown[]).includes(kind) || !count(no) || typeof text !== "string") return null;
    if (text.length > MAX_APPROVAL_DIFF_LINE_CHARS || /\n/.test(text)) return null;
    const safe = sanitizeApprovalText(text, Number.MAX_SAFE_INTEGER);
    if (safe !== text) return null; // o hook já limpa; texto cru aqui não veio dele
    chars += text.length;
    lines.push([kind as DiffLineKind, no, text]);
  }
  if (chars > MAX_APPROVAL_DIFF_CHARS) return null;
  return { lines, total: d.total, add: d.add, del: d.del, notes: [...new Set(d.notes as DiffNote[])] };
}
