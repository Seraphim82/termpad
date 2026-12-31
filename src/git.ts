/**
 * Git e diff pelo iPad (item 5 do roteiro): status, diff, preparar/tirar da preparação, commit e push.
 *
 * - Sempre `spawn` com argumentos separados (nunca `sh -c`) e `--` antes de caminhos.
 * - Formatos estáveis: `status --porcelain=v2 -z --branch`.
 * - Repositório (e o topo dele) precisa estar dentro da raiz permitida; caminhos vindos do iPad só
 *   valem se aparecem no status atual. Arquivo protegido (.env, chaves...) aparece no status, mas o
 *   diff é recusado.
 * - Nada do repositório executa: ver `git-safe.ts` (fsmonitor/hooks/filtros neutralizados ou recusados).
 *   No commit rodam só as checagens do TermPad (`git-check.ts`, as mesmas de `src/git-hooks/`).
 * - Commit leva a "impressão" do que foi revisado (HEAD + preparados) e é feito numa cópia do índice,
 *   com o branch andando só se HEAD não mudou: sem janela de milissegundos (ver `commit`).
 *   Push leva o branch e o commit vistos na tela; envia exatamente aquele commit, nunca `--force`.
 */
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";
import { isBlockedRelative, resolveInsideRoot } from "./safe-path.ts";
import { GIT_CHECK_SCRIPT, safeGitArgs, safeGitEnv, TERMPAD_HOOKS_DIR, unsafeRepoConfigKeys } from "./git-safe.ts";

/** Diff maior que isto é cortado (o iPad fica lento acima disso). */
export const MAX_DIFF_BYTES = 1024 * 1024;
/** Máximo de arquivos listados no status. */
export const MAX_STATUS_ENTRIES = 2000;
/** Maior mensagem de commit aceita. */
export const MAX_COMMIT_MESSAGE_CHARS = 10_000;
/** Máximo de arquivos por pedido de preparar/tirar. */
export const MAX_PATHS_PER_REQUEST = 200;

const TIMEOUT_MS = 15_000;
const COMMIT_TIMEOUT_MS = 30_000;
const PUSH_TIMEOUT_MS = 60_000;
/** Saída de erro mostrada no iPad (hook barrando, push recusado). */
const MAX_MESSAGE_OUTPUT = 4000;

export type GitError = { ok: false; status: 400 | 403 | 404 | 409 | 413 | 422 | 500 | 503 | 504; error: string; detail?: string; keys?: string[] };

export interface GitRunResult {
  code: number | null;
  stdout: Buffer;
  stderr: string;
  truncated: boolean;
  timedOut: boolean;
}

export interface GitRunOptions {
  timeoutMs?: number;
  maxBytes?: number;
  env?: Record<string, string>;
}

export type GitRunner = (cwd: string, args: string[], opts?: GitRunOptions) => Promise<GitRunResult>;

export interface GitOptions {
  /** Executável do git (padrão "git", do PATH do serviço). */
  gitBin?: string;
  /** Pasta dos hooks usados no commit (padrão: os do TermPad). */
  hooksDir?: string;
  /** Node que roda o script de checagem dentro dos hooks (padrão: o mesmo do servidor). */
  nodeBin?: string;
  /** Para testes. */
  run?: GitRunner;
  /** Roda o `git-check.ts` (padrão: o Node do servidor). Para testes. */
  runCheck?: CheckRunner;
}

export type CheckRunner = (cwd: string, args: string[], env: Record<string, string>) => Promise<{ code: number | null; stderr: string; timedOut: boolean }>;

