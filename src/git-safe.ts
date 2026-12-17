/**
 * Como rodar o git sem deixar o repositório executar programas sozinho (item 5 do roteiro).
 *
 * O git lê `.git/config` do próprio repositório, e esse arquivo não aparece em diff nenhum: um agente
 * pode ter colocado ali um `core.fsmonitor` ou um `filter.*.clean` que roda a cada `status`/`add`.
 * Por isso todo comando do TermPad:
 * - passa `-c` que vence a configuração do repositório (fsmonitor desligado, hooks só os do TermPad,
 *   sem pager, sem protocolo `ext::`);
 * - roda com ambiente limpo (sem GIT_DIR/GIT_WORK_TREE herdados, sem prompt de senha, sem editor);
 * - e, antes de qualquer coisa, recusa o repositório se a configuração LOCAL dele tiver chave que
 *   executa programa e que não dá para neutralizar com `-c` (ver `UNSAFE_LOCAL_KEYS`).
 * A configuração global/do sistema é do usuário (ex.: git-lfs, `gh auth git-credential`) e vale.
 */
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** Pasta dos hooks do próprio TermPad (versionada com o programa; nunca a do repositório). */
export const TERMPAD_HOOKS_DIR = join(dirname(fileURLToPath(import.meta.url)), "git-hooks");

/** Script de checagem chamado pelos hooks e pelo `npm run git:check`. */
export const GIT_CHECK_SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "git-check.ts");

/** Opções `-c` que valem em todo comando (passam também para os git que um hook chamar). */
export function safeGitArgs(hooksDir: string = TERMPAD_HOOKS_DIR): string[] {
  return [
    "-c", "core.fsmonitor=false",
    "-c", `core.hooksPath=${hooksDir}`,
    "-c", "core.pager=cat",
    "-c", "core.quotePath=false",
    "-c", "diff.external=",
    "-c", "protocol.ext.allow=never",
    "-c", "color.ui=false",
    "-c", "gc.auto=0",
    "-c", "maintenance.auto=false",
    "--no-pager",
  ];
}

/** Variáveis do git que, herdadas, poderiam apontar para outro repositório ou mudar o comportamento. */
const DROP_ENV = /^GIT_(DIR|WORK_TREE|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|NAMESPACE|CEILING_DIRECTORIES|DISCOVERY_ACROSS_FILESYSTEM|COMMON_DIR|CONFIG|CONFIG_PARAMETERS|CONFIG_COUNT|CONFIG_KEY_\d+|CONFIG_VALUE_\d+|EXTERNAL_DIFF|DIFF_OPTS|PAGER|EDITOR|SEQUENCE_EDITOR|SSH|SSH_COMMAND|ASKPASS|EXEC_PATH|TRACE\w*)$/;

/** Ambiente limpo para o git: sem herança perigosa, sem prompt (falha em vez de travar esperando senha). */
export function safeGitEnv(base: NodeJS.ProcessEnv = process.env, extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(base)) {
    if (v !== undefined && !DROP_ENV.test(k) && k !== "SSH_ASKPASS") env[k] = v;
  }
  env.GIT_TERMINAL_PROMPT = "0";
  env.GIT_PAGER = "cat";
  env.PAGER = "cat";
  env.GIT_EDITOR = "true";
  env.GCM_INTERACTIVE = "never";
  env.LC_ALL = "C";
  return { ...env, ...extra };
}

/**
 * Chaves que, vindas da configuração local do repositório (ou de arquivo incluído por ela), executam
 * programa em status/diff/add/commit/push e não são neutralizadas pelos `-c` acima.
 */
const UNSAFE_LOCAL_KEYS: readonly RegExp[] = [
  /^filter\..+\.(clean|smudge|process)$/,
  /^diff\..+\.(textconv|command)$/,
  /^merge\..+\.driver$/,
  /^core\.(sshcommand|askpass|gitproxy|alternaterefscommand)$/,
  /^credential(\..+)?\.helper$/,
  /^gpg(\..+)?\.program$/,
  /^remote\..+\.(receivepack|uploadpack|vcs)$/,
  /^sequence\.editor$/,
  /^uploadpack\.packobjectshook$/,
  /^trailer\..+\.(command|cmd)$/,
  // Hooks por configuração (git 2.54+): rodariam além da pasta de hooks do TermPad.
  /^hook\..+\.(command|event)$/,
];

/** Escopos que pertencem ao repositório (o agente consegue escrever). */
const REPO_SCOPES = new Set(["local", "worktree"]);

/**
 * Lê a saída de `git config --list --show-scope -z` e devolve as chaves perigosas vindas do repositório.
 * Formato de cada registro: `<escopo>\0<chave>\n<valor>\0` (chave sem valor: `<escopo>\0<chave>\0`).
 */
export function unsafeRepoConfigKeys(output: string): string[] {
  const parts = output.split("\0");
  const found = new Set<string>();
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const scope = parts[i] ?? "";
    const entry = parts[i + 1] ?? "";
    const key = (entry.split("\n", 1)[0] ?? "").toLowerCase();
    if (!REPO_SCOPES.has(scope) || !key) continue;
    if (UNSAFE_LOCAL_KEYS.some((re) => re.test(key))) found.add(key);
  }
  return [...found].sort();
}
