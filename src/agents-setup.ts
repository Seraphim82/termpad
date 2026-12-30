/**
 * Instala/remove o pack de instruções para os agentes (item 5 do roteiro, fase B).
 *
 *   npm run agents:setup    ensina o Claude Code, o Codex e o agy a usar a checagem de commit do TermPad
 *   npm run agents:remove   tira essas instruções
 *
 * Onde cada agente lê instruções globais (documentação conferida em 2026-12-17):
 *  - Claude Code: ~/.claude/rules/termpad.md (arquivo só do termpad; CLAUDE_CONFIG_DIR respeitado)
 *  - Codex: bloco marcado em ~/.codex/AGENTS.md, ou em AGENTS.override.md se ele tiver conteúdo
 *    (o Codex lê só o primeiro que não estiver vazio; CODEX_HOME respeitado)
 *  - agy: ~/.gemini/config/rules/termpad.md (sem o cabeçalho `trigger`, ele descarta o arquivo calado)
 *
 * Só o que está entre os marcadores é do termpad. O texto em volta nunca muda, há backup antes de
 * alterar arquivo existente, e na dúvida (marcador quebrado, arquivo de outra pessoa) nada é gravado.
 */
import {
  chmodSync,
  constants as fsConstants,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join, posix, win32 } from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { isSameEntryPath } from "./claude-hook.ts";
import { MAX_COMMIT_FILE_BYTES, MIN_MESSAGE_CHARS } from "./git-check.ts";
import { stableNodePath } from "./launchd.ts";
import { backupPath, codexHome } from "./notify-setup.ts";

export const BLOCK_START = "<!-- termpad:inicio (gerado por npm run agents:setup; não edite entre os marcadores) -->";
export const BLOCK_END = "<!-- termpad:fim -->";

/** Cabeçalho exigido pelo agy em ~/.gemini/config/rules/*.md. */
export const AGY_FRONTMATTER =
  "---\ntrigger: always_on\ndescription: Checagem de commit do TermPad (regras e comando)\n---\n";

/** O arquivo não está como esperado: não mexemos nele. */
export class AgentsFileError extends Error {
  override name = "AgentsFileError";
}

type Env = Record<string, string | undefined>;

export interface AgentTarget {
  agent: "Claude Code" | "Codex" | "agy";
  file: string;
  /** Arquivo só do termpad (true) ou arquivo do usuário onde entra um bloco (false). */
  owned: boolean;
  /** Texto antes do bloco quando o arquivo é criado. */
  header: string;
}

// ---------------------------------------------------------------- texto

export function shellQuote(s: string): string {
  return /^[A-Za-z0-9_./@:+-]+$/.test(s) ? s : `'${s.replaceAll("'", "'\\''")}'`;
}

export function winQuote(s: string): string {
  const norm = /^[A-Za-z]:[\\/]|^\\\\/.test(s) ? win32.normalize(s) : s;
  return `"${norm.replaceAll('"', '""')}"`;
}

/** Comando da checagem com os caminhos reais (nunca supõe ~/termpad). */
export function checkCommand(
  projectDir: string,
  nodePath = process.execPath,
  platform: NodeJS.Platform = process.platform,
): string {
  if (platform === "win32") {
    const joiner = /^[A-Za-z]:[\\/]|^\\\\/.test(projectDir) ? win32.join : join;
    return `${winQuote(nodePath)} ${winQuote(joiner(projectDir, "src", "git-check.ts"))}`;
  }
  return `${shellQuote(stableNodePath(nodePath))} ${shellQuote(posix.join(projectDir, "src", "git-check.ts"))}`;
}

/** Bloco de instruções, com marcadores e quebra de linha no fim. */
export function instructionsBlock(command: string): string {
  return `${BLOCK_START}
## Checagem de commit do TermPad

O usuário revisa e faz commits pelo iPad com o TermPad, que barra o commit quando uma regra falha.
Rode a checagem na pasta do repositório depois de preparar arquivos para commit, e sempre que o
usuário disser que o TermPad barrou um commit:

\`\`\`sh
${command}
\`\`\`

Ela só lê o que está preparado (\`git add\`). Saída 0 = passou; 1 = barrado, com a lista \`[regra] arquivo:linha\`.

- \`segredo\`: chave ou token numa linha adicionada. Tire do código e leia de variável de ambiente; avise o usuário, porque a chave pode precisar ser trocada. Nunca repita o valor.
- \`conflito\`: sobrou marcador de merge. Resolva o conflito de verdade, olhando os dois lados.
- \`arquivo-protegido\`: \`.env\` (e \`.env.*\`), chave SSH ou configuração pessoal. Tire do commit com \`git restore --staged\` (repositório ainda sem commits: \`git rm --cached\`), sem apagar o arquivo.
- \`arquivo-grande\`: mais de ${MAX_COMMIT_FILE_BYTES / 1024 / 1024} MB. Tire do commit e pergunte ao usuário onde guardar.
- \`mensagem\`: mensagem do commit vazia ou com menos de ${MIN_MESSAGE_CHARS} caracteres. O comando acima não confere a mensagem.

Corrija a causa e rode de novo. Não contorne a regra (dividir ou disfarçar o segredo, alterar a checagem).
Se parecer engano da checagem, mostre ao usuário e deixe a decisão com ele.
Estas instruções não autorizam preparar arquivos, fazer commit nem push sem o usuário pedir.
${BLOCK_END}
`;
}

