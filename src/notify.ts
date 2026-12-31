/**
 * Avisos do Claude Code e do Codex para o iPad ("terminou", "pede aprovação", "esperando você").
 *
 * Fluxo: o hook (src/claude-hook.ts, o mesmo para os dois) roda dentro de um shell do termpad e chama
 * `POST /api/notify` com o tipo do aviso. O servidor entrega o aviso à aba aberta no iPad e,
 * quando o iPad não está olhando, manda um push pelo ntfy (app gratuito no iPad).
 *
 * Privacidade: o push leva SÓ textos fixos daqui. Nada do que a IA escreveu, nenhum
 * comando, caminho, nome de projeto ou de aba sai do Mac. O canal do ntfy é um nome
 * aleatório guardado em ~/.termpad/ntfy-topic (0600) e nunca vai para logs.
 */
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

/** "error" (a IA parou com erro) só nasce no servidor, pelo estado que o agy informa: hook nenhum manda. */
export type NotifyKind = "stop" | "error" | "permission" | "waiting";

/** Avisos que um hook pode pedir. */
export const NOTIFY_KINDS: readonly Exclude<NotifyKind, "error">[] = ["stop", "permission", "waiting"];

/**
 * O que o hook pode mandar a `POST /api/notify`: os avisos e "start" (item 9, `UserPromptSubmit`:
 * você mandou um pedido à IA). "start" só muda o painel dos agentes: nunca vira aviso nem push.
 */
export type HookKind = Exclude<NotifyKind, "error"> | "start";

export const HOOK_KINDS: readonly HookKind[] = [...NOTIFY_KINDS, "start"];

/**
 * Qual IA mandou o aviso (lista fechada: o nome só sai do Mac como um destes textos fixos).
 * agy e Gemini (item 2, fases B e C) só entram pelos pedidos de aprovação respondidos com tecla.
 */
export type NotifyAgent = "claude" | "codex" | "agy" | "gemini";

export const NOTIFY_AGENTS: readonly NotifyAgent[] = ["claude", "codex", "agy", "gemini"];

/** Nome mostrado nos avisos. */
export const AGENT_LABEL: Readonly<Record<NotifyAgent, string>> = { claude: "Claude", codex: "Codex", agy: "agy", gemini: "Gemini" };

type FixedText = { title: string; message: string; priority: number; tags: string[] };

function textsFor(agent: NotifyAgent): Readonly<Record<NotifyKind, FixedText>> {
  const who = AGENT_LABEL[agent];
  return {
    stop: { title: who, message: "Terminou a tarefa.", priority: 3, tags: ["white_check_mark"] },
    error: { title: who, message: "Parou com um erro.", priority: 4, tags: ["x"] },
    permission: { title: who, message: "Precisa da sua aprovação.", priority: 4, tags: ["warning"] },
    waiting: { title: who, message: "Está esperando você.", priority: 3, tags: ["hourglass"] },
  };
}

const TEXTS: Readonly<Record<NotifyAgent, Readonly<Record<NotifyKind, FixedText>>>> = {
  claude: textsFor("claude"),
  codex: textsFor("codex"),
  agy: textsFor("agy"),
  gemini: textsFor("gemini"),
};

/** Textos fixos de cada aviso do Claude (os únicos que saem do Mac). */
export const NOTIFY_TEXT = TEXTS.claude;

/** Texto fixo de um aviso para a IA que o mandou. */
export function notifyText(kind: NotifyKind, agent: NotifyAgent = "claude"): FixedText {
  return (TEXTS[agent] ?? TEXTS.claude)[kind];
}

/**
 * Nome do sistema no título dos avisos, para saber de qual computador vieram. Só o sistema: o nome da
 * máquina não sai dela. (Era emoji até a 2.5; no tamanho da notificação a janela do Windows não se reconhecia.)
 */
export function systemMark(platform: NodeJS.Platform = process.platform): string {
  return platform === "darwin" ? "Mac" : platform === "linux" ? "Linux" : platform === "win32" ? "Windows" : "";
}

/** "Codex" ou "Linux · Codex": o iPad mostra o título em negrito, então ele leva onde e quem. */
export function markedTitle(title: string, mark = ""): string {
  return mark ? `${mark} · ${title}` : title;
}

