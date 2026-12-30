/**
 * Checagens do commit (item 5 do roteiro): as regras dos hooks do próprio TermPad.
 *
 * Rodam no commit feito pelo iPad (o servidor aponta `core.hooksPath` para `src/git-hooks/` só naquele
 * comando) e podem ser rodadas por qualquer um, inclusive pelo agente, antes de entregar o trabalho:
 *
 *   npm --prefix ~/termpad run git:check          (na pasta do repositório; olha o que está preparado)
 *   node ~/termpad/src/git-check.ts pre-commit    (o que o hook chama)
 *   node ~/termpad/src/git-check.ts commit-msg ARQUIVO
 *
 * Regras: segredo nas linhas adicionadas, marcador de conflito esquecido, arquivo protegido (.env,
 * chave SSH...), arquivo grande demais e mensagem vazia/curta demais. Nunca imprime o segredo em si.
 * Código de saída 1 = commit barrado (o git não cria o commit).
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { isBlockedRelative } from "./safe-path.ts";
import { safeGitArgs, safeGitEnv } from "./git-safe.ts";

/** Arquivo maior que isto não entra pelo commit do TermPad. */
export const MAX_COMMIT_FILE_BYTES = 5 * 1024 * 1024;
/** Mensagem com menos caracteres (fora espaços e comentários) é recusada. */
export const MIN_MESSAGE_CHARS = 4;

export type Rule = "segredo" | "conflito" | "arquivo-protegido" | "arquivo-grande" | "mensagem";

export interface Problem {
  rule: Rule;
  path?: string;
  line?: number;
  detail: string;
}

/** Padrões de credencial com formato próprio (poucos falsos positivos). */
const SECRET_PATTERNS: ReadonlyArray<readonly [RegExp, string]> = [
  [/-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY(?: BLOCK)?-----/, "chave privada"],
  [/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/, "chave da AWS"],
  [/\bgh[pousr]_[A-Za-z0-9]{36,}\b/, "token do GitHub"],
  [/\bgithub_pat_[A-Za-z0-9_]{60,}\b/, "token do GitHub"],
  [/\bsk-ant-[A-Za-z0-9_-]{20,}/, "chave da Anthropic"],
  [/\bsk-(?:proj-)?[A-Za-z0-9_-]{40,}/, "chave da OpenAI"],
  [/\bxox[abprs]-[A-Za-z0-9-]{10,}/, "token do Slack"],
  [/\bAIza[0-9A-Za-z_-]{35}\b/, "chave do Google"],
  [/\b[rs]k_live_[0-9A-Za-z]{24,}\b/, "chave do Stripe"],
  [/\bnpm_[A-Za-z0-9]{36}\b/, "token do npm"],
];

/** Nome de arquivo de chave privada comum (o conteúdo pode não ter o cabeçalho reconhecido). */
const KEY_FILE = /^id_(rsa|dsa|ecdsa|ed25519)(_sk)?$/i;

/** Tipo de segredo achado na linha, ou null. */
export function findSecret(line: string): string | null {
  for (const [re, label] of SECRET_PATTERNS) if (re.test(line)) return label;
  return null;
}

/** Linha que sobrou de um merge mal resolvido (`<<<<<<< HEAD`, `>>>>>>> branch`). */
export function isConflictMarker(line: string): boolean {
  return /^(<{7}|>{7})(?: |$)/.test(line);
}

/** Arquivo que não deve ir para o repositório só pelo nome (mesma lista protegida do editor). */
export function isProtectedFile(path: string, platform: NodeJS.Platform = process.platform): boolean {
  // No Windows a barra é `\\` e o sistema ignora ponto e espaço no fim do nome.
  // E `nome::$DATA` ou `nome:fluxo` abre o mesmo arquivo: dois-pontos fora da letra da unidade nunca é nome comum.
  if (platform === "win32" && path.replace(/^(?:[\\/]{2}[?.][\\/])?[a-z]:/i, "").includes(":")) return true;
  const leaf = (platform === "win32" ? path.split(/[\\/]/).pop()?.replace(/[. ]+$/, "") : path.split("/").pop()) ?? "";
  return isBlockedRelative(path, platform) || KEY_FILE.test(leaf);
}

/**
 * Confere as linhas adicionadas de um diff unificado (`git diff -U0`) de UM arquivo.
 * Linhas removidas e de contexto não contam (segredo antigo já está no histórico; barrar todo commit
 * por causa dele não ajuda).
 */
export function checkDiffText(path: string, diff: string): Problem[] {
  const problems: Problem[] = [];
  let newLine = 0;
  let inHunk = false;
  for (const raw of diff.split("\n")) {
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(raw);
    if (hunk) {
      newLine = Number(hunk[1]);
      inHunk = true;
      continue;
    }
    if (!inHunk) continue;
    if (raw.startsWith("+")) {
      const text = raw.slice(1).replace(/\r$/, "");
      const secret = findSecret(text);
      if (secret) problems.push({ rule: "segredo", path, line: newLine, detail: secret });
      if (isConflictMarker(text)) problems.push({ rule: "conflito", path, line: newLine, detail: "marcador de conflito" });
      newLine++;
    } else if (raw.startsWith(" ")) {
      newLine++;
    } else if (raw.startsWith("diff --git")) {
      inHunk = false;
    }
  }
  return problems;
}

