/**
 * Faz o `codex` das abas do termpad mandar os pedidos de aprovação para a aba certa (ver
 * shell/termpad-codex.sh para o porquê).
 *
 *   npm run codex:setup    põe um bloco marcado no fim do ~/.zshrc (ou $ZDOTDIR/.zshrc), ou do
 *                          ~/.bashrc se o shell do termpad no Linux for o bash
 *   npm run codex:remove   tira esse bloco
 *
 * Fora das abas do termpad o bloco não faz nada. O texto em volta nunca muda, há backup antes de
 * alterar, e na dúvida (marcador quebrado, arquivo fora de UTF-8, link quebrado) nada é gravado.
 */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { askTerminal, backup, type BlockMarks, dropBlock, hasBlock, putBlock, readText, shellQuote } from "./agents-setup.ts";
import { bashProfileLoadsRc, bashrcPath, blocksShellFor, type CliOptions, zshrcPath } from "./blocks-setup.ts";
import { loadConfig } from "./config.ts";

export const CODEX_MARKS: BlockMarks = {
  start: "# termpad:codex:inicio (gerado por npm run codex:setup; não edite entre os marcadores)",
  end: "# termpad:codex:fim",
};

/** Caminho do script dentro desta instalação (nunca supõe ~/termpad). */
export function codexScript(projectDir: string): string {
  return join(projectDir, "shell", "termpad-codex.sh");
}

/** `if` (e não `[[ ]] &&`): fora do termpad, a última linha do .zshrc não pode terminar com código 1. */
export function codexBlock(script: string): string {
  const q = shellQuote(script);
  return `${CODEX_MARKS.start}
# Aprovar o Codex pelo iPad (só dentro de uma aba do termpad). Para tirar: npm run codex:remove
if [[ -n $TERMPAD && -r ${q} ]]; then
  source ${q}
fi
${CODEX_MARKS.end}
`;
}

/** O bloco está no arquivo? Arquivo com problema conta como não: não mexemos nele. */
export function codexBlockInstalled(file: string): boolean {
  try {
    return hasBlock(readText(file) ?? "", CODEX_MARKS);
  } catch {
    return false;
  }
}

export async function setupCodexShell(o: CliOptions, platform: NodeJS.Platform = process.platform): Promise<number> {
  if (platform === "win32") {
    // No Windows as abas já abrem com o ajuste (CODEX_TAB em windows-shell.ts), sem mexer em arquivo da pessoa.
    o.log("✅ No Windows não precisa: as abas novas do termpad já abrem o Codex assim quando os avisos dele estão ligados.");
    return 0;
  }
  const shell = o.shell ?? "zsh";
  const file = shell === "bash" ? bashrcPath(o.home) : zshrcPath(o.env, o.home);
  const script = codexScript(o.projectDir);
  if (!existsSync(script)) {
    o.log(`❌ Não achei ${script}. Nada foi alterado.`);
    return 1;
  }
  const block = codexBlock(script);
  try {
    const text = readText(file);
    if (putBlock(text ?? "", block, CODEX_MARKS) === text) {
      o.log(`✅ O Codex das abas do termpad já está ajustado (${file}).`);
      return 0;
    }
    o.log(`\nVou ${text === null ? "criar" : "acrescentar no fim de"} ${file}:\n`);
    o.log(block);
    o.log("Nas abas do termpad, `codex` passa a abrir sem o processo de fundo e com você respondendo aos pedidos.");
    o.log("Fora delas nada muda. O resto do arquivo fica igual, com um backup ao lado antes.");
    if (!o.yes && !(await o.confirm("Continuar?"))) {
      o.log("Nada foi alterado.");
      return 0;
    }
    const now = readText(file); // vale o que está no disco agora
    const saved = now === null ? null : backup(file);
    if (now === null) mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    writeFileSync(file, putBlock(now ?? "", block, CODEX_MARKS), now === null ? { mode: 0o600 } : {});
    o.log(`✅ Codex ajustado.${saved ? ` Backup: ${saved}` : ""}`);
  } catch (err) {
    o.log(`❌ ${file}: ${(err as Error).message}. Nada foi alterado.`);
    return 1;
  }
  if (shell === "bash" && !bashProfileLoadsRc(o.home)) {
    o.log("⚠️  Seu perfil do bash não carrega o ~/.bashrc, então o ajuste ainda não vale. Ponha no ~/.bash_profile (ou ~/.profile):");
    o.log('     [ -n "$BASH_VERSION" ] && [ -f ~/.bashrc ] && . ~/.bashrc');
  }
  o.log("Vale para abas novas do termpad (as abertas continuam como estavam).");
  return 0;
}

/** Tira de onde estiver (zsh e/ou bash): o shell pode ter mudado desde a instalação. */
export async function removeCodexShell(o: Omit<CliOptions, "projectDir" | "shell">): Promise<number> {
  const files = [zshrcPath(o.env, o.home), bashrcPath(o.home)];
  let found = false;
  let code = 0;
  for (const file of files) {
    try {
      if (!hasBlock(readText(file) ?? "", CODEX_MARKS)) continue;
      found = true;
      o.log(`Vou tirar o ajuste do Codex de ${file} (o resto do arquivo não muda).`);
      if (!o.yes && !(await o.confirm("Continuar?"))) {
        o.log("Nada foi alterado.");
        continue;
      }
      const text = readText(file) ?? "";
      const saved = backup(file);
      writeFileSync(file, dropBlock(text, CODEX_MARKS));
      o.log(`✅ Ajuste do Codex removido. Backup: ${saved}`);
    } catch (err) {
      o.log(`❌ ${file}: ${(err as Error).message}. Nada foi alterado.`);
      code = 1;
    }
  }
  if (!found && code === 0) o.log("O ajuste do Codex não estava ligado.");
  return code;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [cmd, ...rest] = process.argv.slice(2);
  const opts: CliOptions = {
    env: process.env,
    home: homedir(),
    projectDir: join(dirname(fileURLToPath(import.meta.url)), ".."),
    shell: blocksShellFor(loadConfig().shell),
    yes: rest.includes("--yes") || rest.includes("-y"),
    confirm: askTerminal,
    log: (line) => console.log(line),
  };
  if (cmd === "setup") process.exitCode = await setupCodexShell(opts);
  else if (cmd === "remove") process.exitCode = await removeCodexShell(opts);
  else {
    console.error("Uso: node src/codex-setup.ts <setup|remove> [--yes]");
    process.exitCode = 1;
  }
}
