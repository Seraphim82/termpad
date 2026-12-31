/**
 * Liga/desliga os avisos do Claude Code no iPad (e, se estiverem no Mac, Codex, agy e Gemini CLI).
 *
 *   npm run notify:setup    cria o canal do ntfy, instala os hooks no Claude Code e manda um teste
 *   npm run notify:test     manda um push de teste
 *   npm run notify:remove   tira os hooks do termpad do Claude Code e apaga o canal
 *
 * Os hooks vão em ~/.claude/settings.json. O arquivo é lido como JSON, só as entradas do
 * termpad são acrescentadas/removidas (os seus outros hooks e configurações ficam como estão),
 * a mudança é mostrada antes e um backup é salvo ao lado.
 */
import { tr } from "./idioma.ts";
import { ENCODED_HOOK_NOTE, ENCODED_HOOK_TAG } from "./windows-shell.ts";
import { chmodSync, constants as fsConstants, copyFileSync, existsSync, mkdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, posix, win32 } from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { isSameEntryPath, parseHookAgent } from "./claude-hook.ts";
import { stableNodePath } from "./launchd.ts";
import { APPROVAL_HOOK_TIMEOUT_S } from "./approvals.ts";
import { createNtfyTopic, loadNtfyTopic, NOTIFY_TEST_TEXT, ntfyServer, sendNtfy, systemMark } from "./notify.ts";

/** Trecho que identifica os hooks do termpad no settings.json do Claude Code. */
export const HOOK_MARKER = "claude-hook.ts";

/**
 * Eventos do Claude Code que o termpad escuta → argumento passado ao hook.
 * PermissionRequest ("approve") mostra o pedido no iPad na hora e espera até 90 s pela sua
 * decisão (Permitir uma vez / Negar). Sem resposta: nada na saída = "não decido", a pergunta
 * normal aparece no terminal. (Hooks antigos usavam "permission", que só avisava.)
 * Notification fica só com "esperando por você" ("waiting"), sem repetir a aprovação.
 * UserPromptSubmit ("start", item 9): você mandou um pedido, o painel dos agentes mostra "rodando".
 * Nunca vira aviso nem push, e o hook não imprime nada (no Claude, o que ele imprimisse iria para a conversa).
 */
export const HOOK_EVENTS = {
  Stop: "stop",
  Notification: "waiting",
  PermissionRequest: "approve",
  UserPromptSubmit: "start",
} as const;

/**
 * Eventos do Codex que o termpad escuta → argumentos do hook. Vão em ~/.codex/hooks.json
 * (mesmo formato do Claude). PermissionRequest igual ao do Claude: espera a decisão do iPad;
 * sem resposta, nada na saída = "não decido" e a pergunta normal aparece no terminal.
 * UserPromptSubmit igual ao do Claude (documentação oficial do Codex: developers.openai.com/codex/hooks).
 */
export const CODEX_HOOK_EVENTS = {
  PermissionRequest: "approve codex",
  Stop: "stop codex",
  UserPromptSubmit: "start codex",
} as const;

/** `timeout` (segundos) de cada hook do termpad; o de aprovação precisa durar a espera do iPad. */
export const HOOK_TIMEOUTS: Readonly<Record<string, number>> = { PermissionRequest: APPROVAL_HOOK_TIMEOUT_S };
const DEFAULT_HOOK_TIMEOUT_S = 5;

/**
 * Gemini CLI (item 2, fase C), em ~/.gemini/settings.json (mesmo formato do Claude, mas `timeout`
 * em MILISSEGUNDOS). A Notification `ToolPermission` dispara com a pergunta já na tela; o hook só
 * avisa o termpad e sai. O Gemini não deixa hook aprovar: no iPad, o cartão só tem Negar (Esc na aba).
 */
export const GEMINI_HOOK_EVENTS = { Notification: "prompt gemini" } as const;
export const GEMINI_HOOK_TIMEOUT_MS = 5_000;

/** Arquivo de configuração do Gemini CLI do usuário. */
export function geminiSettingsFile(home: string): string {
  return join(home, ".gemini", "settings.json");
}

/**
 * agy (item 2, fase B), em ~/.gemini/config/hooks.json. Formato diferente: cada chave de topo é um
 * grupo com nome. O PreToolUse roda antes de TODA ferramenta (`matcher: "*"`, para a ferramenta
 * contada ser sempre a última antes da pergunta), o hook só conta qual é e devolve `{}` na hora.
 * `timeout` em segundos.
 */