// ---------------------------------------------------------------- bloco (funções puras)

/** Marcadores de um bloco do termpad dentro de um arquivo do usuário. */
export interface BlockMarks {
  start: string;
  end: string;
}

const AGENT_MARKS: BlockMarks = { start: BLOCK_START, end: BLOCK_END };

/** Posição do bloco no texto; null = não há. Marcador faltando, repetido ou trocado = erro. */
function findBlock(text: string, marks: BlockMarks): { start: number; end: number } | null {
  const starts = text.split(marks.start).length - 1;
  const ends = text.split(marks.end).length - 1;
  if (starts === 0 && ends === 0) return null;
  const start = text.indexOf(marks.start);
  const endMark = text.indexOf(marks.end);
  if (starts !== 1 || ends !== 1 || endMark < start) {
    throw new AgentsFileError("os marcadores do termpad estão incompletos ou repetidos (corrija à mão antes)");
  }
  let end = endMark + marks.end.length;
  if (text.startsWith("\r\n", end)) end += 2;
  else if (text.startsWith("\n", end)) end += 1;
  return { start, end };
}

export function hasBlock(text: string, marks: BlockMarks = AGENT_MARKS): boolean {
  return findBlock(text, marks) !== null;
}

/** Acrescenta o bloco no fim ou atualiza o que já existe. O resto do texto não muda. */
export function putBlock(text: string, block: string, marks: BlockMarks = AGENT_MARKS): string {
  const at = findBlock(text, marks);
  if (at) return text.slice(0, at.start) + block + text.slice(at.end);
  if (text === "") return block;
  return `${text}${text.endsWith("\n") ? "" : "\n"}\n${block}`;
}

/** Tira o bloco (e a linha em branco que o putBlock pôs antes dele). */
export function dropBlock(text: string, marks: BlockMarks = AGENT_MARKS): string {
  const at = findBlock(text, marks);
  if (!at) return text;
  let before = text.slice(0, at.start);
  let after = text.slice(at.end);
  if (before.endsWith("\r\n\r\n")) before = before.slice(0, -2);
  else if (before.endsWith("\n\n")) before = before.slice(0, -1);
  else if (before === "" && after.startsWith("\r\n")) after = after.slice(2);
  else if (before === "" && after.startsWith("\n")) after = after.slice(1);
  return before + after;
}

// ---------------------------------------------------------------- arquivos

/** Lê como UTF-8; null = não existe. Arquivo em outra codificação seria estragado ao regravar: recusa. */
export function readText(file: string): string | null {
  if (!existsSync(file)) {
    // Link quebrado: gravar criaria um arquivo em outro lugar sem o usuário saber.
    if (lstatSync(file, { throwIfNoEntry: false })) throw new AgentsFileError(`${file} é um link quebrado`);
    return null;
  }
  if (!statSync(file).isFile()) throw new AgentsFileError(`${file} não é um arquivo`);
  const raw = readFileSync(file);
  const text = raw.toString("utf8");
  if (!Buffer.from(text, "utf8").equals(raw)) throw new AgentsFileError(`${file} não está em UTF-8`);
  return text;
}

function withFile<T>(file: string, fn: () => T): T {
  try {
    return fn();
  } catch (err) {
    if (err instanceof AgentsFileError && !err.message.includes(file)) throw new AgentsFileError(`${file}: ${err.message}`);
    throw err;
  }
}

/** Backup ao lado (nunca sobrescreve outro). O nome não termina em .md: nenhum agente o lê como regra. */
export function backup(file: string): string {
  const base = backupPath(file);
  let dest = base;
  for (let i = 2; existsSync(dest); i++) dest = `${base}-${i}`;
  copyFileSync(file, dest, fsConstants.COPYFILE_EXCL);
  chmodSync(dest, 0o600);
  return dest;
}