/** Roda `node git-check.ts <args>` com ambiente limpo + o índice da cópia. */
export function createCheckRunner(nodeBin: string = process.execPath, script: string = GIT_CHECK_SCRIPT): CheckRunner {
  return (cwd, args, env) =>
    new Promise((resolvePromise) => {
      const child = spawn(nodeBin, [script, ...args], { cwd, env: safeGitEnv(process.env, env), stdio: ["ignore", "ignore", "pipe"] });
      let err = "";
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        child.kill("SIGKILL");
      }, COMMIT_TIMEOUT_MS);
      child.stderr.on("data", (c: Buffer) => {
        if (err.length < 64 * 1024) err += c.toString("utf8");
      });
      const finish = (code: number | null) => {
        clearTimeout(timer);
        resolvePromise({ code, stderr: err, timedOut });
      };
      child.on("error", () => finish(127));
      child.on("close", (code) => finish(code));
    });
}

/**
 * Limpa a mensagem como `git commit --cleanup=strip`: tira linhas de comentário (#), espaços no fim das
 * linhas, linhas vazias repetidas e as do começo/fim; termina com uma quebra de linha.
 */
export function cleanCommitMessage(message: string): string {
  const lines = message
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .filter((l) => !l.startsWith("#"))
    .map((l) => l.replace(/[ \t]+$/, ""));
  const out: string[] = [];
  for (const l of lines) {
    if (l === "" && (out.length === 0 || out[out.length - 1] === "")) continue;
    out.push(l);
  }
  while (out.length > 0 && out[out.length - 1] === "") out.pop();
  return out.length ? `${out.join("\n")}\n` : "";
}

/** Roda o git com as proteções de `git-safe.ts`. Saída além de `maxBytes` é cortada (e o processo, parado). */
export function createGitRunner(gitBin = "git", hooksDir = TERMPAD_HOOKS_DIR): GitRunner {
  return (cwd, args, opts = {}) =>
    new Promise((resolvePromise) => {
      const maxBytes = opts.maxBytes ?? MAX_DIFF_BYTES * 4;
      const child = spawn(gitBin, [...safeGitArgs(hooksDir), ...args], {
        cwd,
        env: safeGitEnv(process.env, opts.env),
        stdio: ["ignore", "pipe", "pipe"],
      });
      const out: Buffer[] = [];
      let outBytes = 0;
      let err = "";
      let truncated = false;
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        child.kill("SIGKILL");
      }, opts.timeoutMs ?? TIMEOUT_MS);
      child.stdout.on("data", (chunk: Buffer) => {
        if (truncated) return;
        if (outBytes + chunk.length > maxBytes) {
          out.push(chunk.subarray(0, maxBytes - outBytes));
          outBytes = maxBytes;
          truncated = true;
          child.kill("SIGKILL");
          return;
        }
        out.push(chunk);
        outBytes += chunk.length;
      });
      child.stderr.on("data", (chunk: Buffer) => {
        if (err.length < 64 * 1024) err += chunk.toString("utf8");
      });
      const finish = (code: number | null) => {
        clearTimeout(timer);
        resolvePromise({ code, stdout: Buffer.concat(out), stderr: err, truncated, timedOut });
      };
      child.on("error", () => finish(127));
      child.on("close", (code) => finish(code));
    });
}

// ---------- status ----------

export type EntryKind = "changed" | "renamed" | "unmerged" | "untracked";

export interface StatusEntry {
  /** Caminho relativo ao topo do repositório, com "/". */
  path: string;
  /** Caminho anterior (só em renomeado/copiado). */
  origPath?: string;
  kind: EntryKind;
  /** Letra do lado preparado (índice) e do lado da pasta: ".", M, A, D, R, C, T, U, "?". */
  index: string;
  worktree: string;
  /** Item protegido (.env, chaves...): aparece, mas o diff não abre. */
  protected: boolean;
  /** Versão (objeto) do conteúdo preparado; o iPad usa para marcar o que mudou desde a revisão. */
  indexOid?: string;
}

export interface BranchInfo {
  /** Commit atual (40 hex) ou null num repositório sem commits. */
  oid: string | null;
  /** Nome do branch ou null (HEAD destacado). */
  head: string | null;
  upstream: string | null;
  ahead: number;
  behind: number;
}

