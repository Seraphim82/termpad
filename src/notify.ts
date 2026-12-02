/**
 * Avisos do Claude Code para o iPad ("terminou", "pede aprovação", "esperando você").
 *
 * Fluxo: o hook do Claude Code (src/claude-hook.ts) roda dentro de um shell do termpad e chama
 * `POST /api/notify` com o tipo do aviso. O servidor entrega o aviso à aba aberta no iPad e,
 * quando o iPad não está olhando, manda um push pelo ntfy (app gratuito no iPad).
 *
 * Privacidade: o push leva SÓ textos fixos daqui. Nada do que o Claude escreveu, nenhum
 * comando, caminho, nome de projeto ou de aba sai do Mac. O canal do ntfy é um nome
 * aleatório guardado em ~/.termpad/ntfy-topic (0600) e nunca vai para logs.
 */
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export type NotifyKind = "stop" | "permission" | "waiting";

export const NOTIFY_KINDS: readonly NotifyKind[] = ["stop", "permission", "waiting"];

/** Textos fixos de cada aviso (os únicos que saem do Mac). */
export const NOTIFY_TEXT: Readonly<
  Record<NotifyKind, { title: string; message: string; priority: number; tags: string[] }>
> = {
  stop: { title: "termpad", message: "Claude terminou uma tarefa.", priority: 3, tags: ["white_check_mark"] },
  permission: { title: "termpad", message: "Claude precisa da sua aprovação.", priority: 4, tags: ["warning"] },
  waiting: { title: "termpad", message: "Claude está esperando você.", priority: 3, tags: ["hourglass"] },
};

const SESSION_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Valida o corpo de `POST /api/notify`. null = inválido (400). */
export function parseNotifyRequest(body: unknown): { kind: NotifyKind; session: string | null } | null {
  if (typeof body !== "object" || body === null) return null;
  const b = body as Record<string, unknown>;
  if (typeof b.kind !== "string" || !(NOTIFY_KINDS as readonly string[]).includes(b.kind)) return null;
  let session: string | null = null;
  if (b.session !== undefined && b.session !== null && b.session !== "") {
    if (typeof b.session !== "string" || !SESSION_ID_RE.test(b.session)) return null;
    session = b.session;
  }
  return { kind: b.kind as NotifyKind, session };
}

/**
 * Decide se vale mandar push. "terminou" só quando ninguém está com a aba aberta (com o
 * termpad na frente, o aviso aparece dentro do app). Aprovação e espera sempre vão: são
 * as que travam o trabalho se você não vir.
 */
export function shouldPush(kind: NotifyKind, viewersOfSession: number): boolean {
  if (kind === "stop") return viewersOfSession === 0;
  return true;
}

/** Limite anti-spam: o mesmo aviso da mesma aba no máximo 1x a cada `perKeyMs`, e um teto por minuto. */
export function createNotifyThrottle(opts: { perKeyMs?: number; maxPerMinute?: number; now?: () => number } = {}) {
  const perKeyMs = opts.perKeyMs ?? 10_000;
  const maxPerMinute = opts.maxPerMinute ?? 20;
  const now = opts.now ?? (() => Date.now());
  const lastByKey = new Map<string, number>();
  let recent: number[] = [];
  return {
    allow(key: string): boolean {
      const t = now();
      recent = recent.filter((x) => t - x < 60_000);
      const last = lastByKey.get(key);
      if (last !== undefined && t - last < perKeyMs) return false;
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
  message: "Avisos do termpad ligados. Você vai receber quando o Claude terminar ou pedir aprovação.",
  priority: 3,
  tags: ["bell"],
} as const;

type NtfyText = { title: string; message: string; priority: number; tags: readonly string[] };

/** Monta a publicação JSON do ntfy (POST na raiz do servidor; o canal vai no corpo, não na URL). */
export function buildNtfyPublish(
  server: string,
  topic: string,
  kindOrText: NotifyKind | NtfyText,
): { url: string; body: string } {
  const t = typeof kindOrText === "string" ? NOTIFY_TEXT[kindOrText] : kindOrText;
  return {
    url: `${server}/`,
    body: JSON.stringify({ topic, title: t.title, message: t.message, priority: t.priority, tags: [...t.tags] }),
  };
}

/** Publica no ntfy. Nunca lança: devolve "sent" ou "failed" (com motivo sem o canal). */
export async function sendNtfy(opts: {
  server: string;
  topic: string;
  text: NotifyKind | NtfyText;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}): Promise<{ result: "sent" | "failed"; reason?: string }> {
  const { url, body } = buildNtfyPublish(opts.server, opts.topic, opts.text);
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
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  onError?: (message: string) => void;
}): (kind: NotifyKind) => Promise<PushResult> {
  return async (kind) => {
    const topic = loadNtfyTopic(opts.topicFile);
    if (!topic) return "disabled";
    const server = ntfyServer(opts.env ?? process.env);
    if (!server) {
      opts.onError?.("TERMPAD_NTFY_URL inválida (use https://...); push não enviado.");
      return "failed";
    }
    const r = await sendNtfy({ server, topic, text: kind, fetchImpl: opts.fetchImpl, timeoutMs: opts.timeoutMs });
    if (r.result === "failed") opts.onError?.(`${r.reason}; push não entregue.`);
    return r.result;
  };
}
