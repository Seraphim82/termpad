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

/**
 * Próxima posição de saída que o app guarda (item 3: reconexão sem perda). O Mac manda `n` em
 * cada `{ t: "o" }`; Mac antigo não manda, e aí não há o que pedir na volta (null).
 * @param {unknown} msg mensagem { t: "o", ... } recebida do Mac
 * @returns {number | null}
 */
export function outputSeq(msg) {
  const n = msg && typeof msg === "object" ? /** @type {{ n?: unknown }} */ (msg).n : undefined;
  return typeof n === "number" && Number.isSafeInteger(n) && n >= 0 ? n : null;
}

/**
 * O servidor foi atualizado com esta página aberta? Devolve a versão dele, ou null: mesma versão, mensagem
 * inválida, ou versão que a pessoa já dispensou no ×.
 * @param {unknown} msg mensagem { t: "pv", v } @param {string} page versão desta página @param {string | null} dismissed
 * @returns {string | null}
 */
export function newPageVersion(msg, page, dismissed) {
  const v = msg && typeof msg === "object" ? /** @type {{ v?: unknown }} */ (msg).v : null;
  if (typeof v !== "string" || !/^[a-z0-9]{1,16}$/.test(v)) return null;
  return v === page || v === dismissed ? null : v;
}

/**
 * O que fazer com a tela ao (re)conectar, conforme o `{ t: "s" }` do Mac.
 * - r: "resume" para a mesma sessão pedida: o app já tem tudo até `from`; NÃO apaga a tela,
 *   só continua (sem piscar, sem duplicar).
 * - qualquer outra coisa (conexão nova, Mac antigo, sessão perdida, buraco): apaga e recebe
 *   o histórico, como sempre foi.
 * - r: "gap": além disso, avisa que parte da saída se perdeu, em vez de fingir que está tudo lá.
 * @param {unknown} msg mensagem { t: "s", ... } recebida do Mac
 * @param {string | null} requestedId sessão que o app pediu nesta conexão
 * @returns {{ reset: boolean, notice: string | null }}
 */
export function resumeStart(msg, requestedId) {
  const m = msg && typeof msg === "object" ? /** @type {{ id?: unknown, r?: unknown, gap?: unknown, lost?: unknown }} */ (msg) : {};
  if (m.r === "resume" && m.lost !== true && typeof m.id === "string" && m.id === requestedId) {
    return { reset: false, notice: null };
  }
  if (m.r === "gap" && m.lost !== true) {
    const gap = typeof m.gap === "number" && Number.isSafeInteger(m.gap) && m.gap > 0 ? m.gap : 0;
    const size = gap > 0 ? ` (${gap.toLocaleString("pt-BR")} caracteres)` : "";
    return {
      reset: true,
      notice:
        `\x1b[33m[Parte da saída se perdeu${size}: o terminal escreveu mais do que o Mac guarda ` +
        "enquanto o iPad estava desconectado. Abaixo, o que sobrou.]\x1b[0m\r\n",
    };
  }
  return { reset: true, notice: null };
}
