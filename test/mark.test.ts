/** "Marcar na tela" (3.1): o pedido só chega a uma IA, e o Enter só sai depois de a linha aparecer. */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WebSocket } from "ws";
import { cleanPageAddress, echoed, markDocument, parseMarkRequest, sendMark, type MarkRequest } from "../src/mark.ts";
import { createServer } from "../src/server.ts";
import { Session } from "../src/sessions.ts";
import { FakePty } from "./helpers.ts";

const dir = mkdtempSync(join(tmpdir(), "termpad-mark-"));
after(() => rmSync(dir, { recursive: true, force: true }));
writeFileSync(join(dir, "marca.jpg"), "imagem");

/** Terminal em que a linha só aparece se `echo` deixar (uma pergunta aberta engole a colagem). */
class AgentPty extends FakePty {
  process = "claude";
  pid = 7001;
  echo = true;
  onPaste: () => void = () => {};
  override write(d: string) {
    this.written.push(d);
    if (!d.startsWith("\x1b[200~")) return;
    // Quebra a linha com borda e cor no meio do texto, como a tela de uma IA.
    if (this.echo) this.emit(d.slice(6, -6).replace(/(.{17})/g, "$1\x1b[0m │\r\n│ \x1b[2m"));
    this.onPaste();
  }
}

const open = () => {
  const pty = new AgentPty();
  const session = new Session(pty, { ttlMs: 60_000, scrollbackChars: 20_000, shellMarks: false }, () => {});
  after(() => session.dispose());
  return { pty, session };
};
const mark = (x: Partial<MarkRequest> = {}): MarkRequest => ({ session: "s", image: "marca.jpg", note: "botão torto", page: "", screen: "", mode: "fix", ...x });
const opts = { uploadDir: dir, questionOpen: () => false, echoWaitMs: 200, settleMs: 5 };