export const AGY_HOOK_GROUP = "termpad-approval";
export const AGY_HOOK_ARG = "candidate agy";
export const AGY_HOOK_TIMEOUT_S = 5;
/** Lembrete das telas marcadas (3.1): roda antes de chamar o modelo e só acrescenta texto uma vez por conversa. */
export const AGY_MARKS_GROUP = "termpad-marks";
export const AGY_MARKS_ARG = "remind agy";

/** Arquivo de hooks do agy do usuário. */
export function agyHooksFile(home: string): string {
  return join(home, ".gemini", "config", "hooks.json");
}

/** O agy já está instalado nesta conta? (Mesmo critério de src/agents-setup.ts.) */
export function hasAgyInstall(home: string): boolean {
  return existsSync(dirname(agyHooksFile(home))) || existsSync(join(home, ".gemini", "antigravity-cli"));
}

/** O grupo do termpad no hooks.json do agy (idempotente; os outros grupos ficam como estão). */
export function addAgyHooks(settings: unknown, commandFor: (arg: string) => string): { settings: Record<string, unknown>; changed: boolean } {
  const out = asSettingsObject(settings);
  const want = {
    enabled: true,
    PreToolUse: [{ matcher: "*", hooks: [{ type: "command", command: commandFor(AGY_HOOK_ARG), timeout: AGY_HOOK_TIMEOUT_S }] }],
  };
  const marks = { enabled: true, PreInvocation: [{ type: "command", command: commandFor(AGY_MARKS_ARG), timeout: AGY_HOOK_TIMEOUT_S }] };
  const changed = JSON.stringify([out[AGY_HOOK_GROUP], out[AGY_MARKS_GROUP]]) !== JSON.stringify([want, marks]);
  out[AGY_HOOK_GROUP] = want;
  out[AGY_MARKS_GROUP] = marks;
  return { settings: out, changed };
}

/** Tira só os grupos do termpad do hooks.json do agy (e só se for mesmo nosso: tem o hook do termpad). */
export function removeAgyHooks(settings: unknown): { settings: Record<string, unknown>; changed: boolean } {
  const out = asSettingsObject(settings);
  const ours = [AGY_HOOK_GROUP, AGY_MARKS_GROUP].filter((g) => out[g] !== undefined && JSON.stringify(out[g]).includes(HOOK_MARKER));
  for (const g of ours) delete out[g];
  return { settings: out, changed: ours.length > 0 };
}

/** Pasta do Codex (CODEX_HOME ou ~/.codex). */
export function codexHome(env: Record<string, string | undefined>, home: string): string {
  const custom = env.CODEX_HOME?.trim();
  return custom ? custom : join(home, ".codex");
}

/** Arquivo de hooks do Codex do usuário. */
export function codexHooksFile(env: Record<string, string | undefined>, home: string): string {
  return join(codexHome(env, home), "hooks.json");
}

/**
 * O que a pessoa precisa fazer uma vez no Codex: por segurança, ele não roda hook novo sem
 * você aprovar ("Hooks need review" ao abrir → "Trust all and continue", ou /hooks).
 */
export const CODEX_TRUST_HINT =
  'No Codex: ao abrir, ele mostra "Hooks need review". Escolha "Trust all and continue" (ou revise em /hooks). Sem isso o Codex não roda os hooks.';

export function codexTrustHint(): string {
  return tr(
    CODEX_TRUST_HINT,
    'In Codex: when it opens, it shows "Hooks need review". Choose "Trust all and continue" (or review them in /hooks). Otherwise Codex will not run the hooks.',
  );
}

function shellQuote(s: string): string {
  return /^[A-Za-z0-9_./@:+-]+$/.test(s) ? s : `'${s.replaceAll("'", "'\\''")}'`;
}

function isWinDriveOrUnc(p: string): boolean {
  return /^[A-Za-z]:[\\/]|^\\\\/.test(p);
}

function normalizeWinPath(p: string): string {
  return isWinDriveOrUnc(p) ? win32.normalize(p) : p;
}

/** Aspas duplas para Git Bash no Windows (`"` + escapa `$`, `` ` `` e `"`). */
function bashWinQuote(s: string): string {
  const norm = normalizeWinPath(s);
  return `"${norm.replace(/(["$`])/g, "\\$1")}"`;
}

