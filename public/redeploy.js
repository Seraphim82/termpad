// @ts-check
/**
 * Reinstalar o app do iPad a partir da página (item 17). Com a assinatura vencida o app nem abre,
 * então o pedido precisa poder sair do Safari. Só textos e regras; a tela fica em app.js.
 */

export const REDEPLOY_PROMPT =
  "Reinstalar o app no iPad? O Mac compila e instala; se o app estiver aberto, ele fecha. Deixe o iPad desbloqueado e no mesmo Wi-Fi do Mac.";
export const REDEPLOY_POLL_MS = 5_000;
/** Mais que o limite de cada etapa no Mac: depois disso, a página para de perguntar. */
export const REDEPLOY_GIVE_UP_MS = 15 * 60_000;

/** Resposta ao pedido (0 = sem resposta). @param {number} status @param {unknown} [body] */
export function redeployStartMessage(status, body) {
  const wait = Number(/** @type {{ retryAfterSec?: unknown } | null | undefined} */ (body)?.retryAfterSec);
  if (status === 202) return "O Mac começou. Leva de 1 a 2 minutos…";
  if (status === 409) return "Uma reinstalação já está em andamento…";
  if (status === 429) return `Aguarde ${wait > 0 ? `${Math.ceil(wait)} s` : "um pouco"} e tente de novo.`;
  // "\u004dac" = "Mac": no Linux o servidor troca essa palavra por "servidor" nos textos (applyHostName),
  // e aqui a frase é justamente sobre o Mac.
  if (status === 503) return "Este servidor não reinstala o app: isso só funciona no \u004dac com Xcode.";
  if (status === 401) return "O Mac recusou o acesso. Escaneie o QR de novo.";
  return "Não consegui pedir ao Mac. Confira a conexão e tente de novo.";
}

/** Já terminou? null = ainda em andamento. @param {any} st resposta de /api/redeploy/status @returns {{ ok: boolean, text: string } | null} */
export function redeployDone(st) {
  const message = typeof st?.message === "string" ? st.message.trim() : "";
  if (st?.state === "succeeded") return { ok: true, text: message || "App reinstalado." };
  if (st?.state === "failed") return { ok: false, text: `Falhou: ${message || "veja ~/.termpad/deploy.log no Mac."}` };
  return null;
}