/** Lê `git status --porcelain=v2 -z --branch`. */
export function parsePorcelainV2(output: string): { branch: BranchInfo; entries: StatusEntry[] } {
  const branch: BranchInfo = { oid: null, head: null, upstream: null, ahead: 0, behind: 0 };
  const entries: StatusEntry[] = [];
  const parts = output.split("\0");
  for (let i = 0; i < parts.length; i++) {
    const rec = parts[i] ?? "";
    if (!rec) continue;
    if (rec.startsWith("# ")) {
      const [, key, ...rest] = rec.split(" ");
      const value = rest.join(" ");
      if (key === "branch.oid") branch.oid = /^[0-9a-f]{40,64}$/.test(value) ? value : null;
      else if (key === "branch.head") branch.head = value === "(detached)" ? null : value;
      else if (key === "branch.upstream") branch.upstream = value;
      else if (key === "branch.ab") {
        const m = /^\+(\d+) -(\d+)$/.exec(value);
        if (m) {
          branch.ahead = Number(m[1]);
          branch.behind = Number(m[2]);
        }
      }
      continue;
    }
    const type = rec[0];
    if (type === "1") {
      // 1 XY sub mH mI mW hH hI caminho
      const f = splitFields(rec, 8);
      entries.push(entry(f.rest, "changed", f.fields[1] ?? "..", f.fields[7]));
    } else if (type === "2") {
      // 2 XY sub mH mI mW hH hI Xscore caminho \0 caminho-antigo
      const f = splitFields(rec, 9);
      const e = entry(f.rest, "renamed", f.fields[1] ?? "..", f.fields[7]);
      e.origPath = parts[++i] ?? "";
      entries.push(e);
    } else if (type === "u") {
      // u XY sub m1 m2 m3 mW h1 h2 h3 caminho
      const f = splitFields(rec, 10);
      entries.push(entry(f.rest, "unmerged", f.fields[1] ?? "UU"));
    } else if (type === "?") {
      entries.push(entry(rec.slice(2), "untracked", "??"));
    }
    // "!" (ignorado) não é pedido.
  }
  return { branch, entries };
}

function splitFields(rec: string, n: number): { fields: string[]; rest: string } {
  const fields: string[] = [];
  let pos = 0;
  for (let k = 0; k < n; k++) {
    const next = rec.indexOf(" ", pos);
    if (next < 0) return { fields, rest: "" };
    fields.push(rec.slice(pos, next));
    pos = next + 1;
  }
  return { fields, rest: rec.slice(pos) };
}

function entry(path: string, kind: EntryKind, xy: string, indexOid?: string): StatusEntry {
  const e: StatusEntry = { path, kind, index: xy[0] ?? ".", worktree: xy[1] ?? ".", protected: false };
  if (e.index !== "." && indexOid && /^[0-9a-f]{40,64}$/.test(indexOid)) e.indexOid = indexOid;
  return e;
}

// ---------- repositório ----------

export interface Repo {
  /** Topo do repositório (caminho real). */
  top: string;
  /** Topo relativo à raiz permitida, com "/" ("" = a própria raiz). */
  rel: string;
  realRoot: string;
}

export class GitService {
  private readonly run: GitRunner;
  private readonly nodeBin: string;
  private readonly runCheck: CheckRunner;
  /** Uma operação que grava por vez em cada repositório (o índice do git não aguenta duas). */
  private readonly locks = new Map<string, Promise<unknown>>();

  private readonly rootDir: string;

  constructor(rootDir: string, opts: GitOptions = {}) {
    this.rootDir = rootDir;
    this.run = opts.run ?? createGitRunner(opts.gitBin, opts.hooksDir);
    this.nodeBin = opts.nodeBin ?? process.execPath;
    this.runCheck = opts.runCheck ?? createCheckRunner(this.nodeBin);
  }

