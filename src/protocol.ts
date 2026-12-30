/**
 * Protocolo entre o navegador (iPad) e o servidor (Mac), em JSON pelo WebSocket.
 *
 * Cliente → servidor:
 *   { t: "i", d: "ls\r" }              teclas digitadas
 *   { t: "r", cols: 120, rows: 40 }    tamanho da tela mudou
 *   { t: "v", visible: false }         o termpad saiu da tela (outro app, iPad bloqueado) ou voltou
 *   { t: "d", id: "<32 hex>", decision: "allow" | "deny" }
 *                                      resposta do iPad a um pedido de aprovação (vale uma vez)
 *
 * URL do WebSocket: /ws?token=…&session=<uuid>&cols=…&rows=…&from=<n>&cwd=<pasta>
 *   `cwd` (opcional) = pasta onde a sessão NOVA nasce (workspaces); ignorado se a sessão já existe.
 *   `from` (opcional) = último `n` de saída que o app recebeu desta sessão: "continue a partir daqui".
 *
 * Servidor → cliente:
 *   { t: "s", id: "<uuid>", name: "zsh 1" }  id e nome da sessão (para reconectar e exibir aba);
 *                                            sem `r`, o app apaga a tela e recebe o histórico inteiro
 *   { t: "s", id, name, lost: true }         o iPad pediu uma sessão que não existe mais no Mac;
 *                                            esta é nova (o app avisa em vez de trocar calado)
 *   { t: "s", id, name, r: "resume" }        o `from` vale: vem só o que falta, NÃO apague a tela
 *   { t: "s", id, name, r: "gap", gap: 123 } o trecho depois do `from` já saiu da memória do Mac:
 *                                            vem o histórico que sobrou; avise que `gap` se perdeu
 *   Todo { t: "s" } leva também `bk`: chave dos blocos de comando desta sessão (32 hex). O app só
 *   aceita marcador OSC 133 com `k=<bk>`; app antigo ignora o campo.
 *   `cw: "refused"`: o app pediu `cwd` (pasta inicial, workspaces) para a sessão nova e a pasta não
 *   vale (fora da raiz, protegida, não existe); a aba abriu na pasta padrão e o app avisa.
 *   { t: "o", d: "...", n: 4567 }            saída do terminal; `n` = posição no fluxo da sessão
 *                                            logo depois deste trecho (app antigo ignora)
 *   { t: "x", code: 0 }                      o shell terminou
 *   { t: "n", kind: "stop", agent: "codex" } aviso da IA nesta aba (stop | permission | waiting;
 *                                            agent: claude | codex | agy | gemini, ausente = claude)
 *   { t: "h" }                               o próximo "o" é histórico reenviado: o app não responde às
 *                                            perguntas antigas que estão nele (cor, tipo do terminal)
 *   { t: "q" }                               a pessoa saiu de uma IA e o shell voltou: o app pode perguntar
 *                                            "Como você quer trabalhar?" (app antigo ignora)
 *   { t: "f", on: true }                      há uma IA aberta e nenhum pedido foi feito a ela: a tela de
 *                                            abertura não é tarefa terminada (app antigo ignora)
 *   { t: "pv", v: "my99155k" }               versão da página que este servidor entrega agora: página aberta com
 *                                            outra oferece "Recarregar", nunca sozinha (app antigo ignora)
 *   { t: "np" }                              vem logo antes de um "n" ou "a": esse aviso também sai
 *                                            por push. O iPad que assina o canal do ntfy não repete
 *                                            na notificação local (app antigo ignora).
 *                                            `i` = ícones "TP Avisos" ligados agora (id curto): o app que
 *                                            confirmou um deles também não repete
 *   { t: "a", id, agent, tool, detail, ms }  pedido de aprovação desta aba esperando o iPad
 *                                            (ms = quanto falta; detail = comando/arquivo;
 *                                            noAllow: true = sem "Permitir", só Negar: Gemini)
 *   { t: "ad", id, r }                       o pedido terminou: allow | deny | expired |
 *                                            cancelled | invalid (decisão recusada)
 *   { t: "ag", s: [{ id, name, agent?, state?, ago? }] }
 *                                            painel dos agentes (item 9): TODAS as abas do Mac, vai
 *                                            a todo aparelho conectado ao conectar e a cada mudança.
 *                                            agent: claude | codex | agy (o agy pelo OSC 7501);
 *                                            state: running | permission | waiting | done (ausente =
 *                                            nenhum aviso de IA nesta aba); ago = ms desde a mudança.
 *                                            Nunca leva texto da IA, comando nem caminho. App antigo ignora.
 */

import type { AgentState, PanelAgent } from "./agent-state.ts";
import type { ApprovalDiff } from "./approval-diff.ts";
import type { ApprovalDecision, ApprovalOutcome } from "./approvals.ts";
import type { NotifyAgent, NotifyKind } from "./notify.ts";

export type ClientMessage =
  | { t: "i"; d: string }
  | { t: "r"; cols: number; rows: number }
  | { t: "v"; visible: boolean }
  | { t: "d"; id: string; decision: ApprovalDecision };

export type ServerMessage =
  | { t: "s"; id: string; name: string; bk?: string; lost?: true; r?: "resume" | "gap"; gap?: number; cw?: "refused" }
  | { t: "o"; d: string; n?: number }
  | { t: "x"; code: number }
  | { t: "n"; kind: NotifyKind; agent?: NotifyAgent }
  | { t: "np"; i?: string[] }
  | { t: "h" }
  | { t: "q" }
  | { t: "f"; on: boolean }
  | { t: "pv"; v: string }
  | { t: "a"; id: string; agent: NotifyAgent; tool: string; detail: string; ms: number; noAllow?: true; diff?: ApprovalDiff }
  | { t: "ad"; id: string; r: ApprovalOutcome | "invalid" }
  | { t: "ag"; s: AgentsRow[] };

/** Uma aba do Mac no painel dos agentes. Sem `state` = nenhum aviso de IA nesta aba. */
export interface AgentsRow {
  id: string;
  name: string;
  agent?: PanelAgent;
  state?: AgentState;
  ago?: number;
}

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
  if (m.t === "d" && typeof m.id === "string" && /^[0-9a-f]{32}$/.test(m.id) && (m.decision === "allow" || m.decision === "deny")) {
    return { t: "d", id: m.id, decision: m.decision };
  }
  return null;
}

/**
 * Lê o `from` da URL (posição de saída que o app já tem). Só inteiro decimal sem sinal e
 * seguro; qualquer outra coisa = ausente (o app recebe o histórico inteiro, como antes).
 */
export function parseResumeFrom(value: string | null): number | null {
  if (value === null || !/^\d{1,16}$/.test(value)) return null;
  const n = Number(value);
  return Number.isSafeInteger(n) ? n : null;
}

/** Converte números vindos da URL em dimensão válida, ou usa o padrão. */
export function clampDim(value: string | null, fallback: number): number {
  const n = Number(value);
  return isDim(n) ? n : fallback;
}

export function encode(msg: ServerMessage): string {
  return JSON.stringify(msg);
}