/** Aspas duplas para `cmd.exe` no Windows (`"` sem escape `\$`). */
function cmdWinQuote(s: string): string {
  const norm = normalizeWinPath(s);
  return `"${norm.replaceAll('"', '""')}"`;
}

/** Aspas simples para PowerShell `-Command` no Windows (`'...'` com `''`, sem expansão de `$` ou `` ` ``). */
function psWinQuote(s: string): string {
  const norm = normalizeWinPath(s);
  return `'${norm.replaceAll("'", "''")}'`;
}

/** Caminho sem nada que o PowerShell ou o `cmd` interpretem, mesmo se as aspas caírem no meio do caminho. */
const PLAIN_WIN_PATH = /^[\p{L}\p{M}\p{N}\\/:._ -]+$/u;

/**
 * Comando que a IA roda:
 * - Mac/Linux: shell POSIX (`sh -c`).
 * - Windows (`win32`): usa o `node.exe` do próprio TermPad no shell oficial de cada IA:
 *   - Claude Code (Git Bash): `"node.exe" "claude-hook.ts" <arg>`
 *   - Codex: roda no terminal da conversa (PowerShell `-Command` desde a 0.180; `cmd.exe /C "<cmd>"` sem conversa). Um caminho entre
 *     aspas no começo é erro no PowerShell, e o `& '...'` dele é erro no `cmd`. Chamar o `cmd.exe` pelo caminho, com `call`, vale nos dois.
 *   - agy (`cmd /c`): `@"node.exe" "claude-hook.ts" <arg>` (`@` evita a remoção da 1ª e última `"` pelo `cmd /c` com 4 aspas)
 *   - Gemini CLI (PowerShell `-Command`): `& 'node.exe' 'claude-hook.ts' <arg>`
 */
export function hookCommand(
  nodePath: string,
  hookPath: string,
  arg: string,
  platform: NodeJS.Platform = process.platform,
): string {
  if (platform !== "win32") {
    return `${shellQuote(nodePath)} ${shellQuote(hookPath)} ${arg}`;
  }
  const agent = parseHookAgent(arg.trim().split(/\s+/)[1]);
  if (agent === "gemini") {
    return `& ${psWinQuote(nodePath)} ${psWinQuote(hookPath)} ${arg}`;
  }
  if (agent === "agy") {
    return `@${cmdWinQuote(nodePath)} ${cmdWinQuote(hookPath)} ${arg}`;
  }
  if (agent === "codex") {
    const system = win32.join(process.env.SystemRoot ?? "C:\\Windows", "System32");
    if (![nodePath, hookPath].every((p) => PLAIN_WIN_PATH.test(normalizeWinPath(p)))) {
      // `$`, crase, `%`, `&`… teriam significado no PowerShell ou no `cmd`: o caminho vai como dado, dentro do comando codificado.
      const script = `${ENCODED_HOOK_NOTE}& ${psWinQuote(nodePath)} ${psWinQuote(hookPath)} ${arg}; exit $LASTEXITCODE`;
      return `${win32.join(system, "WindowsPowerShell", "v1.0", "powershell.exe")} -NoLogo -NoProfile -NonInteractive -EncodedCommand ${Buffer.from(script, "utf16le").toString("base64")}`;
    }
    const cmd = win32.join(system, "cmd.exe");
    return `${cmd} /d /c call ${cmdWinQuote(nodePath)} ${cmdWinQuote(hookPath)} ${arg}`;
  }
  return `${bashWinQuote(nodePath)} ${bashWinQuote(hookPath)} ${arg}`;
}

type HookItem = { type?: unknown; command?: unknown; timeout?: unknown };
type HookGroup = { matcher?: unknown; hooks?: unknown };

function isTermpadItem(item: unknown): boolean {
  const command = typeof item === "object" && item !== null ? (item as HookItem).command : undefined;
  return typeof command === "string" && (command.includes(HOOK_MARKER) || command.includes(ENCODED_HOOK_TAG));
}

/** Erro de formato: o arquivo de configuração existe mas não tem a forma esperada (não mexemos nele). */
export class SettingsFormatError extends Error {
  override name = "SettingsFormatError";
}