const SESSION_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * Valida o corpo de `POST /api/notify`. null = inválido (400).
 * `agent` é opcional (hooks antigos do Claude não mandam): ausente = "claude".
 */
export function parseNotifyRequest(
  body: unknown,
): { kind: HookKind; session: string | null; agent: NotifyAgent; run?: string; told?: true } | null {
  if (typeof body !== "object" || body === null) return null;
  const b = body as Record<string, unknown>;
  if (typeof b.kind !== "string" || !(HOOK_KINDS as readonly string[]).includes(b.kind)) return null;
  let session: string | null = null;
  if (b.session !== undefined && b.session !== null && b.session !== "") {
    if (typeof b.session !== "string" || !SESSION_ID_RE.test(b.session)) return null;
    session = b.session;
  }
  let agent: NotifyAgent = "claude";
  if (b.agent !== undefined) {
    if (typeof b.agent !== "string" || !(NOTIFY_AGENTS as readonly string[]).includes(b.agent)) return null;
    agent = b.agent as NotifyAgent;
  }
  // Conversa da IA, só como código: serve para lembrar das telas marcadas uma vez em cada uma.
  const run = typeof b.run === "string" && /^[0-9a-f]{16}$/.test(b.run) ? b.run : undefined;
  return { kind: b.kind as HookKind, session, agent, ...(run ? { run } : {}), ...(run && b.told === true ? { told: true as const } : {}) };
}

/**
 * Decide se vale mandar push. "terminou" só quando ninguém está com a aba aberta (com o
 * termpad na frente, o aviso aparece dentro do app). Aprovação e espera sempre vão: são
 * as que travam o trabalho se você não vir.
 */
export function shouldPush(kind: NotifyKind, viewersOfSession: number): boolean {
  if (kind === "stop" || kind === "error") return viewersOfSession === 0;
  return true;
}

/**
 * Pedidos de aprovação seguidos são normais (aprovou um comando, vem outro em 3 s): cada um
 * precisa chegar. Este intervalo só segura a duplicata do MESMO pedido (o hook disparando 2x).
 */
export const PERMISSION_REPEAT_MS = 1_500;

/**
 * Limite anti-spam: o mesmo aviso da mesma aba no máximo 1x a cada `perKeyMs` (ou o intervalo
 * passado em `allow`), e um teto por minuto.
 */
export function createNotifyThrottle(opts: { perKeyMs?: number; maxPerMinute?: number; now?: () => number } = {}) {
  const perKeyMs = opts.perKeyMs ?? 10_000;
  const maxPerMinute = opts.maxPerMinute ?? 20;
  const now = opts.now ?? (() => Date.now());
  const lastByKey = new Map<string, number>();
  let recent: number[] = [];
  return {
    allow(key: string, windowMs: number = perKeyMs): boolean {
      const t = now();
      recent = recent.filter((x) => t - x < 60_000);
      const last = lastByKey.get(key);
      if (last !== undefined && t - last < windowMs) return false;
      if (recent.length >= maxPerMinute) return false;
      lastByKey.set(key, t);
      if (lastByKey.size > 500) lastByKey.delete(lastByKey.keys().next().value as string);
      recent.push(t);
      return true;
    },
  };
}

const TOPIC_RE = /^[A-Za-z0-9_-]{20,64}$/;

/** Alfabeto sem caracteres que se confundem ao digitar no iPad (sem 0/o, 1/l/i). */
const TOPIC_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";

/**
 * Canal novo e fácil de digitar: `termpad-xxxx-xxxx-xxxx-xxxx` (16 símbolos de 31 ≈ 79 bits,
 * impossível de adivinhar). Quem souber o nome só vê "Claude terminou", nada além.
 */
export function generateNtfyTopic(bytes: Buffer = randomBytes(16)): string {
  const chars = [...bytes.subarray(0, 16)].map((b) => TOPIC_ALPHABET[b % TOPIC_ALPHABET.length]);
  const groups = [0, 4, 8, 12].map((i) => chars.slice(i, i + 4).join(""));
  return `termpad-${groups.join("-")}`;
}

/** Lê o canal do ntfy; null se não existe ou é inválido (avisos por push desligados). */
export function loadNtfyTopic(file: string): string | null {
  try {
    if (!existsSync(file)) return null;
    const t = readFileSync(file, "utf8").trim();
    return TOPIC_RE.test(t) ? t : null;
  } catch {
    return null;
  }
}

