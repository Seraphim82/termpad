/**
 * "Marcar na tela" (roteiro 3.1, item 1): a imagem marcada no iPad e a anotação viram um pedido para a IA da aba.
 * A anotação vai num arquivo ao lado da imagem, guardado até a pessoa aprovar (marks.ts). No terminal entra só uma linha curta, colada como bloco, e o Enter só sai
 * depois de a linha aparecer na tela da IA: com uma pergunta aberta ela não aparece, e nada é confirmado por engano.
 */
import { randomBytes } from "node:crypto";
import { basename, join, resolve } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import type { Session } from "./sessions.ts";
import { markCode, type MarkStore } from "./marks.ts";
import { sanitizeUploadFilename } from "./uploads.ts";

export const MAX_MARK_NOTE = 4_000;
export type MarkMode = "fix" | "review";

export interface MarkRequest {
  session: string;
  /** Criado pelo app: tentar de novo atualiza a mesma marcação. */
  id?: string;
  image: string;
  note: string;
  page: string;
  screen: string;
  mode: MarkMode;
}

/** Só origem e caminho: usuário, senha, parâmetros e `#` podem ter segredo. */
export function cleanPageAddress(raw: unknown): string {
  if (typeof raw !== "string" || raw.length > 4_096) return "";
  try {
    const u = new URL(raw);
    return u.protocol === "http:" || u.protocol === "https:" ? `${u.origin}${u.pathname}`.slice(0, 500) : "";
  } catch {
    return "";
  }
}

export function parseMarkRequest(raw: unknown): MarkRequest | null {
  if (typeof raw !== "object" || raw === null) return null;
  const b = raw as Record<string, unknown>;
  if (typeof b.session !== "string" || !b.session || b.session.length > 100) return null;
  if (typeof b.image !== "string" || !/\.(png|jpe?g)$/i.test(b.image) || b.image !== sanitizeUploadFilename(b.image)) return null;
  if (b.id !== undefined && (typeof b.id !== "string" || !/^[0-9a-f]{8}$/.test(b.id))) return null;
  if (typeof b.note !== "string" || b.note.length > MAX_MARK_NOTE) return null;
  if (b.mode !== "fix" && b.mode !== "review") return null;
  const screen = typeof b.screen === "string" && /^\d{1,5}x\d{1,5}$/.test(b.screen) ? b.screen : "";
  const note = b.note.replace(/\r\n?/g, "\n").replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, "").trim();
  return { session: b.session, ...(b.id ? { id: b.id } : {}), image: b.image, note, page: cleanPageAddress(b.page), screen, mode: b.mode };
}

/** A linha com este código já apareceu na tela? A IA quebra a linha, desenha bordas e move o cursor no meio dela. */
export function echoed(output: string, code: string): boolean {
  return output
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, "")
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "")
    .replace(/[^a-zA-Z0-9]/g, "")
    .includes(code);
}

export type MarkResult = { ok: true; started: boolean } | { ok: false; error: "no_session" | "no_image" | "no_agent" | "question_open" | "busy" | "not_shown" };

export interface DeliverOptions {
  /** Há pedido de aprovação ou pergunta aberta na aba? */
  questionOpen: () => boolean;
  /** Telas que a IA desta aba acabou de receber, com Enter: ela já sabe. */
  onSent?: (codes: string[]) => void;
  echoWaitMs?: number;
  settleMs?: number;
}

interface Ready { line: string; code: string; codes: string[]; release: () => void }

const sending = new WeakSet<Session>();

/** Cola uma linha para a IA da aba e só aperta Enter se tiver certeza. `prepare` grava os arquivos; null = a imagem sumiu. */
async function deliver(session: Session | undefined, prepare: () => Ready | null, o: DeliverOptions): Promise<MarkResult> {
  if (!session || session.closed) return { ok: false, error: "no_session" };
  if (!(await session.agentInFront())) return { ok: false, error: "no_agent" };
  if (o.questionOpen()) return { ok: false, error: "question_open" };
  if (sending.has(session)) return { ok: false, error: "busy" };
  sending.add(session);
  let ready: Ready | null = null;
  try {
    ready = prepare();
    if (!ready) return { ok: false, error: "no_image" };
    const draft = session.hasDraft;
    const from = session.outputEnd;
    session.write(`\x1b[200~${ready.line}\x1b[201~`);
    const mine = session.inputs;
    const until = Date.now() + (o.echoWaitMs ?? 4_000);
    while (!echoed(session.outputSince(from), ready.code)) {
      // Sem ver a linha, não dá para dizer que chegou: a marcação fica com a pessoa.
      if (session.closed) return { ok: false, error: "no_session" };
      if (Date.now() >= until) return { ok: false, error: "not_shown" };
      await pause(50);
    }
    await pause(o.settleMs ?? 200);
    // Texto que a pessoa já tinha escrito, tecla dela no meio ou pergunta nova: o Enter fica com ela.
    // A consulta à IA demora; o resto é conferido depois dela, sem nenhuma espera até o Enter.
    const agent = await session.agentInFront();
    if (session.closed) return { ok: false, error: "no_session" };
    if (!agent || draft || session.inputs !== mine || o.questionOpen()) return { ok: true, started: false };
    o.onSent?.(ready.codes);
    session.write("\r");
    return { ok: true, started: true };
  } finally {
    ready?.release();
    sending.delete(session);
  }
}

const FILE_CODE = (path: string) => basename(path).replace(/\.md$/, "").replace(/[^a-zA-Z0-9]/g, "");

export function sendMark(session: Session | undefined, m: MarkRequest, o: DeliverOptions & { uploadDir: string; store: MarkStore; cwd: string }): Promise<MarkResult> {
  return deliver(session, () => {
    const saved = o.store.save(m, join(resolve(o.uploadDir), m.image), o.cwd);
    return saved && { ...requestLine(m.mode, saved.doc), codes: [markCode(saved.mark)], release: o.store.hold([saved.mark.id]) };
  }, o);
}

/** Manda outra vez uma tela guardada: a energia caiu, ou a IA perdeu a conversa. */
export function resendMark(session: Session | undefined, id: string, o: DeliverOptions & { store: MarkStore }): Promise<MarkResult> {
  return deliver(session, () => {
    const saved = o.store.resend(id);
    return saved && { ...requestLine(saved.mark.mode, saved.doc), codes: [markCode(saved.mark)], release: o.store.hold([saved.mark.id]) };
  }, o);
}

/** Todas as telas pendentes de um projeto, pela lista. */
export function continueMarks(session: Session | undefined, key: string, o: DeliverOptions & { store: MarkStore }): Promise<MarkResult> {
  return deliver(session, () => {
    const file = o.store.index(key);
    if (!file) return null;
    const code = randomBytes(4).toString("hex");
    const marks = o.store.list().find((p) => p.key === key)?.marks ?? [];
    return { codes: marks.map(markCode), release: o.store.hold(marks.map((m) => m.id)), line: `Continue as telas marcadas que ainda não foram concluídas. Leia a lista em "${file}" (pedido ${code})`, code };
  }, o);
}

function requestLine(mode: MarkMode, doc: string): { line: string; code: string } {
  const verb = mode === "review" ? "Revise, sem alterar arquivos, a tela que marquei" : "Corrija a tela que marquei";
  return { line: `${verb}. Leia o pedido em "${doc}"`, code: FILE_CODE(doc) };
}