function asSettingsObject(settings: unknown): Record<string, unknown> {
  if (settings === undefined || settings === null) return {};
  if (typeof settings !== "object" || Array.isArray(settings)) {
    throw new SettingsFormatError(tr("o arquivo de configuração (settings.json/hooks.json) não é um objeto JSON", "the settings file (settings.json/hooks.json) is not a JSON object"));
  }
  return structuredClone(settings as Record<string, unknown>);
}

/**
 * Acrescenta (ou atualiza) os hooks do termpad, preservando todo o resto.
 * Idempotente: rodar de novo com o mesmo comando não muda nada.
 */
export function addTermpadHooks(
  settings: unknown,
  commandFor: (arg: string) => string,
  events: Readonly<Record<string, string>> = HOOK_EVENTS,
  timeoutFor: (event: string) => number = (event) => HOOK_TIMEOUTS[event] ?? DEFAULT_HOOK_TIMEOUT_S,
): { settings: Record<string, unknown>; changed: boolean } {
  const out = asSettingsObject(settings);
  if (out.hooks !== undefined && (typeof out.hooks !== "object" || out.hooks === null || Array.isArray(out.hooks))) {
    throw new SettingsFormatError('"hooks" no arquivo de configuração não tem o formato esperado');
  }
  const hooks = (out.hooks ?? {}) as Record<string, unknown>;
  let changed = false;
  for (const [event, arg] of Object.entries(events)) {
    const want = commandFor(arg);
    const timeout = timeoutFor(event);
    const groups = hooks[event] ?? [];
    if (!Array.isArray(groups)) throw new SettingsFormatError(tr(`"hooks.${event}" não é uma lista`, `"hooks.${event}" is not a list`));
    let found = false;
    for (const g of groups as HookGroup[]) {
      if (!g || typeof g !== "object" || !Array.isArray(g.hooks)) continue;
      for (const item of g.hooks as HookItem[]) {
        if (!isTermpadItem(item)) continue;
        found = true;
        if (item.command !== want) {
          item.command = want; // ex.: projeto ou Node mudaram de lugar, ou "permission" → "approve"
          changed = true;
        }
        if (item.timeout !== timeout) {
          item.timeout = timeout; // ex.: aprovação passou de 5 s para a espera do iPad
          changed = true;
        }
      }
    }
    if (!found) {
      groups.push({ hooks: [{ type: "command", command: want, timeout }] });
      changed = true;
    }
    hooks[event] = groups;
  }
  out.hooks = hooks;
  return { settings: out, changed };
}

/** Remove só os hooks do termpad (grupos e eventos que ficarem vazios saem também). */
export function removeTermpadHooks(settings: unknown): { settings: Record<string, unknown>; changed: boolean } {
  const out = asSettingsObject(settings);
  const hooks = out.hooks;
  if (typeof hooks !== "object" || hooks === null || Array.isArray(hooks)) return { settings: out, changed: false };
  let changed = false;
  for (const [event, groups] of Object.entries(hooks as Record<string, unknown>)) {
    if (!Array.isArray(groups)) continue;
    const kept: unknown[] = [];
    for (const g of groups as HookGroup[]) {
      if (!g || typeof g !== "object" || !Array.isArray(g.hooks)) {
        kept.push(g);
        continue;
      }
      const items = (g.hooks as unknown[]).filter((it) => !isTermpadItem(it));
      if (items.length !== (g.hooks as unknown[]).length) changed = true;
      if (items.length > 0) kept.push({ ...g, hooks: items });
    }
    if (kept.length > 0) (hooks as Record<string, unknown>)[event] = kept;
    else delete (hooks as Record<string, unknown>)[event];
  }
  if (Object.keys(hooks as object).length === 0) delete out.hooks;
  return { settings: out, changed };
}

/** Nome do backup ao lado do arquivo original (ex.: settings.json.termpad-backup-20261202-174501). */
export function backupPath(file: string, now = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  const stamp = `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`;
  return `${file}.termpad-backup-${stamp}`;
}

// ---------------------------------------------------------------- leitura/gravação do settings.json

/** Comando de cada hook para este projeto (Node fixo do Homebrew no Mac, `process.execPath` direto no Linux/Windows + caminho absoluto). */
export function termpadHookCommandFor(
  projectDir: string,
  nodePath = process.execPath,
  platform: NodeJS.Platform = process.platform,
): (arg: string) => string {
  const isWin = platform === "win32";
  const resolvedNode = isWin ? nodePath : stableNodePath(nodePath);
  const joiner = isWin && isWinDriveOrUnc(projectDir) ? win32.join : isWin ? join : posix.join;
  return (arg) => hookCommand(resolvedNode, joiner(projectDir, "src", HOOK_MARKER), arg, platform);
}