  /**
   * Acha o repositório de `rawPath` (pasta dentro da raiz; relativo = `baseDir`, a pasta da aba).
   * O topo precisa estar dentro da raiz e a configuração local não pode executar programas.
   */
  async findRepo(rawPath: string | null | undefined, baseDir?: string): Promise<{ ok: true; repo: Repo } | GitError> {
    const inside = resolveInsideRoot(this.rootDir, rawPath?.trim() ? rawPath : (baseDir ?? "~"), { allowRoot: true, baseDir });
    if (!inside.ok) return inside;
    let dir = inside.realTarget;
    try {
      if (!statSync(dir).isDirectory()) dir = join(dir, "..");
    } catch {
      return { ok: false, status: 404, error: "not_found" };
    }
    const top = await this.run(dir, ["rev-parse", "--show-toplevel"]);
    if (top.code !== 0) {
      if (top.code === 127) return { ok: false, status: 503, error: "git_unavailable" };
      return { ok: false, status: 404, error: "not_a_repo" };
    }
    const topPath = top.stdout.toString("utf8").replace(/\n$/, "");
    const topInside = resolveInsideRoot(this.rootDir, topPath, { allowRoot: true });
    if (!topInside.ok) return { ok: false, status: 403, error: "repo_outside_root" };
    const cfg = await this.run(topInside.realTarget, ["config", "--list", "--show-scope", "-z"]);
    if (cfg.code !== 0) return { ok: false, status: 500, error: "git_failed", detail: cleanOutput(cfg.stderr) };
    const unsafe = unsafeRepoConfigKeys(cfg.stdout.toString("utf8"));
    if (unsafe.length > 0) return { ok: false, status: 422, error: "unsafe_repo_config", keys: unsafe };
    return {
      ok: true,
      repo: { top: topInside.realTarget, rel: topInside.rel.split(sep).join("/"), realRoot: topInside.realRoot },
    };
  }

  /** Status + branch + impressão do que está preparado. */
  async status(repo: Repo): Promise<
    | {
        ok: true;
        branch: BranchInfo;
        entries: StatusEntry[];
        truncated: boolean;
        stagedPrint: string;
        remote: { name: string; url: string } | null;
      }
    | GitError
  > {
    const r = await this.run(
      repo.top,
      ["status", "--porcelain=v2", "-z", "--branch", "--untracked-files=all", "--ignore-submodules=dirty"],
      { env: { GIT_OPTIONAL_LOCKS: "0" } },
    );
    if (r.code !== 0 && !r.truncated) return gitFailure(r);
    const parsed = parsePorcelainV2(r.stdout.toString("utf8"));
    const truncated = r.truncated || parsed.entries.length > MAX_STATUS_ENTRIES;
    const entries = parsed.entries.slice(0, MAX_STATUS_ENTRIES).map((e) => ({ ...e, protected: this.isProtected(repo, e.path) || (e.origPath ? this.isProtected(repo, e.origPath) : false) }));
    const print = await this.stagedPrint(repo, parsed.branch.oid);
    if (!print.ok) return print;
    const remote = parsed.branch.head ? await this.pushTarget(repo, parsed.branch.head) : null;
    return {
      ok: true,
      branch: parsed.branch,
      entries,
      truncated,
      stagedPrint: print.print,
      remote: remote ? { name: remote.remote, url: remote.url } : null,
    };
  }

  /** Diff de um arquivo do status (`staged` = o que vai no commit). Arquivo novo: tudo como adicionado. */
  async diff(repo: Repo, path: string, staged: boolean): Promise<{ ok: true; diff: string; truncated: boolean; binary: boolean } | GitError> {
    const found = await this.findEntry(repo, path);
    if (!found.ok) return found;
    const e = found.entry;
    if (e.protected) return { ok: false, status: 403, error: "forbidden_path" };
    let args: string[];
    if (e.kind === "untracked") {
      if (staged) return { ok: false, status: 400, error: "not_staged" };
      args = ["diff", "--no-index", "--no-color", "--no-ext-diff", "--no-textconv", "--", "/dev/null", e.path];
    } else {
      const paths = (e.origPath ? [e.origPath, e.path] : [e.path]).map((p) => `:(literal)${p}`);
      args = [
        "diff",
        ...(staged ? ["--cached"] : []),
        "--no-color",
        "--no-ext-diff",
        "--no-textconv",
        "--ignore-submodules=dirty",
        "-M",
        "--",
        ...paths,
      ];
    }
    const r = await this.run(repo.top, args, { maxBytes: MAX_DIFF_BYTES });
    // `--no-index` sai com 1 quando há diferença.
    if (r.code !== 0 && !(e.kind === "untracked" && r.code === 1) && !r.truncated) return gitFailure(r);
    const text = r.stdout.toString("utf8");
    const binary = /^Binary files .* differ$/m.test(text) || /^GIT binary patch$/m.test(text);
    return { ok: true, diff: text, truncated: r.truncated, binary };
  }

