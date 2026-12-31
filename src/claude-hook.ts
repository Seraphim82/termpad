/**
 * Hook do Claude Code e do Codex que avisa o termpad (instalado por `npm run notify:setup`
 * ou pelo botão 🔔).
 *
 * Uso (a IA chama sozinha), com o JSON do evento na entrada padrão:
 *   Claude Code:  `node src/claude-hook.ts stop|approve|waiting|start` (hooks antigos: `permission`, `notification`)
 *   Codex:        `node src/claude-hook.ts stop|approve|start codex` (antigo: `permission codex`)
 *   agy:          `node src/claude-hook.ts candidate agy`   (PreToolUse; sempre imprime `{}`)
 *   Gemini CLI:   `node src/claude-hook.ts prompt gemini`   (Notification `ToolPermission`)
 *
 * - Só funciona dentro de um shell do termpad (lá existem TERMPAD_NOTIFY_URL/KEY e
 *   TERMPAD_SESSION). Fora dele, sai em silêncio: a IA no Terminal do Mac não é afetada.
 * - Nos avisos (terminou / esperando), só lê o TIPO: o texto da mensagem, o transcript e
 *   qualquer outro dado da IA nunca são enviados. Só no pedido de APROVAÇÃO vão o comando/arquivo
 *   e o diff da edição, para o app poder mostrar e você decidir (ver abaixo).
 * - Nunca quebra a IA: sempre exit 0 e nada na tela além da decisão.
 *
 * `permission` (hooks instalados antes do item 2): só avisa, nunca decide.
 * `approve` (PermissionRequest): mostra o pedido no iPad e espera até 90 s. Se você tocar em
 * "Permitir uma vez" ou "Negar", devolve a decisão no formato do Claude Code/Codex. Sem
 * resposta, termpad fora do ar ou qualquer erro = saída vazia = "não decido": a pergunta normal
 * aparece no terminal. Aqui o comando/arquivo e o diff da edição vão para o termpad (só o app mostra;
 * nunca vai para push nem log); o transcript e o resto do evento continuam sem sair.
 *
 * `candidate agy` (item 2, fase B): o PreToolUse do agy roda antes de TODA ferramenta e não diz se
 * ela vai precisar de aprovação. O hook só conta ao termpad qual ferramenta e qual comando/arquivo
 * vêm a seguir (o servidor guarda por 3 s) e devolve `{}` na hora ("não decido"). Quem abre o
 * cartão é o próprio agy, quando mostra a pergunta (OSC 7501 `blocked:permission`).
 * `prompt gemini` (fase C): a Notification `ToolPermission` dispara com a pergunta já na tela; o
 * hook só conta ao termpad e sai. O Gemini não deixa o hook aprovar: o cartão só tem Negar.
 *
 * `start` e `remind agy` (3.1): mandam também um código da conversa (nunca o id nem o texto). Se há telas marcadas sem conclusão,
 * o termpad devolve um lembrete, uma vez por conversa, e o hook o entrega à IA.
 */
import { createHash } from "node:crypto";
import { resolve, win32 } from "node:path";
import { fileURLToPath } from "node:url";
import { type BuiltDiff, buildApprovalDiff, checkUncommitted, GIT_CHECK_BUDGET_MS } from "./approval-diff.ts";
import { APPROVAL_WAIT_MS, describeToolInput, sanitizeApprovalText, sanitizeToolName } from "./approvals.ts";
import { type HookKind, NOTIFY_AGENTS, type NotifyAgent } from "./notify.ts";

const SESSION_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Qual IA chamou o hook (2º argumento); sem argumento ou desconhecido = Claude (hooks antigos). */
export function parseHookAgent(arg: string | undefined): NotifyAgent {
  const a = (arg ?? "").toLowerCase();
  return (NOTIFY_AGENTS as readonly string[]).includes(a) ? (a as NotifyAgent) : "claude";
}