export function readClaudeSettings(settingsFile: string): { data: unknown; existed: boolean } {
  if (!existsSync(settingsFile)) return { data: {}, existed: false };
  const raw = readFileSync(settingsFile, "utf8");
  if (!raw.trim()) return { data: {}, existed: true };
  try {
    return { data: JSON.parse(raw), existed: true };
  } catch {
    throw new SettingsFormatError(tr(`${settingsFile} não é um JSON válido (corrija ou apague antes)`, `${settingsFile} is not valid JSON (fix or delete it first)`));
  }
}

/** Grava o settings.json com backup ao lado (nunca sobrescreve um backup anterior). */
export function writeClaudeSettings(settingsFile: string, data: unknown, existed: boolean): string | null {
  let backup: string | null = null;
  let mode = 0o600;
  if (existed) {
    const stamp = backupPath(settingsFile);
    backup = stamp;
    for (let i = 2; existsSync(backup); i++) backup = `${stamp}-${i}`;
    copyFileSync(settingsFile, backup, fsConstants.COPYFILE_EXCL);
    chmodSync(backup, 0o600);
    mode = statSync(settingsFile).mode & 0o777;
  } else {
    mkdirSync(dirname(settingsFile), { recursive: true, mode: 0o700 });
  }
  writeFileSync(settingsFile, JSON.stringify(data, null, 2) + "\n", { mode });
  return backup;
}

/** Gemini: mesmo formato do Claude, com `timeout` em milissegundos. */
export function addGeminiHooks(settings: unknown, commandFor: (arg: string) => string): { settings: Record<string, unknown>; changed: boolean } {
  return addTermpadHooks(settings, commandFor, GEMINI_HOOK_EVENTS, () => GEMINI_HOOK_TIMEOUT_MS);
}

/** Os hooks do termpad já estão no arquivo (com o caminho atual)? false se o arquivo for estranho. */
export function termpadHooksInstalled(
  settingsFile: string,
  commandFor: (arg: string) => string,
  events: Readonly<Record<string, string>> = HOOK_EVENTS,
): boolean {
  try {
    return !addTermpadHooks(readClaudeSettings(settingsFile).data, commandFor, events).changed;
  } catch {
    return false;
  }
}

/** Instala os hooks (o que o `notify:setup` faz após a confirmação; usado também pelo botão 🔔). */
export function installTermpadHooks(
  settingsFile: string,
  commandFor: (arg: string) => string,
  events: Readonly<Record<string, string>> = HOOK_EVENTS,
): { changed: boolean; backup: string | null } {
  const { data, existed } = readClaudeSettings(settingsFile);
  const { settings, changed } = addTermpadHooks(data, commandFor, events);
  if (!changed) return { changed: false, backup: null };
  return { changed: true, backup: writeClaudeSettings(settingsFile, settings, existed) };
}

// ---------------------------------------------------------------- CLI

const defaultProjectDir = join(dirname(fileURLToPath(import.meta.url)), "..");

/** Mesmo arquivo que o botão de avisos (main.ts) e a desinstalação usam. */
const claudeSettingsFile = (homeDir: string): string => join(homeDir, ".claude", "settings.json");

async function defaultConfirm(question: string): Promise<boolean> {
  if (!process.stdin.isTTY) return false;
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const a = (await rl.question(`${question} [s/N]: `)).trim().toLowerCase();
    return a.startsWith("s") || a.startsWith("y");
  } finally {
    rl.close();
  }
}

async function sendTest(
  topic: string,
  env: Record<string, string | undefined> = process.env,
  log: (line: string) => void = console.log,
  errLog: (line: string) => void = console.error,
): Promise<boolean> {
  const server = ntfyServer(env);
  if (!server) {
    errLog("TERMPAD_NTFY_URL inválida (use https://...).");
    return false;
  }
  const r = await sendNtfy({ server, topic, text: NOTIFY_TEST_TEXT, mark: systemMark() });
  if (r.result === "sent") log("📨 Push de teste enviado. Ele deve aparecer no iPad em alguns segundos.");
  else errLog(`⚠️  O push de teste não foi entregue (${r.reason}). Confira a internet do computador.`);
  return r.result === "sent";
}