  /** Prepara (`git add`) arquivos que aparecem no status. */
  stage(repo: Repo, paths: unknown): Promise<{ ok: true } | GitError> {
    return this.locked(repo, async () => {
      const checked = await this.checkPaths(repo, paths, (e) => e.worktree !== "." || e.kind === "untracked" || e.kind === "unmerged", false);
      if (!checked.ok) return checked;
      const r = await this.run(repo.top, ["add", "--", ...checked.paths]);
      return r.code === 0 ? { ok: true as const } : gitFailure(r);
    });
  }

  /** Tira da preparação (`git restore --staged`): o arquivo na pasta não muda. */
  unstage(repo: Repo, paths: unknown): Promise<{ ok: true } | GitError> {
    return this.locked(repo, async () => {
      const checked = await this.checkPaths(repo, paths, (e) => e.index !== "." && e.kind !== "untracked", true);
      if (!checked.ok) return checked;
      const head = await this.run(repo.top, ["rev-parse", "--verify", "-q", "HEAD"]);
      // Sem nenhum commit ainda não há HEAD para restaurar: tira só do índice.
      const args = head.code === 0 ? ["restore", "--staged", "--", ...checked.paths] : ["rm", "--cached", "-q", "--", ...checked.paths];
      const r = await this.run(repo.top, args);
      return r.code === 0 ? { ok: true as const } : gitFailure(r);
    });
  }

  /**
   * Commit do que está preparado, só se ainda for o que o iPad revisou (`expectedPrint`).
   *
   * Sem janela de milissegundos ("imprimir uma cópia"): o índice é copiado para um arquivo só do
   * TermPad e tudo acontece na cópia — conferência da impressão, checagens do TermPad (as mesmas dos
   * hooks), `write-tree` e `commit-tree`. O branch só anda com `update-ref HEAD <novo> <antigo>`, que o
   * git recusa se HEAD mudou nesse meio-tempo (outro commit do agente nunca é desfeito). O que o agente
   * preparar durante o commit continua preparado no índice de verdade, fora deste commit.
   * Hooks do repositório nunca rodam (o commit não passa pelo `git commit`).
   */
  commit(repo: Repo, message: unknown, expectedPrint: unknown): Promise<{ ok: true; oid: string; summary: string } | GitError> {
    return this.locked(repo, async () => {
      if (typeof message !== "string" || typeof expectedPrint !== "string" || !expectedPrint) {
        return { ok: false as const, status: 400 as const, error: "invalid_request" };
      }
      if (message.length > MAX_COMMIT_MESSAGE_CHARS) return { ok: false as const, status: 413 as const, error: "message_too_long" };
      if (message.includes("\0")) return { ok: false as const, status: 400 as const, error: "invalid_request" };
      const tmp = mkdtempSync(join(tmpdir(), "termpad-commit-"));
      try {
        return await this.commitFromCopy(repo, message, expectedPrint, tmp);
      } finally {
        rmSync(tmp, { recursive: true, force: true });
      }
    });
  }