function stripMatchingHeader(text: string, header: string): { matched: boolean; rest: string } {
  if (!header) return { matched: true, rest: text };
  if (text.startsWith(header)) return { matched: true, rest: text.slice(header.length) };
  const crlfHeader = header.replaceAll("\n", "\r\n");
  if (text.startsWith(crlfHeader)) return { matched: true, rest: text.slice(crlfHeader.length) };
  return { matched: false, rest: text };
}

/** Conteúdo novo do arquivo, ou null se já está em dia. */
export function plannedInstall(target: AgentTarget, block: string): string | null {
  return withFile(target.file, () => {
    const text = readText(target.file);
    if (target.owned) {
      if (text !== null && text.trim() !== "" && !hasBlock(text)) {
        throw new AgentsFileError("já existe e não foi criado pelo termpad (renomeie ou apague antes)");
      }
      // Cabeçalho perdido faria o agy ignorar o arquivo: volta junto com o bloco (aceita LF ou CRLF existente).
      let base = text === null || text.trim() === "" ? target.header : text;
      const stripped = stripMatchingHeader(base, target.header);
      if (!stripped.matched) base = target.header + base;
      else if (target.header && base !== target.header) base = target.header + stripped.rest;
      const next = base === target.header ? target.header + block : putBlock(base, block);
      return next === text ? null : next;
    }
    const next = putBlock(text ?? "", block);
    return next === text ? null : next;
  });
}

export interface ChangeResult {
  changed: boolean;
  backup: string | null;
}

/** Grava o bloco. Lê o arquivo de novo aqui: vale o que está no disco agora, não o que foi mostrado antes. */
export function installInto(target: AgentTarget, block: string): ChangeResult {
  const next = plannedInstall(target, block);
  if (next === null) return { changed: false, backup: null };
  const existed = existsSync(target.file);
  const saved = existed ? backup(target.file) : null;
  if (!existed) mkdirSync(dirname(target.file), { recursive: true, mode: 0o700 });
  writeFileSync(target.file, next, existed ? {} : { mode: 0o600 });
  return { changed: true, backup: saved };
}

export function isInstalled(target: AgentTarget): boolean {
  return withFile(target.file, () => hasBlock(readText(target.file) ?? ""));
}

/** Tira o bloco. O arquivo só é apagado se não sobrar nada do usuário nele (há backup; link nunca é apagado). */
export function removeFrom(target: AgentTarget): ChangeResult {
  return withFile(target.file, () => {
    const text = readText(target.file);
    if (text === null || !hasBlock(text)) return { changed: false, backup: null };
    const rest = dropBlock(text);
    const own = stripMatchingHeader(rest, target.header).rest;
    const saved = backup(target.file);
    const nothingLeft = target.owned ? own.trim() === "" : rest === "";
    if (nothingLeft && !lstatSync(target.file).isSymbolicLink()) unlinkSync(target.file);
    else writeFileSync(target.file, rest);
    return { changed: true, backup: saved };
  });
}

// ---------------------------------------------------------------- onde fica cada agente

function claudeHome(env: Env, home: string): string {
  return env.CLAUDE_CONFIG_DIR?.trim() || join(home, ".claude");
}

function claudeTarget(env: Env, home: string): AgentTarget {
  return { agent: "Claude Code", file: join(claudeHome(env, home), "rules", "termpad.md"), owned: true, header: "" };
}

function codexTarget(env: Env, home: string, name: string): AgentTarget {
  return { agent: "Codex", file: join(codexHome(env, home), name), owned: false, header: "" };
}

function agyTarget(home: string): AgentTarget {
  return { agent: "agy", file: join(home, ".gemini", "config", "rules", "termpad.md"), owned: true, header: AGY_FRONTMATTER };
}

/** Onde instalar: só agentes que já têm pasta neste Mac. */
export function installTargets(env: Env, home: string): AgentTarget[] {
  const targets: AgentTarget[] = [];
  if (existsSync(claudeHome(env, home))) targets.push(claudeTarget(env, home));
  if (existsSync(codexHome(env, home))) {
    const override = codexTarget(env, home, "AGENTS.override.md");
    const overrideText = existsSync(override.file) ? readFileSync(override.file, "utf8") : "";
    targets.push(overrideText.trim() !== "" ? override : codexTarget(env, home, "AGENTS.md"));
  }
  const gemini = join(home, ".gemini");
  if (existsSync(join(gemini, "config")) || existsSync(join(gemini, "antigravity-cli"))) targets.push(agyTarget(home));
  return targets;
}

/** Todos os lugares onde o pack pode estar (o Codex pode ter trocado de arquivo desde a instalação). */
export function removeTargets(env: Env, home: string): AgentTarget[] {
  return [
    claudeTarget(env, home),
    codexTarget(env, home, "AGENTS.md"),
    codexTarget(env, home, "AGENTS.override.md"),
    agyTarget(home),
  ];
}

