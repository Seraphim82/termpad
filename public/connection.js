// @ts-check
/**
 * Indicador de conexão com o Mac (luz ao lado da lupa). Lógica pura, testada em
 * test/connection.test.ts. O estado vira classe CSS, então só devolve valores conhecidos.
 */

/**
 * @typedef {"online" | "connecting" | "offline"} ConnState
 * @param {{ readyState: number | null | undefined, browserOnline: boolean }} input
 *   readyState do WebSocket da aba ativa (0 abrindo, 1 aberto, 2/3 fechado, null sem socket)
 * @returns {{ state: ConnState, text: string, title: string }}
 */
export function describeConnection({ readyState, browserOnline }) {
  if (!browserOnline) {
    return { state: "offline", text: "offline", title: "iPad sem internet. O terminal volta sozinho quando a rede voltar." };
  }
  if (readyState === 1) {
    return { state: "online", text: "online", title: "Mac conectado" };
  }
  if (readyState === 0) {
    return { state: "connecting", text: "conectando", title: "Conectando ao Mac…" };
  }
  return {
    state: "offline",
    text: "offline",
    title: "Mac desligado, dormindo ou sem resposta. Tentando reconectar (toque para tentar já).",
  };
}

/** Depois de quanto tempo sem falar com o Mac a mensagem passa a explicar o que conferir. */
export const UNREACHABLE_HINT_MS = 30_000;

/**
 * Texto da barra de status enquanto tenta reconectar.
 * Nos primeiros segundos é só "reconectando" (Wi-Fi piscou, Mac reiniciando o serviço).
 * Passado UNREACHABLE_HINT_MS, explica as causas comuns: Mac dormindo/sem sessão aberta
 * e, principalmente, o Tailscale desligado no Mac ou no iPad (ele não liga sozinho por padrão).
 * @param {{ waitMs: number, offlineForMs: number }} input
 * @returns {string}
 */
export function reconnectMessage({ waitMs, offlineForMs }) {
  const secs = Number.isFinite(waitMs) ? Math.max(1, Math.round(waitMs / 1000)) : 1;
  if (!(offlineForMs >= UNREACHABLE_HINT_MS)) {
    return `desconectado, reconectando em ${secs}s… (toque para já)`;
  }
  const mins = Math.floor(offlineForMs / 60_000);
  const since = mins >= 1 ? `há ${mins} min` : "há mais de 30 s";
  return (
    `Não consigo falar com o Mac ${since}. Confira: Tailscale ligado no Mac e no iPad, ` +
    `Mac ligado e com a sessão aberta (depois de reiniciar, entre com a senha). ` +
    `Tentando de novo em ${secs}s (toque para já).`
  );
}

/**
 * Aviso escrito no terminal quando o iPad pediu uma sessão que o Mac já não tem
 * (o servidor manda `lost: true`). Antes a troca acontecia calada e parecia que o
 * trabalho tinha sumido sem explicação.
 * @param {unknown} msg mensagem { t: "s", ... } recebida do Mac
 * @returns {string | null} texto com cores ANSI, ou null se não houve perda
 */
export function lostSessionNotice(msg) {
  if (!msg || typeof msg !== "object" || /** @type {{ lost?: unknown }} */ (msg).lost !== true) return null;
  return (
    "\x1b[33m[A sessão anterior não existe mais no Mac: ficou parada tempo demais sem o iPad " +
    "conectado, foi fechada ou o termpad foi reiniciado no Mac. Esta é uma sessão nova.]\x1b[0m\r\n"
  );
}