  private async commitFromCopy(repo: Repo, message: string, expectedPrint: string, tmp: string): Promise<{ ok: true; oid: string; summary: string } | GitError> {
    // 1. Fotocópia do índice (o git grava o índice inteiro de uma vez: a cópia nunca sai pela metade).
    const indexPath = await this.run(repo.top, ["rev-parse", "--path-format=absolute", "--git-path", "index"]);
    if (indexPath.code !== 0) return gitFailure(indexPath);
    const copy = join(tmp, "index");
    try {
      copyFileSync(indexPath.stdout.toString("utf8").replace(/\n$/, ""), copy);
    } catch {
      return { ok: false, status: 400, error: "nothing_staged" }; // repositório sem índice = nada preparado
    }
    const onCopy = { GIT_INDEX_FILE: copy };

    // 2. A cópia é o que foi revisado?
    const head = await this.run(repo.top, ["rev-parse", "--verify", "-q", "HEAD"]);
    const oldOid = head.code === 0 ? head.stdout.toString("utf8").trim() : null;
    const print = await this.stagedPrint(repo, oldOid, onCopy);
    if (!print.ok) return print;
    if (print.empty) return { ok: false, status: 400, error: "nothing_staged" };
    if (print.print !== expectedPrint) return { ok: false, status: 409, error: "staged_changed" };

    // 3. Checagens do TermPad na cópia (as mesmas regras dos hooks do TermPad).
    const clean = cleanCommitMessage(message);
    const msgFile = join(tmp, "MENSAGEM");
    writeFileSync(msgFile, clean, { mode: 0o600 });
    for (const args of [["pre-commit"], ["commit-msg", msgFile]]) {
      const c = await this.runCheck(repo.top, args, onCopy);
      if (c.timedOut) return { ok: false, status: 504, error: "timeout" };
      if (c.code !== 0) {
        const detail = cleanOutput(c.stderr || "TermPad: não deu para conferir o commit.");
        return { ok: false, status: 422, error: "commit_blocked", detail };
      }
    }

    // 4. Árvore e commit a partir da cópia.
    const tree = await this.run(repo.top, ["write-tree"], { env: onCopy });
    if (tree.code !== 0) return { ok: false, status: 422, error: "git_failed", detail: cleanOutput(tree.stderr) };
    const treeOid = tree.stdout.toString("utf8").trim();
    const created = await this.run(repo.top, ["commit-tree", treeOid, ...(oldOid ? ["-p", oldOid] : []), "-F", msgFile], {
      timeoutMs: COMMIT_TIMEOUT_MS,
    });
    if (created.timedOut) return { ok: false, status: 504, error: "timeout" };
    if (created.code !== 0) return { ok: false, status: 422, error: "git_failed", detail: cleanOutput(created.stderr) };
    const newOid = created.stdout.toString("utf8").trim();

    // 5. Branch anda só se HEAD ainda for o que foi visto (zeros = "ainda não existe", repositório sem commits).
    const expectedOld = oldOid ?? "0".repeat(newOid.length);
    const summary = clean.split("\n", 1)[0] ?? "";
    const moved = await this.run(repo.top, ["update-ref", "-m", `commit (termpad): ${summary}`, "HEAD", newOid, expectedOld]);
    if (moved.code !== 0) return { ok: false, status: 409, error: "head_changed" };
    return { ok: true, oid: newOid, summary };
  }

