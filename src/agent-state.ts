/**
 * Painel dos agentes (TermPad 2.0, item 9): o que cada aba do Mac está fazendo com a IA.
 *
 * Estados (só estes, lista fechada):
 * - "running"    a IA está trabalhando (você mandou um pedido ou permitiu uma aprovação);
 * - "permission" há pedido de aprovação esperando você;
 * - "waiting"    a IA está esperando você no terminal (pergunta, aprovação que venceu no iPad);
 * - "done"       a IA terminou a tarefa.
 *
 * Vem só dos avisos dos hooks (tipo do aviso + qual IA) e dos pedidos de aprovação: nenhum texto
 * da IA, comando ou caminho entra aqui. Fica só na memória do Mac (reiniciar o serviço zera) e
 * some quando a aba fecha.
 */
import type { ApprovalOutcome } from "./approvals.ts";
import { NOTIFY_AGENTS, type NotifyAgent } from "./notify.ts";

/**
 * Quem aparece no painel: as IAs dos avisos (Claude, Codex) e o agy, que informa o estado pelo
 * terminal (OSC 7501, src/osc-status.ts) e por enquanto nunca vira aviso nem push.
 */
export type PanelAgent = NotifyAgent | "agy";

export const PANEL_AGENTS: readonly PanelAgent[] = [...NOTIFY_AGENTS, "agy"];

export type AgentState = "running" | "permission" | "waiting" | "done";

export const AGENT_STATES: readonly AgentState[] = ["running", "permission", "waiting", "done"];

export interface AgentStatus {
  agent: PanelAgent;
  state: AgentState;
  /** Quando entrou neste estado (relógio do Mac, ms). */
  since: number;
}

/** O que muda o estado de uma aba. */
export type AgentEvent =
  | { type: "start"; agent: PanelAgent }
  | { type: "stop"; agent: PanelAgent }
  | { type: "waiting"; agent: PanelAgent }
  /** Aviso de aprovação (hook antigo `permission`, que só avisa) ou pedido de aprovação criado. */
  | { type: "permission"; agent: PanelAgent }
  /** O agy está parado sem nada para mostrar (OSC 7501 `idle`): a aba fica sem estado. */
  | { type: "idle"; agent: PanelAgent }
  /** Um pedido de aprovação terminou; `pendingLeft` = quantos pedidos da aba continuam abertos. */
  | { type: "approval-done"; agent: NotifyAgent; outcome: ApprovalOutcome; pendingLeft: number };

/**
 * Próximo estado. Puro: mesmo estado anterior + evento = mesmo resultado. Devolve o MESMO objeto
 * quando nada muda (quem chama sabe que não precisa avisar ninguém).
 *
 * Fim de um pedido de aprovação:
 * - ainda há outro pedido aberto na aba → continua "permission";
 * - permitido ou negado no iPad → "running" (a IA segue com a resposta; o Stop corrige depois);
 * - cancelado (você respondeu no terminal, o hook saiu) → "running";
 * - venceu sem resposta → "waiting" (a pergunta ficou no terminal esperando você).
 */
export function nextAgentStatus(prev: AgentStatus | null, ev: AgentEvent, now: number): AgentStatus | null {
  let state: AgentState;
  switch (ev.type) {
    case "start":
      state = "running";
      break;
    case "stop":
      state = "done";
      break;
    case "waiting":
      state = "waiting";
      break;
    case "permission":
      state = "permission";
      break;
    case "idle":
      return null;
    case "approval-done":
      if (ev.pendingLeft > 0) state = "permission";
      else if (ev.outcome === "expired") state = "waiting";
      else {
        // Pedido que terminou depois de um "terminou"/"esperando" (eles cancelam os pedidos) não volta a "rodando".
        if (prev && prev.state !== "permission") return prev;
        state = "running";
      }
      break;
    default:
      return prev;
  }
  if (prev && prev.state === state && prev.agent === ev.agent) return prev;
  return { agent: ev.agent, state, since: now };
}

/** Estado de uma aba como vai para o iPad: `ago` em ms (o relógio do iPad pode ser outro). */
export interface AgentStatusView {
  agent: PanelAgent;
  state: AgentState;
  ago: number;
}

/** Estados de todas as abas do Mac. `onChange` é chamado quando algum muda (para avisar os aparelhos). */
export class AgentBoard {
  private readonly byId = new Map<string, AgentStatus>();
  private readonly now: () => number;
  private readonly onChange: () => void;

  constructor(opts: { now?: () => number; onChange?: () => void } = {}) {
    this.now = opts.now ?? (() => Date.now());
    this.onChange = opts.onChange ?? (() => {});
  }

  /** Aplica um evento à aba `sessionId`; devolve se o estado mudou. */
  apply(sessionId: string, ev: AgentEvent): boolean {
    if (!(PANEL_AGENTS as readonly string[]).includes(ev.agent)) return false;
    const prev = this.byId.get(sessionId) ?? null;
    const next = nextAgentStatus(prev, ev, this.now());
    if (next === prev) return false;
    if (next === null) return this.remove(sessionId);
    this.byId.set(sessionId, next);
    this.onChange();
    return true;
  }

  /** A aba fechou: o estado some. */
  remove(sessionId: string): boolean {
    if (!this.byId.delete(sessionId)) return false;
    this.onChange();
    return true;
  }

  get(sessionId: string): AgentStatus | null {
    return this.byId.get(sessionId) ?? null;
  }

  view(sessionId: string): AgentStatusView | null {
    const s = this.byId.get(sessionId);
    return s ? { agent: s.agent, state: s.state, ago: Math.max(0, this.now() - s.since) } : null;
  }

  get size(): number {
    return this.byId.size;
  }
}
