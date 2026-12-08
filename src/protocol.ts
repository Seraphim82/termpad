/**
 * Protocolo entre o navegador (iPad) e o servidor (Mac), em JSON pelo WebSocket.
 *
 * Cliente → servidor:
 *   { t: "i", d: "ls\r" }              teclas digitadas
 *   { t: "r", cols: 120, rows: 40 }    tamanho da tela mudou
 *   { t: "v", visible: false }         o termpad saiu da tela (outro app, iPad bloqueado) ou voltou
 *
 * Servidor → cliente:
 *   { t: "s", id: "<uuid>", name: "zsh 1" }  id e nome da sessão (para reconectar e exibir aba)
 *   { t: "s", id, name, lost: true }         o iPad pediu uma sessão que não existe mais no Mac;
 *                                            esta é nova (o app avisa em vez de trocar calado)
 *   { t: "o", d: "..." }                     saída do terminal
 *   { t: "x", code: 0 }                      o shell terminou
 *   { t: "n", kind: "stop", agent: "codex" } aviso da IA nesta aba (stop | permission | waiting;
 *                                            agent: claude | codex, ausente = claude)
 */

import type { NotifyAgent, NotifyKind } from "./notify.ts";

export type ClientMessage =
  | { t: "i"; d: string }
  | { t: "r"; cols: number; rows: number }
  | { t: "v"; visible: boolean };

export type ServerMessage =
  | { t: "s"; id: string; name: string; lost?: true }
  | { t: "o"; d: string }
  | { t: "x"; code: number }
  | { t: "n"; kind: NotifyKind; agent?: NotifyAgent };

/** Limites de tamanho de tela aceitos (evita valores absurdos que travem o pty). */
export const MIN_DIM = 2;
export const MAX_DIM = 1000;

/** Uma colagem enorme é aceita, mas não infinita. */
export const MAX_INPUT_CHARS = 1_000_000;

function isDim(n: unknown): n is number {
  return typeof n === "number" && Number.isInteger(n) && n >= MIN_DIM && n <= MAX_DIM;
}

/**
 * Valida uma mensagem do cliente. Retorna `null` se for inválida
 * (a mensagem é ignorada, a conexão continua).
 */
export function parseClientMessage(raw: string): ClientMessage | null {
  let msg: unknown;
  try {
    msg = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof msg !== "object" || msg === null) return null;
  const m = msg as Record<string, unknown>;

  if (m.t === "i" && typeof m.d === "string" && m.d.length <= MAX_INPUT_CHARS) {
    return { t: "i", d: m.d };
  }
  if (m.t === "r" && isDim(m.cols) && isDim(m.rows)) {
    return { t: "r", cols: m.cols, rows: m.rows };
  }
  if (m.t === "v" && typeof m.visible === "boolean") {
    return { t: "v", visible: m.visible };
  }
  return null;
}

/** Converte números vindos da URL em dimensão válida, ou usa o padrão. */
export function clampDim(value: string | null, fallback: number): number {
  const n = Number(value);
  return isDim(n) ? n : fallback;
}

export function encode(msg: ServerMessage): string {
  return JSON.stringify(msg);
}
