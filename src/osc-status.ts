/**
 * Estado do agy (Antigravity CLI) lido da saída do terminal: OSC 7501 (item 9, painel dos agentes).
 *
 * Formato (gravado do agy 1.6.0 de verdade, 2026-12-18):
 *   ESC ] 7501 ; state=<s>[:kind=<k>]:app=antigravity[:msg=<base64>] BEL   (ou ST = ESC \)
 *   s = idle | working | done | error (`failed` nas versões antigas) | blocked;  k (com blocked) = question | permission | auth | …
 *
 * Regras:
 * - Só vira estado o que está na lista fechada; qualquer outra coisa é ignorada.
 * - `msg` traz texto do agy (título da conversa, a pergunta, a própria resposta): nunca é lido,
 *   guardado ou enviado. Os shells do termpad também pedem `AGY_CLI_OSC7501_MESSAGES=brief`.
 * - Qualquer programa que imprima no terminal pode escrever esta sequência (um `cat`): o efeito é só
 *   o estado no painel e um aviso de texto fixo, com limite de repetição. Nada aqui aprova, digita ou executa coisa alguma.
 * - A sequência pode chegar cortada entre dois pedaços da saída: o leitor guarda o começo (com limite).
 */

/** Estado do agy como o painel entende. "idle" = parado, sem estado para mostrar. */
export type AgyStatus = "idle" | "working" | "done" | "failed" | "permission" | "waiting";

const PREFIX = "\x1b]7501;";
/** Maior sequência aceita (o `msg` sem `brief` pode ser longo); acima disso, descarta. */
export const MAX_OSC_STATUS_LEN = 16 * 1024;

const STATES = new Set(["idle", "working", "done", "failed", "error", "blocked"]);
const KIND_RE = /^[a-z_]{1,32}$/;

/** Lê o corpo de uma sequência (o que vem depois de `7501;`). null = não é um estado válido do agy. */
export function parseOscStatusBody(body: string): AgyStatus | null {
  if (body.length > MAX_OSC_STATUS_LEN) return null;
  const fields = new Map<string, string>();
  for (const part of body.split(":")) {
    const eq = part.indexOf("=");
    if (eq <= 0) return null; // "?" (pergunta de suporte), "inherit"… não são estado
    const key = part.slice(0, eq);
    if (fields.has(key)) return null;
    fields.set(key, part.slice(eq + 1));
  }
  if (fields.get("app") !== "antigravity") return null;
  const state = fields.get("state") ?? "";
  if (!STATES.has(state)) return null;
  if (state === "error") return "failed"; // nome usado pelo agy 1.6.4
  if (state !== "blocked") return state as AgyStatus;
  const kind = fields.get("kind") ?? "";
  if (!KIND_RE.test(kind)) return null;
  // Pedido de permissão (ferramenta, confiar na pasta) = aprovação; pergunta, login e o resto = esperando você.
  return kind === "permission" ? "permission" : "waiting";
}

/** Leitor de uma sessão: recebe cada pedaço da saída e devolve os estados achados, na ordem. */
export function createOscStatusReader(): { feed(chunk: string): AgyStatus[] } {
  return createOscReader(PREFIX, MAX_OSC_STATUS_LEN, parseOscStatusBody);
}

/** Acha sequências `prefixo … BEL|ST` na saída, mesmo cortadas entre pedaços, e devolve o que `parse` aceitar. */
export function createOscReader<T>(PREFIX: string, maxLen: number, parse: (body: string) => T | null): { feed(chunk: string): T[] } {
  /** Começo de uma sequência que ainda não terminou (vem de pedaços anteriores). */
  let pending = "";

  return {
    feed(chunk: string): T[] {
      // Caminho rápido: nada pendente e nenhum ESC no pedaço.
      if (!pending && !chunk.includes("\x1b")) return [];
      let text = pending + chunk;
      pending = "";
      const out: T[] = [];
      let from = 0;
      for (;;) {
        const start = text.indexOf(PREFIX, from);
        if (start === -1) {
          // O fim do pedaço pode ser o começo do prefixo ("\x1b]75"): guarda só esse pedacinho.
          const tailStart = Math.max(from, text.length - (PREFIX.length - 1));
          for (let i = tailStart; i < text.length; i++) {
            if (PREFIX.startsWith(text.slice(i))) {
              pending = text.slice(i);
              break;
            }
          }
          return out;
        }
        const bodyStart = start + PREFIX.length;
        // Termina no BEL ou no ST (ESC \). Outro ESC no meio = sequência quebrada: recomeça dali.
        let end = -1;
        let termLen = 0;
        let broken = -1;
        for (let i = bodyStart; i < text.length; i++) {
          const c = text.charCodeAt(i);
          if (c === 0x07) {
            end = i;
            termLen = 1;
            break;
          }
          if (c === 0x1b) {
            if (i + 1 >= text.length) {
              // ESC no fim do pedaço: pode ser o começo do ST; espera o próximo.
            } else if (text[i + 1] === "\\") {
              end = i;
              termLen = 2;
            } else broken = i;
            break;
          }
        }
        if (broken !== -1) {
          from = broken;
          continue;
        }
        if (end === -1) {
          // Ainda não terminou (ou parou num ESC no fim do pedaço): guarda, com limite, para o próximo.
          // (+1: o ESC do fim pode ser o começo do ST.)
          const partial = text.slice(start);
          if (partial.length <= maxLen + PREFIX.length + 1) pending = partial;
          return out;
        }
        const status = parse(text.slice(bodyStart, end));
        if (status !== null) out.push(status);
        from = end + termLen;
        if (from >= text.length) return out;
        text = text.slice(from);
        from = 0;
      }
    },
  };
}