/** Mensagem do commit: tira comentários (#) e espaços, como o git faz com `--cleanup=strip`. */
export function checkMessage(message: string): Problem[] {
  const clean = message
    .split("\n")
    .filter((l) => !l.startsWith("#"))
    .join("\n")
    .trim();
  if (clean.length === 0) return [{ rule: "mensagem", detail: "mensagem vazia" }];
  if ([...clean.replace(/\s+/g, "")].length < MIN_MESSAGE_CHARS) {
    return [{ rule: "mensagem", detail: `mensagem curta demais (mínimo ${MIN_MESSAGE_CHARS} caracteres)` }];
  }
  return [];
}

type Git = (args: string[]) => Buffer;

function realGit(cwd: string): Git {
  return (args) =>
    execFileSync("git", [...safeGitArgs(), ...args], {
      cwd,
      env: hookEnv(),
      maxBuffer: 256 * 1024 * 1024,
      stdio: ["ignore", "pipe", "pipe"],
    });
}

/**
 * Dentro de um hook, o git passa GIT_INDEX_FILE/GIT_DIR (o índice certo do commit) e as opções `-c` do
 * TermPad: precisam ser mantidos. Fora de hook, ambiente limpo.
 */
function hookEnv(): NodeJS.ProcessEnv {
  if (process.env.GIT_INDEX_FILE || process.env.GIT_DIR) return { ...process.env, GIT_TERMINAL_PROMPT: "0", LC_ALL: "C" };
  return safeGitEnv();
}

/** Confere o que está preparado (staged) no repositório de `cwd`. */
export function checkStaged(cwd: string, git: Git = realGit(cwd)): Problem[] {
  const problems: Problem[] = [];
  // `--raw -z`: ":modo-antigo modo-novo sha-antigo sha-novo status\0caminho\0" (sem renomear: 1 caminho).
  const raw = git(["diff", "--cached", "--raw", "-z", "--no-abbrev", "--no-renames", "--diff-filter=ACMRT", "--"])
    .toString("utf8")
    .split("\0");
  for (let i = 0; i + 1 < raw.length; i += 2) {
    const meta = (raw[i] ?? "").split(" ");
    const path = raw[i + 1] ?? "";
    const mode = meta[1] ?? "";
    const blob = meta[3] ?? "";
    if (!path || mode === "160000") continue; // submódulo: não é conteúdo deste repositório
    if (isProtectedFile(path)) {
      problems.push({ rule: "arquivo-protegido", path, detail: "arquivo protegido (segredos, chaves ou configuração pessoal)" });
      continue;
    }
    const size = Number(git(["cat-file", "-s", blob]).toString("utf8").trim());
    if (size > MAX_COMMIT_FILE_BYTES) {
      problems.push({ rule: "arquivo-grande", path, detail: `${(size / 1024 / 1024).toFixed(1)} MB (máximo ${MAX_COMMIT_FILE_BYTES / 1024 / 1024} MB)` });
      continue;
    }
    const diff = git(["diff", "--cached", "-U0", "--no-color", "--no-ext-diff", "--no-textconv", "--no-renames", "--", path]).toString("utf8");
    problems.push(...checkDiffText(path, diff));
  }
  return problems;
}

/** Texto para quem lê (painel do iPad, terminal do agente). Nunca inclui o segredo. */
export function formatProblems(problems: Problem[]): string {
  if (problems.length === 0) return "TermPad: checagens do commit OK.";
  const lines = problems.map((p) => {
    const where = p.path ? `${p.path}${p.line ? `:${p.line}` : ""}: ` : "";
    return `- [${p.rule}] ${where}${p.detail}`;
  });
  return [
    `TermPad barrou o commit (${problems.length} problema${problems.length > 1 ? "s" : ""}):`,
    ...lines,
    "Corrija e prepare de novo. Regras: segredo, conflito, arquivo-protegido, arquivo-grande, mensagem.",
  ].join("\n");
}

function main(argv: string[]): number {
  const mode = argv[0] ?? "staged";
  let problems: Problem[];
  if (mode === "commit-msg") {
    const file = argv[1];
    if (!file) {
      process.stderr.write("uso: git-check.ts commit-msg ARQUIVO\n");
      return 2;
    }
    problems = checkMessage(readFileSync(file, "utf8"));
  } else if (mode === "pre-commit" || mode === "staged") {
    // `npm run git:check` roda na pasta do termpad; INIT_CWD é a pasta de onde o usuário chamou.
    const cwd = mode === "staged" ? (process.env.INIT_CWD ?? process.cwd()) : process.cwd();
    try {
      problems = checkStaged(cwd);
    } catch (err) {
      process.stderr.write(`TermPad: não deu para conferir o commit (${(err as Error).message.split("\n")[0]}).\n`);
      return 1; // falha fechada: sem conferência, sem commit
    }
  } else {
    process.stderr.write("uso: git-check.ts [staged | pre-commit | commit-msg ARQUIVO]\n");
    return 2;
  }
  const out = formatProblems(problems);
  if (problems.length > 0) process.stderr.write(`${out}\n`);
  else if (mode === "staged") process.stdout.write(`${out}\n`);
  return problems.length > 0 ? 1 : 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