/** Traduz o evento da IA no tipo de aviso do termpad (null = não avisar). */
export function classifyHookEvent(event: string, payload: unknown): HookKind | null {
  if (event === "stop") return "stop";
  // UserPromptSubmit (item 9): só o painel dos agentes ("rodando"). O texto do pedido nunca é lido nem enviado.
  if (event === "start") return "start";
  // PermissionRequest (Claude e Codex): já é o pedido de aprovação e chega NA HORA, antes de
  // outros hooks de PermissionRequest (ex.: NotchNook) decidirem ou esperarem minutos.
  if (event === "permission" || event === "approve") return "permission";
  // "waiting" = Notification do Claude com o PermissionRequest instalado: a aprovação já foi
  // avisada por ele, então aqui só "esperando por você" (evita aviso duplicado).
  if (event === "waiting") {
    const kind = classifyHookEvent("notification", payload);
    return kind === "permission" ? null : kind;
  }
  if (event !== "notification") return null;
  const p = (typeof payload === "object" && payload !== null ? payload : {}) as Record<string, unknown>;
  const type = typeof p.notification_type === "string" ? p.notification_type : "";
  if (type === "permission_prompt") return "permission";
  if (type === "idle_prompt" || type === "elicitation_dialog") return "waiting";
  if (type) return null; // ex.: auth_success — nada que precise de você
  // Versões sem notification_type: decide pelo texto (que nunca é enviado).
  const msg = typeof p.message === "string" ? p.message : "";
  if (/permission|permiss/i.test(msg)) return "permission";
  return "waiting";
}

/** Monta a chamada ao termpad a partir do ambiente do shell; null se não está num termpad. */
export function buildHookRequest(
  env: Record<string, string | undefined>,
  kind: HookKind,
  agent: NotifyAgent = "claude",
): { url: string; headers: Record<string, string>; body: string } | null {
  const rawUrl = env.TERMPAD_NOTIFY_URL?.trim();
  const key = env.TERMPAD_NOTIFY_KEY?.trim();
  if (!rawUrl || !key) return null;
  let u: URL;
  try {
    u = new URL(rawUrl);
  } catch {
    return null;
  }
  // Só o próprio termpad: http(s) e a rota de avisos, nada de outro destino.
  if ((u.protocol !== "http:" && u.protocol !== "https:") || u.pathname !== "/api/notify") return null;
  const session = env.TERMPAD_SESSION?.trim();
  const body: { kind: HookKind; session?: string; agent?: NotifyAgent } = { kind };
  if (session && SESSION_ID_RE.test(session)) body.session = session;
  if (agent !== "claude") body.agent = agent; // Claude sem `agent`: igual ao que sempre foi
  return {
    url: u.toString(),
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  };
}

/**
 * Monta o pedido de aprovação (`POST /api/approval`) a partir do ambiente e do evento.
 * null = fora do termpad ou sem a aba (então só avisa, como antes).
 */
export function buildApprovalRequest(
  env: Record<string, string | undefined>,
  payload: unknown,
  agent: NotifyAgent = "claude",
  built: BuiltDiff | null = null,
): { url: string; headers: Record<string, string>; body: string } | null {
  const notify = buildHookRequest(env, "permission", agent);
  if (!notify) return null;
  const session = env.TERMPAD_SESSION?.trim();
  if (!session || !SESSION_ID_RE.test(session)) return null;
  const p = (typeof payload === "object" && payload !== null ? payload : {}) as Record<string, unknown>;
  const u = new URL(notify.url);
  u.pathname = "/api/approval";
  const body: Record<string, unknown> = { session, tool: sanitizeToolName(p.tool_name), detail: built?.detail ?? describeToolInput(p.tool_input) };
  if (built) body.diff = built.diff;
  if (agent !== "claude") body.agent = agent;
  return { url: u.toString(), headers: notify.headers, body: JSON.stringify(body) };
}