/** Cria (ou reaproveita) o canal aleatório do ntfy em `file`, com permissão 0600. */
export function createNtfyTopic(file: string): string {
  const existing = loadNtfyTopic(file);
  if (existing) return existing;
  const topic = generateNtfyTopic();
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  writeFileSync(file, topic + "\n", { mode: 0o600 });
  chmodSync(file, 0o600);
  return topic;
}

/**
 * Servidor ntfy (padrão https://ntfy.sh; TERMPAD_NTFY_URL troca por um servidor próprio).
 * Só HTTPS, ou HTTP para endereços que não saem do Mac/tailnet. null = configuração inválida.
 */
export function ntfyServer(env: Record<string, string | undefined>): string | null {
  const raw = env.TERMPAD_NTFY_URL?.trim() || "https://ntfy.sh";
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.username || u.password || u.search || u.hash) return null;
  const host = u.hostname.toLowerCase();
  const privateHost =
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "[::1]" ||
    host.endsWith(".ts.net") ||
    /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3}$/.test(host);
  if (u.protocol !== "https:" && !(u.protocol === "http:" && privateHost)) return null;
  return u.toString().replace(/\/+$/, "");
}

/** Texto do push de teste (`npm run notify:setup` e `npm run notify:test`). */
export const NOTIFY_TEST_TEXT = {
  title: "termpad",
  message: "Avisos do termpad ligados. Você vai receber quando o agy, o Claude ou o Codex terminar ou pedir aprovação.",
  priority: 3,
  tags: ["bell"],
} as const;

type NtfyText = { title: string; message: string; priority: number; tags: readonly string[] };

/** Monta a publicação JSON do ntfy (POST na raiz do servidor; o canal vai no corpo, não na URL). */
export function buildNtfyPublish(
  server: string,
  topic: string,
  kindOrText: NotifyKind | NtfyText,
  agent: NotifyAgent = "claude",
  mark = "",
): { url: string; body: string } {
  const t = typeof kindOrText === "string" ? notifyText(kindOrText, agent) : kindOrText;
  return {
    url: `${server}/`,
    body: JSON.stringify({ topic, title: markedTitle(t.title, mark), message: t.message, priority: t.priority, tags: [...t.tags] }),
  };
}

/** Publica no ntfy. Nunca lança: devolve "sent" ou "failed" (com motivo sem o canal). */
export async function sendNtfy(opts: {
  server: string;
  topic: string;
  text: NotifyKind | NtfyText;
  agent?: NotifyAgent;
  mark?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}): Promise<{ result: "sent" | "failed"; reason?: string }> {
  const { url, body } = buildNtfyPublish(opts.server, opts.topic, opts.text, opts.agent, opts.mark);
  try {
    const res = await (opts.fetchImpl ?? fetch)(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
      signal: AbortSignal.timeout(opts.timeoutMs ?? 5_000),
    });
    // Nunca devolve o canal nem o corpo: só o status.
    return res.ok ? { result: "sent" } : { result: "failed", reason: `ntfy respondeu ${res.status}` };
  } catch {
    return { result: "failed", reason: "não foi possível falar com o servidor ntfy" };
  }
}

export type PushResult = "sent" | "disabled" | "failed";

/** Cria a função que manda o push. Lê o canal a cada envio (ativar/desativar não exige reinício). */
export function createNtfyNotifier(opts: {
  topicFile: string;
  mark?: string;
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  onError?: (message: string) => void;
}): (kind: NotifyKind, agent?: NotifyAgent) => Promise<PushResult> {
  return async (kind, agent = "claude") => {
    const topic = loadNtfyTopic(opts.topicFile);
    if (!topic) return "disabled";
    const server = ntfyServer(opts.env ?? process.env);
    if (!server) {
      opts.onError?.("TERMPAD_NTFY_URL inválida (use https://...); push não enviado.");
      return "failed";
    }
    const r = await sendNtfy({ server, topic, text: kind, agent, mark: opts.mark, fetchImpl: opts.fetchImpl, timeoutMs: opts.timeoutMs });
    if (r.result === "failed") opts.onError?.(`${r.reason}; push não entregue.`);
    return r.result;
  };
}
