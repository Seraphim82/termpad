// @ts-check
/**
 * Painel de portas (TermPad 2.0, item 6): lógica pura, testada no Node. A tela fica em app.js.
 */

/**
 * @typedef {{ id: string, port: number, command: string, project: string | null, reach: "loopback" | "network" | "other",
 *   share: { url: string, expiresAt: number } | null, published: { url: string, funnel: boolean } | null }} PortRow
 */

/**
 * Projetos (pasta dentro da raiz de arquivos) e o que você liberou primeiro; o resto (AirPlay,
 * Adobe...) fica recolhido.
 * @param {PortRow[]} rows
 */
export function groupPorts(rows) {
  /** @type {PortRow[]} */ const projects = [];
  /** @type {PortRow[]} */ const others = [];
  for (const r of rows ?? []) (r.project || r.share ? projects : others).push(r);
  return { projects, others };
}

/** Só aceita endereço do Tailscale vindo do Mac. @param {string} raw @returns {string | null} */
function tailnetUrl(raw) {
  try {
    const u = new URL(raw);
    const ok = (u.protocol === "https:" || u.protocol === "http:") && u.hostname.endsWith(".ts.net") && !u.username && !u.password;
    return ok ? u.toString() : null;
  } catch {
    return null;
  }
}

/**
 * Endereço do botão Abrir; null = o iPad não alcança (ainda).
 * Porta aberta na rede: mesmo host por onde o iPad chegou no termpad.
 * @param {PortRow} row @param {string} hostname
 * @returns {string | null}
 */
export function portLink(row, hostname) {
  if (row.share) return tailnetUrl(row.share.url);
  if (row.published) return tailnetUrl(row.published.url);
  if (row.reach !== "network" || !hostname || !Number.isInteger(row.port) || row.port < 1 || row.port > 65535) return null;
  return `http://${hostname}:${row.port}/`;
}

/** "7 h 59 min" ou "12 min" (arredonda para cima; nunca negativo). @param {number} ms */
export function formatLeft(ms) {
  const min = Math.max(0, Math.ceil(ms / 60_000));
  const h = Math.floor(min / 60);
  return h > 0 ? `${h} h ${min % 60} min` : `${min} min`;
}

/** Segunda linha de cada porta. @param {PortRow} row @param {number} now */
export function portDetail(row, now) {
  const where = row.project ? `~/${row.project} · ` : "";
  if (row.share) return `${where}liberada no Tailscale por mais ${formatLeft(row.share.expiresAt - now)}`;
  if (row.published?.funnel) return `${where}PÚBLICA NA INTERNET (Tailscale Funnel ligado por você)`;
  if (row.published) return `${where}já publicada no Tailscale por você`;
  if (row.reach === "network") return `${where}aberta na rede`;
  if (row.reach === "loopback") return `${where}só neste Mac`;
  return `${where}aberta só em outro endereço de rede`;
}

/** Aviso do primeiro toque. @param {number} port */
export function shareNotice(port) {
  return `A porta ${port} vai ficar visível para todo aparelho com acesso a este Mac no seu Tailscale, sem o token do termpad, por até 8 h. Nunca vai para a internet. Toque de novo para confirmar.`;
}

const MESSAGES = /** @type {Record<string, string>} */ ({
  ports_unavailable: "O painel de portas só funciona com o termpad rodando no macOS.",
  ports_failed: "Não deu para listar as portas do Mac. Tente atualizar.",
  invalid_request: "Pedido inválido. Atualize a lista.",
  port_changed: "O programa dessa porta mudou (ou há mais de um). Nada foi liberado; confira a lista.",
  own_port: "Essa porta é do próprio termpad.",
  unknown_process: "Não deu para identificar o programa dessa porta. Nada foi liberado.",
  share_not_needed: "Essa porta não precisa (ou não pode) ser liberada: ela não está só neste Mac.",
  share_busy: "Essa porta já está sendo liberada ou fechada. Atualize a lista.",
  too_many_shares: "Limite de 5 portas liberadas ao mesmo tempo. Feche uma antes.",
  funnel_on: "O Funnel (internet pública) está ligado nessa porta. Nada foi liberado.",
  port_taken: "Você já tem uma regra do Tailscale com esse número de porta. Nada foi alterado.",
  not_http: "Essa porta não respondeu como página web (HTTP). Nada foi liberado.",
  tailscale_unavailable: "O Tailscale do Mac não respondeu. Nada foi liberado.",
  serve_disabled: "O HTTPS/Serve está desligado na sua conta do Tailscale. Ligue com `npm run setup` no Mac.",
  serve_denied: "O Tailscale desta máquina não aceita ordens da sua conta. Rode nela, uma vez: sudo tailscale set --operator=$USER",
  share_failed: "O Tailscale não conseguiu liberar a porta.",
  unshare_failed: "Não deu para confirmar que a porta fechou. Atualize a lista e tente de novo.",
  not_shared: "Essa porta já não estava liberada.",
  internal_error: "Erro no termpad do Mac.",
});

/** @param {number} status @param {unknown} [code] */
export function portsErrorMessage(status, code) {
  if (status === 401) return "Token recusado.";
  if (typeof code === "string" && Object.hasOwn(MESSAGES, code)) return MESSAGES[code];
  if (status === 404) return "O Mac está com uma versão antiga do termpad. Rode `npm run update`.";
  return status === 429 ? "Muitas tentativas. Espere um pouco." : `Erro ${status}.`;
}