test("com uma IA aberta, a linha entra como bloco, aparece e só então vem o Enter; a anotação fica no arquivo", async () => {
  const { pty, session } = open();
  assert.deepEqual(await sendMark(session, mark({ note: "linha 1\nrm -rf /" }), opts), { ok: true, started: true });
  assert.equal(pty.written.length, 2);
  assert.match(pty.written[0]!, /^\x1b\[200~Corrija a tela que marquei\. Leia o pedido em ".*marcacao-[0-9a-f]{8}\.md"\x1b\[201~$/);
  assert.doesNotMatch(pty.written[0]!, /rm -rf|[\r\n]/);
  assert.equal(pty.written[1], "\r");
  const file = /"(.*)"/.exec(pty.written[0]!)![1]!;
  assert.match(readFileSync(file, "utf8"), /linha 1\nrm -rf \//);
});

test("terminal comum não recebe nada", async () => {
  const { pty, session } = open();
  pty.process = "zsh";
  assert.deepEqual(await sendMark(session, mark(), opts), { ok: false, error: "no_agent" });
  assert.deepEqual(pty.written, []);
});

test("pergunta aberta: conhecida não recebe nada; desconhecida não recebe Enter", async () => {
  const a = open();
  assert.deepEqual(await sendMark(a.session, mark(), { ...opts, questionOpen: () => true }), { ok: false, error: "question_open" });
  assert.deepEqual(a.pty.written, []);
  const b = open();
  b.pty.echo = false;
  assert.deepEqual(await sendMark(b.session, mark(), opts), { ok: true, started: false });
  assert.equal(b.pty.written.includes("\r"), false);
});

test("rascunho da pessoa, tecla no meio, IA que saiu ou pergunta que chegou: sem Enter", async () => {
  const draft = open();
  draft.session.write("texto pela metade");
  assert.deepEqual(await sendMark(draft.session, mark(), opts), { ok: true, started: false });
  const key = open();
  key.pty.onPaste = () => setTimeout(() => key.session.write("x"), 1);
  assert.deepEqual(await sendMark(key.session, mark(), { ...opts, settleMs: 60 }), { ok: true, started: false });
  const left = open();
  left.pty.onPaste = () => { left.pty.process = "zsh"; };
  assert.deepEqual(await sendMark(left.session, mark(), opts), { ok: true, started: false });
  const late = open();
  let asked = false;
  late.pty.onPaste = () => { asked = true; };
  assert.deepEqual(await sendMark(late.session, mark(), { ...opts, questionOpen: () => asked }), { ok: true, started: false });
  for (const { pty } of [draft, key, left, late]) assert.equal(pty.written.includes("\r"), false);
});

test("dois envios ao mesmo tempo na mesma aba: o segundo espera a vez", async () => {
  const { session } = open();
  const [a, b] = await Promise.all([sendMark(session, mark(), opts), sendMark(session, mark(), opts)]);
  assert.deepEqual([a, b], [{ ok: true, started: true }, { ok: false, error: "busy" }]);
  assert.deepEqual(await sendMark(session, mark(), opts), { ok: true, started: true });
});

test("a imagem tem de ser um arquivo da pasta de envios, nunca um atalho", { skip: process.platform === "win32" }, async () => {
  const { session } = open();
  symlinkSync("/etc/hosts", join(dir, "atalho.png"));
  for (const image of ["nao-existe.png", "atalho.png"]) assert.deepEqual(await sendMark(session, mark({ image }), opts), { ok: false, error: "no_image" });
});

test("pedido conferido: caminho, tipo, tamanho e modo; endereço sem segredo", () => {
  const ok = { session: "s", image: "a.jpg", note: "oi\x1b[31m", page: "https://ana:senha@x.ts.net:5173/p?token=1#t=2", screen: "1180x820", mode: "review" };
  assert.deepEqual(parseMarkRequest(ok), { session: "s", image: "a.jpg", note: "oi[31m", page: "https://x.ts.net:5173/p", screen: "1180x820", mode: "review" });
  for (const bad of [{ image: "../a.jpg" }, { image: "/etc/a.png" }, { image: "a.sh" }, { note: "x".repeat(4001) }, { mode: "run" }, { session: "" }, { note: 1 }]) {
    assert.equal(parseMarkRequest({ ...ok, ...bad }), null, JSON.stringify(bad).slice(0, 60));
  }
  assert.equal(cleanPageAddress("javascript:alert(1)"), "");
  assert.match(markDocument(parseMarkRequest(ok)!, "/x/a.jpg"), /Não altere nenhum arquivo/);
});

test("o código é reconhecido com cor, borda e quebra no meio, e não por acaso", () => {
  assert.ok(echoed("│ marcacao-ab\x1b[0m │\r\n│\x1b[2;3H12cd34.md", "ab12cd34"));
  assert.equal(echoed("\x1b]0;ab12cd34\x07outra coisa", "ab12cd34"), false);
});

test("rota: exige a chave, recusa pedido ruim e entrega à aba certa", async () => {
  const ptys: AgentPty[] = [];
  const srv = createServer({ token: "token-de-teste-marca-1234567890", uploadDir: dir, sessionTtlMs: 60_000, scrollbackChars: 20_000,
    spawn: () => { const p = new AgentPty(); ptys.push(p); return p; } });
  await new Promise<void>((r) => srv.http.listen(0, "127.0.0.1", r));
  const base = `127.0.0.1:${(srv.http.address() as AddressInfo).port}`;
  const post = (body: unknown, token = "token-de-teste-marca-1234567890") =>
    fetch(`http://${base}/api/mark`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const ws = new WebSocket(`ws://${base}/ws?token=token-de-teste-marca-1234567890`);
  try {
    const session = await new Promise<string>((ok, no) => {
      ws.on("message", (d) => { const m = JSON.parse(String(d)); if (m.t === "s" || m.t === "session") ok(m.id ?? m.d ?? m.session); });
      ws.on("error", no);
    });
    assert.equal((await post(mark({ session }), "errado")).status, 401);
    assert.equal((await post({ session })).status, 400);
    assert.equal((await post(mark({ session: "outra" }))).status, 404);
    assert.equal(ptys[0]!.written.length, 0);
    const before = readdirSync(dir).length;
    const r = await post(mark({ session }));
    assert.deepEqual([r.status, await r.json()], [200, { started: true }]);
    assert.equal(readdirSync(dir).length, before + 1);
  } finally {
    ws.close();
    await srv.close();
  }
});