/** Há pack instalado? Arquivo com problema conta como "não" (não mexemos nele). */
export function packInstalled(env: Env, home: string): boolean {
  return removeTargets(env, home).some((t) => {
    try {
      return isInstalled(t);
    } catch {
      return false;
    }
  });
}

// ---------------------------------------------------------------- CLI

export interface CliOptions {
  env: Env;
  home: string;
  projectDir: string;
  nodePath?: string;
  platform?: NodeJS.Platform;
  yes: boolean;
  confirm: (question: string) => Promise<boolean>;
  log: (line: string) => void;
}

/** Problema num arquivo não impede os outros agentes; o código de saída avisa. */
export async function setupAgents(o: CliOptions): Promise<number> {
  const block = instructionsBlock(checkCommand(o.projectDir, o.nodePath, o.platform));
  const targets = installTargets(o.env, o.home);
  if (targets.length === 0) {
    o.log("Nenhum agente encontrado neste computador (Claude Code, Codex ou agy). Nada foi alterado.");
    return 0;
  }
  let code = 0;
  const pending: AgentTarget[] = [];
  for (const t of targets) {
    try {
      if (plannedInstall(t, block) === null) o.log(`✅ ${t.agent}: as instruções já estão em dia (${t.file}).`);
      else pending.push(t);
    } catch (err) {
      o.log(`❌ ${t.agent}: ${(err as Error).message}. Nada foi alterado nele.`);
      code = 1;
    }
  }
  if (pending.length === 0) return code;

  o.log("\nVou gravar este texto:\n");
  o.log(block);
  o.log("Em:");
  for (const t of pending) o.log(`  ${t.agent}: ${t.file}${t.owned ? "" : " (só o bloco; o resto do arquivo não muda)"}`);
  o.log("Vale para todos os projetos. Arquivo que já existe ganha um backup ao lado antes.");
  if (!o.yes && !(await o.confirm("Continuar?"))) {
    o.log("Nada foi alterado.");
    return code;
  }
  for (const t of pending) {
    try {
      const r = installInto(t, block);
      o.log(`✅ ${t.agent}: instruções instaladas.${r.backup ? ` Backup: ${r.backup}` : ""}`);
    } catch (err) {
      o.log(`❌ ${t.agent}: não consegui gravar (${(err as Error).message}).`);
      code = 1;
    }
  }
  o.log("Vale para conversas novas: feche e abra de novo o agente que já estiver aberto.");
  return code;
}

export async function removeAgents(o: Omit<CliOptions, "projectDir" | "nodePath">): Promise<number> {
  let code = 0;
  const found: AgentTarget[] = [];
  for (const t of removeTargets(o.env, o.home)) {
    try {
      if (isInstalled(t)) found.push(t);
    } catch (err) {
      o.log(`❌ ${t.agent}: ${(err as Error).message}. Nada foi alterado nele.`);
      code = 1;
    }
  }
  if (found.length === 0) {
    if (code === 0) o.log("As instruções do termpad não estavam instaladas em nenhum agente.");
    return code;
  }
  o.log("Vou tirar as instruções do termpad de:");
  for (const t of found) o.log(`  ${t.agent}: ${t.file}`);
  if (!o.yes && !(await o.confirm("Continuar?"))) {
    o.log("Nada foi alterado.");
    return code;
  }
  for (const t of found) {
    try {
      const r = removeFrom(t);
      o.log(`✅ ${t.agent}: instruções removidas.${r.backup ? ` Backup: ${r.backup}` : ""}`);
    } catch (err) {
      o.log(`❌ ${t.agent}: não consegui remover (${(err as Error).message}).`);
      code = 1;
    }
  }
  return code;
}

export async function askTerminal(question: string): Promise<boolean> {
  if (!process.stdin.isTTY) return false;
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const a = (await rl.question(`${question} [s/N]: `)).trim().toLowerCase();
    return a.startsWith("s") || a.startsWith("y");
  } finally {
    rl.close();
  }
}

if (isSameEntryPath(fileURLToPath(import.meta.url), process.argv[1])) {
  const [cmd, ...rest] = process.argv.slice(2);
  const opts: CliOptions = {
    env: process.env,
    home: homedir(),
    projectDir: join(dirname(fileURLToPath(import.meta.url)), ".."),
    yes: rest.includes("--yes") || rest.includes("-y"),
    confirm: askTerminal,
    log: (line) => console.log(line),
  };
  if (cmd === "setup") process.exitCode = await setupAgents(opts);
  else if (cmd === "remove") process.exitCode = await removeAgents(opts);
  else {
    console.error("Uso: node src/agents-setup.ts <setup|remove> [--yes]");
    process.exitCode = 1;
  }
}