/** Ferramenta e comando/arquivo do PreToolUse do agy (`toolCall.name`, `toolCall.args`). */
export function describeAgyToolCall(payload: unknown): { tool: string; detail: string } {
  const p = (typeof payload === "object" && payload !== null ? payload : {}) as Record<string, unknown>;
  const tc = (typeof p.toolCall === "object" && p.toolCall !== null ? p.toolCall : {}) as Record<string, unknown>;
  return { tool: sanitizeToolName(tc.name), detail: describeToolInput(tc.args) };
}

/**
 * Ferramenta e comando/arquivo da Notification `ToolPermission` do Gemini CLI (`details.type`:
 * exec = comando, edit = arquivo, mcp = ferramenta de um servidor MCP, info = URLs). O diff e o
 * conteúdo do arquivo nunca são lidos.
 */
export function describeGeminiPermission(payload: unknown): { tool: string; detail: string } | null {
  const p = (typeof payload === "object" && payload !== null ? payload : {}) as Record<string, unknown>;
  if (p.notification_type !== "ToolPermission") return null;
  const d = (typeof p.details === "object" && p.details !== null ? p.details : {}) as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === "string" ? v : "");
  switch (d.type) {
    case "exec":
      return { tool: "shell", detail: sanitizeApprovalText(str(d.command)) };
    case "edit":
      return { tool: "edit", detail: sanitizeApprovalText(str(d.filePath) || str(d.fileName)) };
    case "mcp":
      return { tool: sanitizeToolName(`mcp:${str(d.serverName)}:${str(d.toolName)}`), detail: "" };
    case "info": {
      const urls = Array.isArray(d.urls) ? d.urls.filter((u): u is string => typeof u === "string") : [];
      return { tool: "web", detail: sanitizeApprovalText(urls.join("\n")) };
    }
    default:
      return { tool: "ferramenta", detail: "" };
  }
}

/**
 * Monta o aviso "a pergunta está no terminal" (`POST /api/agent-prompt`) do agy ou do Gemini.
 * null = fora do termpad, sem a aba ou evento que não é pedido de permissão.
 */
export function buildAgentPromptRequest(
  env: Record<string, string | undefined>,
  payload: unknown,
  agent: NotifyAgent,
  built: BuiltDiff | null = null,
): { url: string; headers: Record<string, string>; body: string } | null {
  if (agent !== "agy" && agent !== "gemini") return null;
  const what = agent === "agy" ? describeAgyToolCall(payload) : describeGeminiPermission(payload);
  if (!what) return null;
  const notify = buildHookRequest(env, "permission", agent);
  if (!notify) return null;
  const session = env.TERMPAD_SESSION?.trim();
  if (!session || !SESSION_ID_RE.test(session)) return null;
  const u = new URL(notify.url);
  u.pathname = "/api/agent-prompt";
  return { url: u.toString(), headers: notify.headers, body: JSON.stringify({ session, agent, ...what, ...(built ? { detail: built.detail, diff: built.diff } : {}) }) };
}

/**
 * O que o hook imprime para a IA. Claude Code e Codex usam o mesmo formato. "none" = nada
 * (a pergunta normal aparece). Nunca devolve updatedInput/updatedPermissions ("permitir sempre").
 */
export function approvalHookOutput(decision: unknown): string {
  if (decision === "allow") {
    return JSON.stringify({ hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "allow" } } });
  }
  if (decision === "deny") {
    return JSON.stringify({
      hookSpecificOutput: {
        hookEventName: "PermissionRequest",
        decision: { behavior: "deny", message: "Negado pelo usuário no iPad (termpad)." },
      },
    });
  }
  return "";
}

/** Código da conversa: muda quando a pessoa abre a IA de novo. null = versão da IA que não conta. */
export function conversationCode(payload: unknown): string | null {
  const p = (typeof payload === "object" && payload !== null ? payload : {}) as Record<string, unknown>;
  const id = p.session_id ?? p.conversationId;
  return typeof id === "string" && id ? createHash("sha256").update(id).digest("hex").slice(0, 16) : null;
}

