/**
 * Hook do Claude Code que avisa o termpad (instalado por `npm run notify:setup`).
 *
 * Uso (o Claude Code chama sozinho): `node src/claude-hook.ts stop|notification`, com o
 * JSON do evento na entrada padrão.
 *
 * - Só funciona dentro de um shell do termpad (lá existem TERMPAD_NOTIFY_URL/KEY e
 *   TERMPAD_SESSION). Fora dele, sai em silêncio: o Claude no Terminal do Mac não é afetado.
 * - Do evento, só lê o TIPO (terminou / aprovação / esperando). O texto da mensagem, o
 *   transcript e qualquer outro dado do Claude nunca são enviados.
 * - Nunca trava nem quebra o Claude: tempo curto, sem saída na tela e sempre exit 0.
 */
import { fileURLToPath } from "node:url";
import type { NotifyKind } from "./notify.ts";

const SESSION_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Traduz o evento do Claude Code no tipo de aviso do termpad (null = não avisar). */
export function classifyHookEvent(event: string, payload: unknown): NotifyKind | null {
  if (event === "stop") return "stop";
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
  kind: NotifyKind,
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
  return {
    url: u.toString(),
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify(session && SESSION_ID_RE.test(session) ? { kind, session } : { kind }),
  };
}

/** Lê a entrada padrão com limite de tamanho e de tempo (o Claude manda um JSON pequeno). */
function readStdin(maxBytes = 64 * 1024, timeoutMs = 1_000): Promise<string> {
  return new Promise((resolve) => {
    if (process.stdin.isTTY) return resolve("");
    let data = "";
    const done = () => {
      clearTimeout(timer);
      process.stdin.pause();
      resolve(data);
    };
    const timer = setTimeout(done, timeoutMs);
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk: string) => {
      data += chunk;
      if (data.length > maxBytes) {
        data = "";
        done();
      }
    });
    process.stdin.on("end", done);
    process.stdin.on("error", done);
  });
}

async function main(): Promise<void> {
  const event = (process.argv[2] ?? "").toLowerCase();
  const raw = await readStdin();
  let payload: unknown = {};
  try {
    payload = raw ? JSON.parse(raw) : {};
  } catch {
    payload = {};
  }
  const kind = classifyHookEvent(event, payload);
  if (!kind) return;
  const req = buildHookRequest(process.env, kind);
  if (!req) return;
  try {
    await fetch(req.url, { method: "POST", headers: req.headers, body: req.body, signal: AbortSignal.timeout(2_000) });
  } catch {
    // termpad fora do ar ou reiniciado: o aviso se perde, o Claude segue normalmente.
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().finally(() => process.exit(0));
}
