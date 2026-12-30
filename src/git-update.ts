/** Troca no lugar de uma cópia Git: preserva o `.git`, os arquivos pessoais e as dependências anteriores até o serviço responder. */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { UpdateError } from "./package-update.ts";

export const INTERRUPTED =
  "Uma atualização foi interrompida no meio. No computador, abra a pasta do termpad: o arquivo .git/termpad-update.json diz o commit de antes (before). " +
  "Rode git reset --keep com ele, troque node_modules por .git/termpad-node-modules (se existir), apague o arquivo e tente de novo.";

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", args, { cwd, encoding: "utf8", env: { ...process.env, GIT_TERMINAL_PROMPT: "0" }, stdio: ["ignore", "pipe", "pipe"], timeout: 120_000 }).trim();

/** `false` = não deu e a versão anterior voltou. `step` só existe para os testes simularem falha em cada passo. */
export async function applyGitUpdate(project: string, work: string, restart: () => Promise<boolean>, step: (phase: string) => void = () => {}): Promise<boolean> {
  const next = join(work, "termpad");
  const journal = join(project, ".git", "termpad-update.json");
  const modules = join(project, "node_modules");
  const old = join(project, ".git", "termpad-node-modules");
  const safelyRestart = async () => { try { return await restart(); } catch { return false; } };
  let changed = false, moved = false, installed = false;
  try {
    if (existsSync(journal)) throw new UpdateError(INTERRUPTED);
    const before = readFileSync(join(work, "before"), "utf8");
    try {
      if (git(project, "rev-parse", "HEAD") !== before || git(project, "status", "--porcelain", "--untracked-files=no")) throw new Error("alterações locais");
      git(project, "fetch", "--no-tags", next, "HEAD");
      step("fetch");
      rmSync(old, { recursive: true, force: true }); // sobra de uma limpeza que falhou: sem diário, ninguém precisa dela
      writeFileSync(journal, JSON.stringify({ before, modules: "termpad-node-modules" }), { mode: 0o600 });
      // Sem isto o Git escreve por cima de um arquivo ignorado da pessoa, e a volta não teria como recuperá-lo.
      git(project, "merge", "--ff-only", "--no-overwrite-ignore", "FETCH_HEAD");
      changed = true;
      step("merge");
      if (existsSync(modules)) { renameSync(modules, old); moved = true; step("old-modules"); }
      if (existsSync(join(next, "node_modules"))) { renameSync(join(next, "node_modules"), modules); installed = true; step("new-modules"); }
      if (!(await safelyRestart())) throw new Error("serviço");
    } catch {
      try {
        if (changed) git(project, "reset", "--keep", before);
        if (installed) rmSync(modules, { recursive: true, force: true });
        if (moved) renameSync(old, modules);
        rmSync(journal, { force: true });
      } catch {
        throw new UpdateError(INTERRUPTED);
      }
      if (changed) await safelyRestart();
      return false;
    }
    // Daqui em diante a versão nova já responde: falha na limpeza não pode desfazê-la.
    rmSync(journal, { force: true });
    try { step("cleanup"); rmSync(old, { recursive: true, force: true }); } catch { /* a próxima atualização limpa */ }
    return true;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