/** Desde a 0.179 o Codex roda os hooks num processo de fundo que não conhece a aba (shell/termpad-codex.sh). */
const CODEX_SHELL_HINT = "Para o cartão do Codex chegar à aba certa, rode uma vez: npm run codex:setup";

export interface NotifyCliOptions {
  env?: Record<string, string | undefined>;
  home?: string;
  projectDir?: string;
  nodePath?: string;
  platform?: NodeJS.Platform;
  yes: boolean;
  confirm?: (question: string) => Promise<boolean>;
  log?: (line: string) => void;
  sendTestPush?: (topic: string) => Promise<boolean>;
}

export async function setupNotify(opts: NotifyCliOptions): Promise<void> {
  const env = opts.env ?? process.env;
  const homeDir = opts.home ?? homedir();
  const projectDir = opts.projectDir ?? defaultProjectDir;
  const nodePath = opts.nodePath ?? process.execPath;
  const platform = opts.platform ?? process.platform;
  const ask = opts.confirm ?? defaultConfirm;
  const log = opts.log ?? console.log;
  const yes = opts.yes;

  const settingsFile = claudeSettingsFile(homeDir);
  const codexFile = codexHooksFile(env, homeDir);
  const agyFile = agyHooksFile(homeDir);
  const geminiFile = geminiSettingsFile(homeDir);
  const topicFile = join(homeDir, ".termpad", "ntfy-topic");

  const commandFor = termpadHookCommandFor(projectDir, nodePath, platform);
  const { data, existed } = readClaudeSettings(settingsFile);
  const { settings, changed } = addTermpadHooks(data, commandFor);

  if (changed) {
    log(`\nVou acrescentar (ou atualizar) 4 hooks em ${settingsFile}:`);
    log(`  Stop              → ${commandFor(HOOK_EVENTS.Stop)}`);
    log(`  Notification      → ${commandFor(HOOK_EVENTS.Notification)}`);
    log(`  PermissionRequest → ${commandFor(HOOK_EVENTS.PermissionRequest)}  (mostra no iPad por até 90 s; a pergunta também fica no terminal)`);
    log(`  UserPromptSubmit  → ${commandFor(HOOK_EVENTS.UserPromptSubmit)}  (só o painel dos agentes: "rodando"; nunca push)`);
    log("Seus outros hooks e configurações ficam como estão, e um backup é salvo antes.");
    if (!yes && !(await ask("Continuar?"))) {
      log("Nada foi alterado.");
      return;
    }
    const backup = writeClaudeSettings(settingsFile, settings, existed);
    log(`✅ Hooks instalados.${backup ? ` Backup: ${backup}` : ""}`);
  } else {
    log("✅ Os hooks do termpad já estavam instalados no Claude Code.");
  }

  // Codex: só se ele estiver neste computador (pasta ~/.codex ou CODEX_HOME).
  if (!existsSync(dirname(codexFile))) {
    log("\n(Codex não encontrado neste computador: só o Claude Code avisa. Instalou depois? Rode de novo.)");
  } else {
    const codexRead = readClaudeSettings(codexFile);
    const codexAdded = addTermpadHooks(codexRead.data, commandFor, CODEX_HOOK_EVENTS);
    if (!codexAdded.changed) {
      log("✅ Os hooks do termpad já estavam instalados no Codex.");
      if (process.platform !== "win32") log(`👉 ${CODEX_SHELL_HINT}`);
    } else {
      log(`\nVou acrescentar (ou atualizar) 3 hooks em ${codexFile}:`);
      log(`  PermissionRequest → ${commandFor(CODEX_HOOK_EVENTS.PermissionRequest)}`);
      log(`  Stop              → ${commandFor(CODEX_HOOK_EVENTS.Stop)}`);
      log(`  UserPromptSubmit  → ${commandFor(CODEX_HOOK_EVENTS.UserPromptSubmit)}  (só o painel dos agentes: "rodando"; nunca push)`);
      log("O de aprovação mostra o pedido no iPad e espera até 90 s: só aprova ou nega se você tocar.");
      log("A pergunta também fica no terminal; sem resposta, nada é aprovado. Backup antes.");
      if (!yes && !(await ask("Ligar os avisos do Codex?"))) {
        log("Codex: nada foi alterado.");
      } else {
        const backup = writeClaudeSettings(codexFile, codexAdded.settings, codexRead.existed);
        log(`✅ Hooks instalados no Codex.${backup ? ` Backup: ${backup}` : ""}`);
        log(`👉 ${CODEX_TRUST_HINT}`);
        if (process.platform !== "win32") log(`👉 ${CODEX_SHELL_HINT}`);
      }
    }
  }

  // agy: só se ele estiver neste computador (~/.gemini/config ou ~/.gemini/antigravity-cli).
  if (!hasAgyInstall(homeDir)) {
    log("\n(agy não encontrado neste computador. Instalou depois? Rode de novo.)");
  } else {
    const agyRead = readClaudeSettings(agyFile);
    const agyAdded = addAgyHooks(agyRead.data, commandFor);
    if (!agyAdded.changed) {
      log("✅ O hook do termpad já estava instalado no agy.");
    } else {
      log(`\nVou acrescentar (ou atualizar) o grupo "${AGY_HOOK_GROUP}" em ${agyFile}:`);
      log(`  PreToolUse (todas as ferramentas) → ${commandFor(AGY_HOOK_ARG)}`);
      log(`  PreInvocation (grupo "${AGY_MARKS_GROUP}") → ${commandFor(AGY_MARKS_ARG)}  (só lembra das telas marcadas sem conclusão)`);
      log("Ele só conta ao termpad qual ferramenta vem a seguir e devolve {} na hora: nunca aprova nem nega.");
      log('Quando o agy perguntar no terminal, o iPad mostra o cartão; "Permitir uma vez" digita 1 e "Negar" digita Esc na aba.');
      log("Os outros grupos do arquivo ficam como estão, e um backup é salvo antes.");
      if (!yes && !(await ask("Ligar a aprovação pelo iPad no agy?"))) {
        log("agy: nada foi alterado.");
      } else {
        const backup = writeClaudeSettings(agyFile, agyAdded.settings, agyRead.existed);
        log(`✅ Hook instalado no agy.${backup ? ` Backup: ${backup}` : ""}`);
      }
    }
  }

  // Gemini CLI: só se ele estiver neste computador (~/.gemini/settings.json).
  if (!existsSync(geminiFile)) {
    log("\n(Gemini CLI não encontrado neste computador. Instalou depois? Rode de novo.)");
  } else {
    const geminiRead = readClaudeSettings(geminiFile);
    const geminiAdded = addGeminiHooks(geminiRead.data, commandFor);
    if (!geminiAdded.changed) {
      log("✅ O hook do termpad já estava instalado no Gemini CLI.");
    } else {
      log(`\nVou acrescentar (ou atualizar) 1 hook em ${geminiFile}:`);
      log(`  Notification → ${commandFor(GEMINI_HOOK_EVENTS.Notification)}`);
      log('Quando o Gemini pedir permissão, o iPad mostra o cartão só com "Negar" (digita Esc na aba) e "Abrir aba".');
      log("O Gemini não deixa hook aprovar: para permitir, responda no terminal. Backup antes.");
      if (!yes && !(await ask("Ligar o aviso de aprovação no Gemini CLI?"))) {
        log("Gemini: nada foi alterado.");
      } else {
        const backup = writeClaudeSettings(geminiFile, geminiAdded.settings, geminiRead.existed);
        log(`✅ Hook instalado no Gemini CLI.${backup ? ` Backup: ${backup}` : ""}`);
      }
    }
  }

  const topic = createNtfyTopic(topicFile);
  const server = ntfyServer(env) ?? "https://ntfy.sh";
  log("\n=== No iPad (uma vez só) ===");
  log("1. Abra o app ntfy e toque em + (Subscribe to topic).");
  log(`2. Em "Topic name", digite exatamente:   ${topic}`);
  if (server !== "https://ntfy.sh") log(`   Ative "Use another server" e coloque: ${server}`);
  log("3. Toque em Subscribe e permita as notificações.");
  log("Guarde esse nome só para você: quem souber o nome recebe os mesmos avisos");
  log("(apenas textos fixos como \"Claude terminou uma tarefa\", nunca o conteúdo).\n");
  if (!opts.sendTestPush && process.stdin.isTTY) {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    await rl.question("Depois de assinar no iPad, aperte Enter para eu mandar um teste… ");
    rl.close();
  }
  const sendFn = opts.sendTestPush ?? ((t: string) => sendTest(t, env, log));
  await sendFn(topic);
  log("\nOs avisos valem para abas do termpad abertas a partir de agora (abas antigas: feche e abra de novo).");
}

