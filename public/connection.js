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