  /**
   * Envia exatamente o commit `expectedOid` do branch `expectedBranch` (o que estava na tela) para o
   * remoto do branch. Sem `--force`: se o remoto andou, o git recusa e o erro aparece no iPad.
   */
  push(repo: Repo, expectedBranch: unknown, expectedOid: unknown, expectedRemoteUrl?: unknown): Promise<{ ok: true; remote: string; ref: string; output: string } | GitError> {
    return this.locked(repo, async () => {
      if (typeof expectedBranch !== "string" || typeof expectedOid !== "string" || !/^[0-9a-f]{40,64}$/.test(expectedOid)) {
        return { ok: false as const, status: 400 as const, error: "invalid_request" };
      }
      const cur = await this.run(repo.top, ["symbolic-ref", "-q", "--short", "HEAD"]);
      const branch = cur.code === 0 ? cur.stdout.toString("utf8").trim() : "";
      if (!branch) return { ok: false as const, status: 409 as const, error: "detached_head" };
      const head = await this.run(repo.top, ["rev-parse", "--verify", "-q", "HEAD"]);
      const oid = head.stdout.toString("utf8").trim();
      if (branch !== expectedBranch || oid !== expectedOid) return { ok: false as const, status: 409 as const, error: "head_changed" };
      const target = await this.pushTarget(repo, branch);
      if (!target) return { ok: false as const, status: 409 as const, error: "no_remote" };
      // Trava no destino que estava na tela: se o remoto foi trocado depois da revisão (por outro
      // processo ou agente mexendo no .git/config), o commit NÃO sai para um lugar diferente.
      if (typeof expectedRemoteUrl === "string" && expectedRemoteUrl && expectedRemoteUrl !== target.url) {
        return { ok: false as const, status: 409 as const, error: "remote_changed" };
      }
      const r = await this.run(repo.top, ["push", "--porcelain", "--", target.remote, `${oid}:${target.ref}`], {
        timeoutMs: PUSH_TIMEOUT_MS,
      });
      if (r.timedOut) return { ok: false as const, status: 504 as const, error: "timeout" };
      const output = cleanOutput(`${r.stdout.toString("utf8")}\n${r.stderr}`);
      if (r.code !== 0) {
        const rejected = /\[rejected\]|non-fast-forward|fetch first/.test(output);
        return { ok: false as const, status: 422 as const, error: rejected ? "push_rejected" : "push_failed", detail: output };
      }
      if (!target.hasUpstream) {
        // Primeiro envio do branch: passa a acompanhar o remoto (como `push -u`). Falhar aqui não desfaz o envio.
        await this.run(repo.top, ["branch", `--set-upstream-to=${target.remote}/${target.ref.replace(/^refs\/heads\//, "")}`, "--", branch]);
      }
      return { ok: true as const, remote: target.remote, ref: target.ref, output };
    });
  }

  // ---------- auxiliares ----------

  /** Caminho relativo à raiz permitida cai em item protegido? */
  private isProtected(repo: Repo, path: string): boolean {
    const rel = relative(repo.realRoot, join(repo.top, path));
    return isBlockedRelative(rel) || rel.startsWith("..") || isBlockedRelative(path);
  }

  private async findEntry(repo: Repo, path: unknown): Promise<{ ok: true; entry: StatusEntry } | GitError> {
    if (typeof path !== "string" || !path || path.includes("\0")) return { ok: false, status: 400, error: "invalid_path" };
    const st = await this.status(repo);
    if (!st.ok) return st;
    const e = st.entries.find((x) => x.path === path);
    return e ? { ok: true, entry: e } : { ok: false, status: 404, error: "not_in_status" };
  }

  /** Confere uma lista de caminhos contra o status atual (e contra a regra da operação). */
  private async checkPaths(
    repo: Repo,
    paths: unknown,
    allowed: (e: StatusEntry) => boolean,
    withOrigPath: boolean,
  ): Promise<{ ok: true; paths: string[] } | GitError> {
    if (!Array.isArray(paths) || paths.length === 0 || paths.length > MAX_PATHS_PER_REQUEST) return { ok: false, status: 400, error: "invalid_request" };
    if (!paths.every((p) => typeof p === "string" && p.length > 0 && !p.includes("\0"))) return { ok: false, status: 400, error: "invalid_path" };
    const st = await this.status(repo);
    if (!st.ok) return st;
    const out: string[] = [];
    for (const p of paths as string[]) {
      const e = st.entries.find((x) => x.path === p);
      if (!e) return { ok: false, status: 404, error: "not_in_status" };
      if (e.protected) return { ok: false, status: 403, error: "forbidden_path" };
      if (!allowed(e)) return { ok: false, status: 409, error: "nothing_to_do" };
      out.push(e.path);
      if (withOrigPath && e.origPath) out.push(e.origPath); // tirar renomeado devolve também o nome antigo
    }
    // Caminho com cara de opção nunca chega como opção: tudo vem depois de "--"; `:(literal)` evita
    // que `*`, `?` ou `:(...)` no nome virem padrão do git.
    return { ok: true, paths: [...new Set(out)].map((p) => `:(literal)${p}`) };
  }

