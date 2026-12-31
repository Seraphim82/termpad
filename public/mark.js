// @ts-check
/** "Marcar na tela" (3.1): o que a página diz ao app do iPad e à pessoa. Lógica pura, testada no Node; a rede fica em app.js. */

export const MARK_MAX_BYTES = 15 * 1024 * 1024;

const ERRORS = /** @type {Record<string, string>} */ ({
  no_session: "A aba de onde você abriu este site foi fechada. Volte ao terminal, escolha outra aba e abra o site de novo pelo 🔌.",
  no_agent: "Não há uma IA aberta nessa aba, então nada foi enviado. Volte ao terminal, abra a IA e envie de novo.",
  question_open: "A IA está esperando uma resposta sua. Responda no terminal e envie de novo.",
  not_shown: "O pedido não apareceu na tela da IA, então não apertei Enter. Veja no terminal se ela está ocupada ou perguntando algo antes de enviar de novo.",
  busy: "Outro envio para essa aba ainda está em andamento. Espere um instante.",
  no_mark: "Essa marcação já saiu da lista.",
  mark_changed: "Essa marcação mudou desde que a lista abriu. Confira a tela de novo antes de decidir.",
  no_image: "A imagem não chegou ao computador. Tente de novo.",
  uploads_disabled: "O envio de arquivos está desligado neste computador.",
});

/** @param {number} status @param {unknown} [code] */
export function markError(status, code) {
  if (typeof code === "string" && Object.hasOwn(ERRORS, code)) return ERRORS[code];
  if (status === 401) return "O TermPad não aceitou a chave. Volte ao terminal e conecte de novo.";
  if (status === 404) return "Este computador está com uma versão antiga do TermPad. Atualize e envie de novo.";
  if (status === 413) return "A imagem ficou grande demais.";
  return status ? `Não deu para enviar (erro ${status}).` : "Sem conexão com o computador. A marcação continua aqui; tente de novo.";
}

/** @param {boolean} started @param {string} mode */
export function markDone(started, mode) {
  if (!started) return "O pedido foi para a aba, mas não apertei Enter. Volte ao terminal e confira.";
  return mode === "review" ? "Enviado. A IA vai dar a opinião dela no terminal." : "Enviado. A IA já começou.";
}

/** @param {number} bytes */
const hex = (bytes) => Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (b) => b.toString(16).padStart(2, "0")).join("");

/** @typedef {{ version: number, id: string, mode: string, note: string, page: string, at: number, approved: boolean }} MarkRow */

/** Só o que ainda espera a pessoa. @param {MarkRow[]} marks */
export function pendingMarks(marks) {
  return marks.filter((m) => !m.approved);
}

/** @param {MarkRow} m */
export function markTitle(m) {
  return `${m.mode === "review" ? "Revisão" : "Correção"} · ${m.note.replace(/\s+/g, " ").trim() || "só o desenho"}`;
}

/** Imagem JPEG vinda do app. @param {unknown} base64 @returns {Uint8Array<ArrayBuffer> | null} */
export function markImage(base64) {
  if (typeof base64 !== "string" || !base64 || base64.length > (MARK_MAX_BYTES * 4) / 3 + 4) return null;
  try {
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    return bytes[0] === 0xff && bytes[1] === 0xd8 ? bytes : null;
  } catch {
    return null;
  }
}

/**
 * Sobe a imagem e entrega o pedido. Nunca lança: o app mostra `message` e, sem `ok`, guarda a marcação.
 * Tentar de novo com a mesma imagem aproveita a que já subiu.
 * @param {(path: string, init: RequestInit) => Promise<Response>} request
 */
export function createMarkSender(request) {
  /** @type {{ image: unknown, filename: string, id: string, own: unknown } | null} */ let sent = null;
  /** @param {unknown} image @param {Record<string, unknown>} info @returns {Promise<{ ok: boolean, message: string }>} */
  return async (image, info) => {
    const bytes = markImage(image);
    if (!bytes) return { ok: false, message: "A imagem não pôde ser lida." };
    try {
      // Outra marcação pode ter a mesma foto: o código também conta.
      if (sent?.image !== image || sent.own !== info.id) {
        const up = await request("/api/upload", {
          method: "POST",
          headers: { "Content-Type": "application/octet-stream", "X-Filename": `marcacao-envio-${hex(8)}.jpg` },
          body: new Blob([bytes]),
        });
        if (!up.ok) return { ok: false, message: markError(up.status) };
        // O app dá o código da marcação; sem ele (app antigo), um por imagem: tentar de novo não cria outra pendência.
        const id = typeof info.id === "string" ? info.id : hex(4);
        sent = { image, filename: String((await up.json())?.filename), id, own: info.id };
      }
      const res = await request("/api/mark", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...info, image: sent?.filename, id: sent?.id }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (data?.error === "no_image") sent = null;
        return { ok: false, message: markError(res.status, data?.error) };
      }
      sent = null;
      return { ok: true, message: markDone(data?.started === true, String(info.mode)) };
    } catch {
      return { ok: false, message: markError(0) };
    }
  };
}
