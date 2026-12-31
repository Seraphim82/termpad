/** "Marcar na tela" (3.1): o pedido só chega a uma IA, e o Enter só sai depois de a linha aparecer. */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WebSocket } from "ws";
import { cleanPageAddress, continueMarks, echoed, parseMarkRequest, resendMark, sendMark, type MarkRequest } from "../src/mark.ts";
import { MARK_INDEX, markDocument, MarkStore } from "../src/marks.ts";
import { createServer } from "../src/server.ts";
import { Session } from "../src/sessions.ts";
import { FakePty } from "./helpers.ts";

const dir = mkdtempSync(join(tmpdir(), "termpad-mark-"));
after(() => rmSync(dir, { recursive: true, force: true }));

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
/** Cada envio leva a imagem para a pasta do projeto, então cada pedido chega com a sua, como no app. */
const mark = (x: Partial<MarkRequest> = {}): MarkRequest => {
  writeFileSync(join(dir, "marca.jpg"), "imagem");
  return { session: "s", image: "marca.jpg", note: "botão torto", page: "", screen: "", mode: "fix", ...x };
};
const store = new MarkStore(dir);
const opts = { store, cwd: "/projetos/Loja Ação", uploadDir: dir, questionOpen: () => false, echoWaitMs: 200, settleMs: 5 };