  /**
   * Impressão do que está preparado: HEAD + `diff --cached --raw` (modos e blobs de cada arquivo).
   * Qualquer mudança no que vai entrar no commit muda a impressão.
   */
  private async stagedPrint(
    repo: Repo,
    headOid: string | null,
    env: Record<string, string> = {},
  ): Promise<{ ok: true; print: string; empty: boolean } | GitError> {
    const args = headOid
      ? ["diff", "--cached", "--raw", "-z", "--no-abbrev", "--no-renames", "--ignore-submodules=none", headOid, "--"]
      : ["ls-files", "--stage", "-z"];
    const r = await this.run(repo.top, args, { env: { GIT_OPTIONAL_LOCKS: "0", ...env } });
    if (r.code !== 0 || r.truncated) return r.truncated ? { ok: false, status: 413, error: "too_many_changes" } : gitFailure(r);
    const print = createHash("sha256").update(headOid ?? "(sem commits)").update("\0").update(r.stdout).digest("hex").slice(0, 32);
    return { ok: true, print, empty: r.stdout.length === 0 };
  }

  /** Remoto e ref de destino do branch: o upstream configurado, senão `origin` (ou o único remoto). */
  private async pushTarget(repo: Repo, branch: string): Promise<{ remote: string; ref: string; url: string; hasUpstream: boolean } | null> {
    const cfg = async (key: string) => {
      const r = await this.run(repo.top, ["config", "--get", key]);
      return r.code === 0 ? r.stdout.toString("utf8").trim() : "";
    };
    let remote = await cfg(`branch.${branch}.remote`);
    let ref = await cfg(`branch.${branch}.merge`);
    const hasUpstream = Boolean(remote && ref && remote !== ".");
    if (!hasUpstream) {
      const list = await this.run(repo.top, ["remote"]);
      const remotes = list.stdout.toString("utf8").split("\n").filter(Boolean);
      remote = remotes.includes("origin") ? "origin" : remotes.length === 1 ? (remotes[0] ?? "") : "";
      ref = `refs/heads/${branch}`;
    }
    if (!remote || remote.startsWith("-") || !ref.startsWith("refs/heads/")) return null;
    const url = await this.run(repo.top, ["remote", "get-url", "--push", "--", remote]);
    if (url.code !== 0) return null;
    return { remote, ref, url: hideCredentials(url.stdout.toString("utf8").trim()), hasUpstream };
  }

  private locked<T>(repo: Repo, fn: () => Promise<T>): Promise<T> {
    const prev = this.locks.get(repo.top) ?? Promise.resolve();
    const next = prev.then(fn, fn);
    const tail = next.catch(() => undefined);
    this.locks.set(repo.top, tail);
    void tail.then(() => {
      if (this.locks.get(repo.top) === tail) this.locks.delete(repo.top);
    });
    return next;
  }
}

/** Tira usuário/senha/token de uma URL de remoto antes de mostrar (https://user:token@host/...). */
export function hideCredentials(url: string): string {
  return url.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/@]*@/i, "$1");
}

/** Texto de erro do git para mostrar: sem caracteres de controle, sem credencial em URL, curto. */
export function cleanOutput(text: string): string {
  const clean = text
    .replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "")
    .replace(/[\x00-\x08\x0b-\x1f\x7f]/g, "")
    .replace(/([a-z][a-z0-9+.-]*:\/\/)[^/@\s]*@/gi, "$1")
    .trim();
  return clean.length > MAX_MESSAGE_OUTPUT ? `${clean.slice(0, MAX_MESSAGE_OUTPUT)}…` : clean;
}

function gitFailure(r: GitRunResult): GitError {
  if (r.code === 127) return { ok: false, status: 503, error: "git_unavailable" };
  if (r.timedOut) return { ok: false, status: 504, error: "timeout" };
  return { ok: false, status: 500, error: "git_failed", detail: cleanOutput(r.stderr) };
}