export async function removeNotify(opts: NotifyCliOptions): Promise<void> {
  const env = opts.env ?? process.env;
  const homeDir = opts.home ?? homedir();
  const ask = opts.confirm ?? defaultConfirm;
  const log = opts.log ?? console.log;
  const yes = opts.yes;

  const settingsFile = claudeSettingsFile(homeDir);
  const codexFile = codexHooksFile(env, homeDir);
  const agyFile = agyHooksFile(homeDir);
  const geminiFile = geminiSettingsFile(homeDir);
  const topicFile = join(homeDir, ".termpad", "ntfy-topic");

  const { data, existed } = readClaudeSettings(settingsFile);
  const { settings, changed } = removeTermpadHooks(data);
  if (changed) {
    if (!yes && !(await ask(`Tirar os hooks do termpad de ${settingsFile}?`))) {
      log("Nada foi alterado.");
      return;
    }
    const backup = writeClaudeSettings(settingsFile, settings, existed);
    log(`✅ Hooks do termpad removidos.${backup ? ` Backup: ${backup}` : ""}`);
  } else {
    log("Os hooks do termpad não estavam instalados no Claude Code.");
  }
  if (existsSync(codexFile)) {
    const codex = readClaudeSettings(codexFile);
    const r = removeTermpadHooks(codex.data);
    if (r.changed && (yes || (await ask(`Tirar os hooks do termpad de ${codexFile}?`)))) {
      const backup = writeClaudeSettings(codexFile, r.settings, codex.existed);
      log(`✅ Hooks do termpad removidos do Codex.${backup ? ` Backup: ${backup}` : ""}`);
    }
  }
  if (existsSync(agyFile)) {
    const agy = readClaudeSettings(agyFile);
    const r = removeAgyHooks(agy.data);
    if (r.changed && (yes || (await ask(`Tirar o hook do termpad de ${agyFile}?`)))) {
      const backup = writeClaudeSettings(agyFile, r.settings, agy.existed);
      log(`✅ Hook do termpad removido do agy.${backup ? ` Backup: ${backup}` : ""}`);
    }
  }
  if (existsSync(geminiFile)) {
    const gemini = readClaudeSettings(geminiFile);
    const r = removeTermpadHooks(gemini.data);
    if (r.changed && (yes || (await ask(`Tirar o hook do termpad de ${geminiFile}?`)))) {
      const backup = writeClaudeSettings(geminiFile, r.settings, gemini.existed);
      log(`✅ Hook do termpad removido do Gemini CLI.${backup ? ` Backup: ${backup}` : ""}`);
    }
  }
  if (existsSync(topicFile)) {
    unlinkSync(topicFile);
    log("✅ Canal do ntfy apagado: o termpad não manda mais push. Pode remover a assinatura no app ntfy.");
  }
}