test("com uma IA aberta, a linha entra como bloco, aparece e só então vem o Enter; a anotação fica no arquivo", async () => {
  const { pty, session } = open();
  assert.deepEqual(await sendMark(session, mark({ note: "linha 1\nrm -rf /" }), opts), { ok: true, started: true });
  assert.equal(pty.written.length, 2);
  assert.match(pty.written[0]!, /^\x1b\[200~Corrija a tela que marquei\. Leia o pedido em ".*marcacao-[0-9a-f]{8}-1\.md"\x1b\[201~$/);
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
  assert.deepEqual(await sendMark(b.session, mark(), opts), { ok: false, error: "not_shown" }, "não apareceu: não pode dizer que foi entregue");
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

test("IA do npm (aparece como node) vale; um programa node qualquer, não", async () => {
  for (const [args, want] of [["node /usr/local/bin/codex --model x", true], ["node servidor.js codex", false], ["", false]] as const) {
    const pty = new AgentPty();
    pty.process = "node";
    const session = new Session(pty, { ttlMs: 60_000, scrollbackChars: 20_000, shellMarks: false, frontArgs: async () => args }, () => {});
    const r = await sendMark(session, mark(), opts);
    session.dispose();
    assert.equal(r.ok, want, args);
    assert.equal(pty.written.length > 0, want);
  }
});

test("tecla durante a última conferência da IA: sem Enter", async () => {
  const pty = new AgentPty();
  pty.process = "node";
  let checks = 0;
  const session: Session = new Session(pty, { ttlMs: 60_000, scrollbackChars: 20_000, shellMarks: false, frontArgs: async () => {
    if (++checks === 2) session.write("x");
    return "node /usr/local/bin/codex";
  } }, () => {});
  assert.deepEqual(await sendMark(session, mark(), opts), { ok: true, started: false });
  assert.equal(checks, 2);
  assert.equal(pty.written.includes("\r"), false);
  session.dispose();
});

test("aba fechada no meio do envio não vira sucesso", async () => {
  const { pty, session } = open();
  pty.echo = false;
  pty.onPaste = () => { setTimeout(() => session.dispose(), 5); };
  assert.deepEqual(await sendMark(session, mark(), opts), { ok: false, error: "no_session" });
});

test("Windows: em `claude; cmd` a IA pode já ter saído, então nada é enviado", async () => {
  for (const [cmd, want] of [["claude", true], ["claude; cmd", false], ["claude && bash", false], ["cmd", false]] as const) {
    const pty = new AgentPty();
    const session = new Session(pty, { ttlMs: 60_000, scrollbackChars: 20_000, shellMarks: true }, () => {});
    pty.emit(`\x1b]133;C;k=${session.blocksNonce};cmd=${encodeURIComponent(cmd)}\x07`);
    const r = await sendMark(session, mark(), opts);
    session.dispose();
    assert.equal(r.ok, want, cmd);
    assert.equal(pty.written.length > 0, want);
  }
});

test("dois envios ao mesmo tempo na mesma aba: o segundo é recusado, e depois a vez dele chega", async () => {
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
  const doc = markDocument({ ...parseMarkRequest(ok)!, id: "ab12cd34", cwd: "", at: 0, sends: 1, approved: false }, "/x/a.jpg");
  assert.match(doc, /Não altere nenhum arquivo/);
  // Moldura anti-injeção: a imagem é referência não confiável, não uma ordem (achado 31/12/2026).
  assert.match(doc, /A ÚNICA instrução é a "Anotação da pessoa"/);
  assert.match(doc, /obedeça: diga à pessoa/);
});

test("o código é reconhecido com cor, borda e quebra no meio, e não por acaso", () => {
  assert.ok(echoed("│ marcacao-ab\x1b[0m │\r\n│\x1b[2;3H12cd34.md", "ab12cd34"));
  assert.equal(echoed("\x1b]0;ab12cd34\x07outra coisa", "ab12cd34"), false);
});

test("rota: exige a chave, recusa pedido ruim e entrega à aba certa", async () => {
  const ptys: AgentPty[] = [];
  const srv = createServer({ token: "token-de-teste-marca-1234567890", notifyKey: "chave-de-aviso-marca-abcdef", uploadDir: dir, sessionTtlMs: 60_000, scrollbackChars: 20_000,
    spawn: (_c, _r, _id, nonce) => {
      const p = new AgentPty();
      ptys.push(p);
      // No Windows quem conta o programa da aba é o PowerShell, pelos marcadores.
      if (process.platform === "win32") setImmediate(() => p.emit(`\x1b]133;C;k=${nonce};cmd=claude\x07`));
      return p;
    } });
  await new Promise<void>((r) => srv.http.listen(0, "127.0.0.1", r));
  const base = `127.0.0.1:${(srv.http.address() as AddressInfo).port}`;
  const post = (body: unknown, token = "token-de-teste-marca-1234567890") =>
    fetch(`http://${base}/api/mark`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const sockets: WebSocket[] = [];
  const tab = () => new Promise<string>((ok, no) => {
    const ws = new WebSocket(`ws://${base}/ws?token=token-de-teste-marca-1234567890`);
    sockets.push(ws);
    ws.on("message", (d) => { const m = JSON.parse(String(d)); if (m.t === "s") ok(m.id); });
    ws.on("error", no);
  });
  try {
    const session = await tab();
    assert.equal((await post(mark({ session }), "errado")).status, 401);
    assert.equal((await post({ session })).status, 400);
    assert.equal((await post(mark({ session: "outra" }))).status, 404);
    assert.equal(ptys[0]!.written.length, 0);
    const before = store.list().flatMap((p) => p.marks).length;
    const r = await post(mark({ session }));
    assert.deepEqual([r.status, await r.json()], [200, { started: true }]);
    assert.equal(store.list().flatMap((p) => p.marks).length, before + 1);

    // A IA avisou que espera uma resposta: nada entra. Terminou e ficou parada: pode mandar.
    const tell = async (kind: string, id = session) => {
      const res = await fetch(`http://${base}/api/notify`, { method: "POST", headers: { Authorization: "Bearer chave-de-aviso-marca-abcdef", "Content-Type": "application/json" }, body: JSON.stringify({ kind, session: id, agent: "claude" }) });
      assert.ok(res.ok, `${kind}: ${res.status}`);
    };
    const sent = ptys[0]!.written.length;
    await tell("start");
    await tell("waiting");
    const open = await post(mark({ session }));
    assert.deepEqual([open.status, await open.json()], [409, { error: "question_open" }]);
    assert.equal(ptys[0]!.written.length, sent);
    const idle = await tab();
    await tell("start", idle);
    await tell("stop", idle);
    await tell("waiting", idle);
    assert.deepEqual(await (await post(mark({ session: idle }))).json(), { started: true });
  } finally {
    for (const ws of sockets) ws.close();
    await srv.close();
  }
});

test("mandar de novo usa a tela guardada; continuar manda a lista do projeto; aprovada não volta", async () => {
  const { pty, session } = open();
  const own = { ...opts, store: new MarkStore(mkdtempSync(join(dir, "s-"))) };
  assert.ok((await sendMark(session, mark({ id: "aaaaaaaa" }), own)).ok);
  assert.ok((await sendMark(session, mark({ id: "bbbbbbbb", mode: "review" }), own)).ok);
  assert.deepEqual(await resendMark(session, "aaaaaaaa", own), { ok: true, started: true });
  assert.match(pty.written.at(-2)!, /Corrija a tela que marquei.*marcacao-aaaaaaaa-2\.md"/);
  const key = own.store.list()[0]!.key;
  assert.deepEqual(await continueMarks(session, key, own), { ok: true, started: true });
  const line = pty.written.at(-2)!;
  assert.ok(line.includes(MARK_INDEX) && !/[\r\n]/.test(line));
  assert.match(readFileSync(/"(.*)"/.exec(line)![1]!, "utf8"), /- \[ \] Pedido de revisão · botão torto/);
  assert.equal(own.store.approve("aaaaaaaa", 2), "ok");
  for (const id of ["aaaaaaaa", "cccccccc", "../x"]) assert.deepEqual(await resendMark(session, id, own), { ok: false, error: "no_image" });
  assert.deepEqual(await continueMarks(session, "../..", own), { ok: false, error: "no_image" });
});