/** O lembrete no formato de cada IA. */
export function reminderOutput(context: unknown, agent: NotifyAgent): string {
  if (typeof context !== "string" || !context) return "";
  if (agent === "agy") return JSON.stringify({ injectSteps: [{ systemMessage: { systemMessage: context } }] });
  return JSON.stringify({ hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: context } });
}

/** Conta que a pessoa mandou um pedido e traz o lembrete das telas marcadas, se houver. */
async function start(payload: unknown, agent: NotifyAgent, timeoutMs: number, told = false): Promise<string> {
  const req = buildHookRequest(process.env, "start", agent);
  if (!req) return "";
  const run = conversationCode(payload);
  try {
    const body = run ? JSON.stringify({ ...(JSON.parse(req.body) as object), run, ...(told ? { told } : {}) }) : req.body;
    const res = await fetch(req.url, { method: "POST", headers: req.headers, body, signal: AbortSignal.timeout(timeoutMs) });
    return reminderOutput(((await res.json()) as { context?: unknown }).context, agent);
  } catch {
    return ""; // termpad fora do ar ou antigo: a IA segue normalmente
  }
}

/** Pede a decisão ao termpad. Devolve a saída do hook, ou null se o termpad não tem a rota (antigo). */
async function askApproval(req: { url: string; headers: Record<string, string>; body: string }): Promise<string | null> {
  try {
    const res = await fetch(req.url, {
      method: "POST",
      headers: req.headers,
      body: req.body,
      signal: AbortSignal.timeout(APPROVAL_WAIT_MS + 5_000),
    });
    if (res.status === 404) return null;
    if (res.status !== 200) return "";
    const data = (await res.json()) as { decision?: unknown };
    return approvalHookOutput(data?.decision);
  } catch {
    return ""; // termpad fora do ar, tempo esgotado: a pergunta normal aparece
  }
}

/**
 * Mini-diff do pedido (item 13) com o aviso de alteração sem commit. null = não é edição de arquivo.
 * `gitBudgetMs`: quanto a conferência do git pode atrasar o cartão.
 */
export async function diffForPayload(payload: unknown, agent: NotifyAgent, gitBudgetMs = GIT_CHECK_BUDGET_MS): Promise<BuiltDiff | null> {
  const p = (typeof payload === "object" && payload !== null ? payload : {}) as Record<string, unknown>;
  const call = (typeof p.toolCall === "object" && p.toolCall !== null ? p.toolCall : {}) as Record<string, unknown>;
  const built = agent === "agy" ? buildApprovalDiff(call.name, call.args, p.cwd) : buildApprovalDiff(p.tool_name, p.tool_input, p.cwd);
  if (!built) return null;
  const dirty = await checkUncommitted(built.paths, gitBudgetMs);
  if (dirty !== false) built.diff.notes.push(dirty ? "dirty" : "unchecked");
  return built;
}

/** Uma edição grande vem inteira no evento. Acima disto o pedido não abre cartão (ver main). */
const MAX_EDIT_EVENT_CHARS = 8 * 1024 * 1024;

/** Lê a entrada padrão com limite de tamanho e de tempo. null = passou do limite. */
function readStdin(maxBytes = 64 * 1024, timeoutMs = 1_000): Promise<string | null> {
  return new Promise((resolve) => {
    if (process.stdin.isTTY) return resolve("");
    let data = "";
    let tooBig = false;
    const done = () => {
      clearTimeout(timer);
      process.stdin.pause();
      resolve(tooBig ? null : data);
    };
    const timer = setTimeout(done, timeoutMs);
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk: string) => {
      data += chunk;
      if (data.length > maxBytes) {
        data = "";
        tooBig = true;
        done();
      }
    });
    process.stdin.on("end", done);
    process.stdin.on("error", done);
  });
}

