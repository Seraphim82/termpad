/**
 * Liga/desliga os blocos de comando (item 7 do roteiro) no zsh do usuário.
 *
 *   npm run blocks:setup    põe um bloco marcado no fim do ~/.zshrc (ou $ZDOTDIR/.zshrc)
 *   npm run blocks:remove   tira esse bloco
 *
 * O bloco só carrega shell/termpad-blocks.zsh dentro de uma aba do termpad (TERMPAD=1); no
 * Terminal.app, no VS Code ou por ssh não faz nada. O texto em volta nunca muda, há backup antes
 * de alterar, e na dúvida (marcador quebrado, arquivo fora de UTF-8, link quebrado) nada é gravado.
 */
import { existsSync, lstatSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  AgentsFileError,
  askTerminal,
  backup,
  type BlockMarks,
  dropBlock,
  hasBlock,
  putBlock,
  readText,
  shellQuote,
} from "./agents-setup.ts";

export const ZSH_MARKS: BlockMarks = {
  start: "# termpad:blocos:inicio (gerado por npm run blocks:setup; não edite entre os marcadores)",
  end: "# termpad:blocos:fim",
};

type Env = Record<string, string | undefined>;

/** O .zshrc que o zsh lê: $ZDOTDIR/.zshrc, ou ~/.zshrc. */
export function zshrcPath(env: Env, home: string): string {
  const dir = env.ZDOTDIR?.trim();
  return join(dir ? dir : home, ".zshrc");
}

/** Caminho do script dos blocos dentro desta instalação (nunca supõe ~/termpad). */
export function blocksScript(projectDir: string): string {
  return join(projectDir, "shell", "termpad-blocks.zsh");
}

/**
 * Bloco do .zshrc. `if` (e não `[[ ]] &&`): com `&&`, fora do termpad a última linha do .zshrc
 * terminaria com código 1, e o primeiro prompt mostraria erro.
 */
export function zshrcBlock(script: string): string {
  const q = shellQuote(script);
  return `${ZSH_MARKS.start}
# Blocos de comando no iPad (só dentro de uma aba do termpad). Para tirar: npm run blocks:remove
if [[ -n $TERMPAD && -r ${q} ]]; then
  source ${q}
fi
${ZSH_MARKS.end}
`;
}

function withFile<T>(file: string, fn: () => T): T {
  try {
    return fn();
  } catch (err) {
    if (err instanceof AgentsFileError && !err.message.includes(file)) throw new AgentsFileError(`${file}: ${err.message}`);
    throw err;
  }
}

/** Conteúdo novo do .zshrc, ou null se já está em dia. */
export function plannedZshrc(file: string, block: string): string | null {
  return withFile(file, () => {
    const text = readText(file);
    const next = putBlock(text ?? "", block, ZSH_MARKS);
    return next === text ? null : next;
  });
}

export function blocksInstalled(file: string): boolean {
  try {
    return withFile(file, () => hasBlock(readText(file) ?? "", ZSH_MARKS));
  } catch {
    return false; // arquivo com problema: não mexemos nele
  }
}

export interface ChangeResult {
  changed: boolean;
  backup: string | null;
}

/** Grava o bloco. Lê o arquivo de novo aqui: vale o que está no disco agora. */
export function installBlocks(file: string, block: string): ChangeResult {
  const next = plannedZshrc(file, block);
  if (next === null) return { changed: false, backup: null };
  const existed = existsSync(file);
  const saved = existed ? backup(file) : null;
  if (!existed) mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  writeFileSync(file, next, existed ? {} : { mode: 0o600 });
  return { changed: true, backup: saved };
}

/** Tira o bloco. O .zshrc nunca é apagado, mesmo se ficar vazio: é arquivo do usuário. */
export function removeBlocks(file: string): ChangeResult {
  return withFile(file, () => {
    const text = readText(file);
    if (text === null || !hasBlock(text, ZSH_MARKS)) return { changed: false, backup: null };
    const saved = backup(file);
    writeFileSync(file, dropBlock(text, ZSH_MARKS));
    return { changed: true, backup: saved };
  });
}

// ---------------------------------------------------------------- CLI

export interface CliOptions {
  env: Env;
  home: string;
  projectDir: string;
  yes: boolean;
  confirm: (question: string) => Promise<boolean>;
  log: (line: string) => void;
}

export async function setupBlocks(o: CliOptions): Promise<number> {
  const file = zshrcPath(o.env, o.home);
  const script = blocksScript(o.projectDir);
  if (!existsSync(script)) {
    o.log(`❌ Não achei ${script}. Nada foi alterado.`);
    return 1;
  }
  const block = zshrcBlock(script);
  let next: string | null;
  try {
    next = plannedZshrc(file, block);
  } catch (err) {
    o.log(`❌ ${(err as Error).message}. Nada foi alterado.`);
    return 1;
  }
  if (next === null) {
    o.log(`✅ Os blocos de comando já estão ligados (${file}).`);
    return 0;
  }
  o.log(`\nVou ${lstatSync(file, { throwIfNoEntry: false }) ? "acrescentar no fim de" : "criar"} ${file}:\n`);
  o.log(block);
  o.log("Só vale dentro das abas do termpad; o resto do arquivo não muda e ele ganha um backup ao lado antes.");
  if (!o.yes && !(await o.confirm("Continuar?"))) {
    o.log("Nada foi alterado.");
    return 0;
  }
  try {
    const r = installBlocks(file, block);
    o.log(`✅ Blocos de comando ligados.${r.backup ? ` Backup: ${r.backup}` : ""}`);
  } catch (err) {
    o.log(`❌ Não consegui gravar (${(err as Error).message}).`);
    return 1;
  }
  o.log("Vale para abas novas do termpad (as abertas continuam como estavam).");
  return 0;
}

export async function removeBlocksCli(o: Omit<CliOptions, "projectDir">): Promise<number> {
  const file = zshrcPath(o.env, o.home);
  let found: boolean;
  try {
    found = withFile(file, () => hasBlock(readText(file) ?? "", ZSH_MARKS));
  } catch (err) {
    o.log(`❌ ${(err as Error).message}. Nada foi alterado.`);
    return 1;
  }
  if (!found) {
    o.log("Os blocos de comando não estavam ligados.");
    return 0;
  }
  o.log(`Vou tirar o bloco do termpad de ${file} (o resto do arquivo não muda).`);
  if (!o.yes && !(await o.confirm("Continuar?"))) {
    o.log("Nada foi alterado.");
    return 0;
  }
  try {
    const r = removeBlocks(file);
    o.log(`✅ Blocos de comando desligados.${r.backup ? ` Backup: ${r.backup}` : ""}`);
  } catch (err) {
    o.log(`❌ Não consegui remover (${(err as Error).message}).`);
    return 1;
  }
  o.log("Vale para abas novas do termpad.");
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [cmd, ...rest] = process.argv.slice(2);
  const opts: CliOptions = {
    env: process.env,
    home: homedir(),
    projectDir: join(dirname(fileURLToPath(import.meta.url)), ".."),
    yes: rest.includes("--yes") || rest.includes("-y"),
    confirm: askTerminal,
    log: (line) => console.log(line),
  };
  if (cmd === "setup") process.exitCode = await setupBlocks(opts);
  else if (cmd === "remove") process.exitCode = await removeBlocksCli(opts);
  else {
    console.error("Uso: node src/blocks-setup.ts <setup|remove> [--yes]");
    process.exitCode = 1;
  }
}