async function test(): Promise<void> {
  const topicFile = join(homedir(), ".termpad", "ntfy-topic");
  const topic = loadNtfyTopic(topicFile);
  if (!topic) {
    console.error("Este teste é só para quem recebe avisos pelo app ntfy, e o ntfy não está ligado aqui.");
    console.error("Ativou os avisos pelo ícone da Tela de Início? O teste chega sozinho ao tocar em “Ativar avisos” (ou no 🔔).");
    console.error("Para usar o ntfy, rode: npm run notify:setup");
    process.exit(1);
  }
  if (!(await sendTest(topic))) process.exit(1);
}

if (isSameEntryPath(fileURLToPath(import.meta.url), process.argv[1])) {
  const [cmd, ...rest] = process.argv.slice(2);
  const yes = rest.includes("--yes") || rest.includes("-y");
  try {
    if (cmd === "setup") await setupNotify({ yes });
    else if (cmd === "remove") await removeNotify({ yes });
    else if (cmd === "test") await test();
    else {
      console.error("Uso: node src/notify-setup.ts <setup|test|remove> [--yes]");
      process.exit(1);
    }
  } catch (err) {
    if (err instanceof SettingsFormatError) {
      console.error(`❌ ${err.message}. Nada foi alterado.`);
      process.exit(1);
    }
    throw err;
  }
}