async function main(): Promise<void> {
  const event = (process.argv[2] ?? "").toLowerCase();
  const agent = parseHookAgent(process.argv[3]);
  const isEditEvent = event === "approve" || event === "candidate";
  const raw = await readStdin(isEditEvent ? MAX_EDIT_EVENT_CHARS : undefined);
  let payload: unknown = {};
  try {
    payload = raw ? JSON.parse(raw) : {};
  } catch {
    payload = {};
  }
  if ((event === "candidate" && agent === "agy") || (event === "prompt" && agent === "gemini")) {
    // agy: roda antes de TODA ferramenta, então o git tem só 250 ms.
    const inTermpad = buildHookRequest(process.env, "permission", agent) !== null;
    const built = inTermpad && agent === "agy" ? await diffForPayload(payload, agent, 250) : null;
    // Evento grande demais: sem a ferramenta, o cartão sairia em branco; a pergunta fica no terminal.
    const req = raw === null ? null : buildAgentPromptRequest(process.env, payload, agent, built);
    if (req) {
      try {
        // O agy espera o PreToolUse antes de cada ferramenta: no máximo 800 ms, e nunca decide.
        await fetch(req.url, { method: "POST", headers: req.headers, body: req.body, signal: AbortSignal.timeout(800) });
      } catch {
        // termpad fora do ar: o agente segue normalmente e a pergunta fica no terminal.
      }
    }
    // `{}` = "não decido" (agy: segue a própria política; Gemini: só observa).
    await new Promise<void>((resolve) => process.stdout.write("{}\n", () => resolve()));
    return;
  }
  if (event === "start" || (event === "remind" && agent === "agy")) {
    // O UserPromptSubmit segura o seu pedido até o hook sair: no máximo 1 s.
    const out = await start(payload, agent, agent === "agy" ? 800 : 1_000);
    // agy: roda antes de cada chamada ao modelo; `{}` = nada a acrescentar.
    if (out || agent === "agy") await new Promise<void>((resolve) => process.stdout.write(`${out || "{}"}\n`, () => resolve()));
    if (out) await start(payload, agent, 500, true); // entregue: não repete nesta conversa
    return;
  }
  if (event === "approve") {
    // Evento grande demais ou ilegível: nada de cartão em branco com "Permitir"; só avisa, e a
    // pergunta normal fica no terminal.
    const readable = raw !== null && typeof payload === "object" && payload !== null && "tool_name" in payload;
    const inTermpad = readable && buildApprovalRequest(process.env, {}, agent) !== null;
    const approval = inTermpad ? buildApprovalRequest(process.env, payload, agent, await diffForPayload(payload, agent)) : null;
    if (approval) {
      const out = await askApproval(approval);
      // No macOS a escrita num pipe é assíncrona: espera sair antes do process.exit.
      if (out) await new Promise<void>((resolve) => process.stdout.write(out + "\n", () => resolve()));
      if (out !== null) return;
      // termpad antigo (sem /api/approval): só avisa, como antes.
    }
  }
  const kind = classifyHookEvent(event, payload);
  if (!kind) return;
  const req = buildHookRequest(process.env, kind, agent);
  if (!req) return;
  try {
    await fetch(req.url, { method: "POST", headers: req.headers, body: req.body, signal: AbortSignal.timeout(2_000) });
  } catch {
    // termpad fora do ar ou reiniciado: o aviso se perde, a IA segue normalmente.
  }
}

export function isSameEntryPath(
  selfPath: string,
  argv1: string | undefined,
  platform: NodeJS.Platform = process.platform,
): boolean {
  if (!argv1) return false;
  if (argv1 === selfPath) return true;
  if (platform === "win32") {
    return win32.resolve(argv1).toLowerCase() === win32.resolve(selfPath).toLowerCase();
  }
  return resolve(argv1) === resolve(selfPath);
}

if (isSameEntryPath(fileURLToPath(import.meta.url), process.argv[1])) {
  main().finally(() => process.exit(0));
}
