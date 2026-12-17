/**
 * Item 3 do roteiro: reconexão sem perda.
 * A saída leva a posição no fluxo (`n`); ao voltar, o app pede `from=n` e recebe só o que falta.
 * Se o trecho já saiu da memória, o Mac avisa quanto se perdeu. Entrada nunca é repetida.
 */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { WebSocket } from "ws";
import { parseResumeFrom } from "../src/protocol.ts";
import { createServer } from "../src/server.ts";
import { Scrollback, SessionManager, type ResumePlan, type Viewer } from "../src/sessions.ts";
import { FakePty } from "./helpers.ts";

// ---------- Scrollback ----------

test("Scrollback sabe a posição: start e end acompanham o corte", () => {
  const sb = new Scrollback(10);
  assert.equal(sb.start, 0);
  assert.equal(sb.end, 0);
  sb.push("abcde");
  assert.deepEqual([sb.start, sb.end], [0, 5]);
  sb.push("fghijklm"); // 13 no total, guarda só 10 (sem \n: corte exato)
  assert.equal(sb.value, "defghijklm");
  assert.deepEqual([sb.start, sb.end], [3, 13]);
  sb.push("x\nyz\n"); // corte em quebra de linha
  assert.equal(sb.end, 18);
  assert.equal(sb.start + sb.value.length, sb.end);
});

test("Scrollback.since: continua do ponto exato, inclusive no limite", () => {
  const sb = new Scrollback(100);
  sb.push("primeiro|");
  sb.push("segundo|");
  assert.deepEqual(sb.since(9), { plan: { mode: "resume" }, data: "segundo|" });
  assert.deepEqual(sb.since(sb.end), { plan: { mode: "resume" }, data: "" }, "já tem tudo: nada a mandar");
  assert.deepEqual(sb.since(0), { plan: { mode: "resume" }, data: "primeiro|segundo|" });
});

test("Scrollback.since: trecho que saiu da memória vira buraco com o tamanho perdido", () => {
  const sb = new Scrollback(5);
  sb.push("0123456789"); // guarda "56789", start 5
  assert.deepEqual(sb.since(2), { plan: { mode: "gap", lost: 3 }, data: "56789" });
  assert.deepEqual(sb.since(5), { plan: { mode: "resume" }, data: "56789" }, "exatamente no início: sem buraco");
});

test("Scrollback.since: posição ausente, inventada ou de outra sessão = histórico inteiro", () => {
  const sb = new Scrollback(100);
  sb.push("abc");
  for (const bad of [undefined, null, -1, 4, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 60]) {
    assert.deepEqual(sb.since(bad as number), { plan: { mode: "full" }, data: "abc" }, String(bad));
  }
});

// ---------- Session ----------

function setup(scrollbackChars = 1000) {
  const ptys: FakePty[] = [];
  const mgr = new SessionManager((c, r) => {
    const p = new FakePty(c, r);
    ptys.push(p);
    return p;
  }, { ttlMs: 60_000, scrollbackChars });
  return { mgr, ptys };
}

function recorder() {
  const out: { d: string; n: number | undefined }[] = [];
  const plans: ResumePlan[] = [];
  const v: Viewer = { output: (d, n) => out.push({ d, n }), exit() {}, resumed: (p) => plans.push(p) };
  return { v, out, plans, text: () => out.map((o) => o.d).join("") };
}

test("cada saída leva a posição no fluxo; dois aparelhos recebem a mesma", () => {
  const { mgr, ptys } = setup();
  const s = mgr.getOrCreate(null, 80, 24);
  const a = recorder(), b = recorder();
  s.attach(a.v); s.attach(b.v);
  ptys[0]!.emit("oi ");
  ptys[0]!.emit("tudo bem");
  assert.deepEqual(a.out, [{ d: "oi ", n: 3 }, { d: "tudo bem", n: 11 }]);
  assert.deepEqual(b.out, a.out);
  mgr.disposeAll();
});

test("reconectar com from recebe só o que falta, sem duplicar nem perder", () => {
  const { mgr, ptys } = setup();
  const s = mgr.getOrCreate(null, 80, 24);
  const a = recorder();
  s.attach(a.v);
  ptys[0]!.emit("antes|");
  const last = a.out.at(-1)!.n!;
  s.detach(a.v); // iPad dormiu
  ptys[0]!.emit("durante1|");
  ptys[0]!.emit("durante2|");

  const b = recorder();
  assert.deepEqual(s.attach(b.v, last), { mode: "resume" });
  assert.deepEqual(b.plans, [{ mode: "resume" }], "o plano chega antes do histórico");
  assert.equal(b.text(), "durante1|durante2|");
  assert.equal(a.text() + b.text(), "antes|durante1|durante2|", "juntando as duas conexões: fluxo completo, sem repetição");
  ptys[0]!.emit("depois");
  assert.equal(b.out.at(-1)!.n, "antes|durante1|durante2|depois".length);
  mgr.disposeAll();
});

test("reconectar já em dia não manda nada", () => {
  const { mgr, ptys } = setup();
  const s = mgr.getOrCreate(null, 80, 24);
  const a = recorder();
  s.attach(a.v);
  ptys[0]!.emit("tudo");
  s.detach(a.v);
  const b = recorder();
  s.attach(b.v, 4);
  assert.deepEqual(b.out, []);
  mgr.disposeAll();
});

test("saída demais com o iPad fora: buraco avisado e histórico que sobrou", () => {
  const { mgr, ptys } = setup(10);
  const s = mgr.getOrCreate(null, 80, 24);
  const a = recorder();
  s.attach(a.v);
  ptys[0]!.emit("abc");
  s.detach(a.v);
  ptys[0]!.emit("0123456789XYZ"); // 16 no total, memória guarda só 10 → start 6
  const b = recorder();
  assert.deepEqual(s.attach(b.v, 3), { mode: "gap", lost: 3 });
  assert.deepEqual(b.out, [{ d: "3456789XYZ", n: 16 }]);
  mgr.disposeAll();
});

test("sem from: igual a antes (histórico inteiro, plano full)", () => {
  const { mgr, ptys } = setup();
  const s = mgr.getOrCreate(null, 80, 24);
  ptys[0]!.emit("histórico");
  const b = recorder();
  assert.deepEqual(s.attach(b.v), { mode: "full" });
  assert.deepEqual(b.out, [{ d: "histórico", n: 9 }]);
  // Visualizador antigo (sem `resumed`) continua funcionando.
  const out: string[] = [];
  s.attach({ output: (d) => out.push(d), exit() {} });
  assert.deepEqual(out, ["histórico"]);
  mgr.disposeAll();
});

// ---------- protocolo ----------

test("parseResumeFrom aceita só inteiro decimal seguro sem sinal", () => {
  assert.equal(parseResumeFrom("0"), 0);
  assert.equal(parseResumeFrom("4567"), 4567);
  assert.equal(parseResumeFrom("9007199254740991"), 9007199254740991);
  for (const bad of [null, "", " 1", "1 ", "-1", "+1", "1.5", "1e3", "0x10", "abc", "9007199254740993", "12345678901234567"]) {
    assert.equal(parseResumeFrom(bad), null, String(bad));
  }
});

// ---------- servidor (WebSocket real) ----------

const TOKEN = "token-de-teste-1234567890";
const ptys: FakePty[] = [];
const srv = createServer({
  token: TOKEN,
  spawn: (c, r) => { const p = new FakePty(c, r); ptys.push(p); return p; },
  sessionTtlMs: 60_000,
  scrollbackChars: 50,
});
await new Promise<void>((r) => srv.http.listen(0, "127.0.0.1", r));
const base = `127.0.0.1:${(srv.http.address() as AddressInfo).port}`;
after(() => srv.close());

type Msg = { t: string; [k: string]: unknown };

function open(query: string) {
  const ws = new WebSocket(`ws://${base}/ws?token=${TOKEN}${query}`);
  const msgs: Msg[] = [];
  ws.on("message", (d) => msgs.push(JSON.parse(d.toString())));
  const waitFor = async (pred: (m: Msg[]) => boolean) => {
    for (let i = 0; i < 100 && !pred(msgs); i++) await new Promise((r) => setTimeout(r, 10));
    assert.ok(pred(msgs), `timeout; recebido: ${JSON.stringify(msgs)}`);
  };
  const ready = new Promise((res, rej) => { ws.on("open", res); ws.on("error", rej); });
  const output = () => msgs.filter((m) => m.t === "o").map((m) => m.d).join("");
  const lastN = () => msgs.filter((m) => m.t === "o").at(-1)?.n as number | undefined;
  const closeAndWait = async () => {
    const closed = new Promise((r) => ws.on("close", r));
    ws.close();
    await closed;
    await new Promise((r) => setTimeout(r, 20));
  };
  return { ws, msgs, waitFor, ready, output, lastN, closeAndWait };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("WebSocket: reconexão com from recebe r=resume e só o que faltava", async () => {
  const a = open("");
  await a.ready;
  await a.waitFor((m) => m.some((x) => x.t === "s"));
  const id = a.msgs[0]!.id as string;
  const pty = ptys.at(-1)!;
  pty.emit("linha 1\n");
  await a.waitFor(() => a.output() === "linha 1\n");
  const n = a.lastN()!;
  assert.equal(n, 8);
  await a.closeAndWait();

  pty.emit("linha 2\n");
  const b = open(`&session=${id}&from=${n}`);
  await b.ready;
  await b.waitFor(() => b.output() === "linha 2\n");
  // A chave dos blocos (item 7) é a mesma da primeira conexão: reconectar não troca a chave.
  const bk = a.msgs[0]!.bk as string;
  assert.match(bk, /^[0-9a-f]{32}$/);
  assert.deepEqual(b.msgs[0], { t: "s", id, name: b.msgs[0]!.name, bk, r: "resume" }, "o s vem primeiro e diz para não apagar");
  assert.equal(b.lastN(), 16);
  await b.closeAndWait();
});

test("WebSocket: from que já saiu da memória vem com r=gap e quanto se perdeu", async () => {
  const a = open("");
  await a.ready;
  await a.waitFor((m) => m.some((x) => x.t === "s"));
  const id = a.msgs[0]!.id as string;
  const pty = ptys.at(-1)!;
  pty.emit("abc");
  await a.waitFor(() => a.output() === "abc");
  await a.closeAndWait();

  pty.emit("x".repeat(60)); // memória do servidor de teste: 50
  const b = open(`&session=${id}&from=3`);
  await b.ready;
  await b.waitFor(() => b.output().length === 50);
  const bk = a.msgs[0]!.bk as string;
  assert.match(bk, /^[0-9a-f]{32}$/);
  assert.deepEqual(b.msgs[0], { t: "s", id, name: b.msgs[0]!.name, bk, r: "gap", gap: 10 }); // 63 no total, guarda 50 → início em 13; de 3 até 13 = 10 perdidos
  assert.equal(b.lastN(), 63);
  await b.closeAndWait();
});

test("WebSocket: app antigo (sem from) recebe tudo como sempre, sem r", async () => {
  const a = open("");
  await a.ready;
  await a.waitFor((m) => m.some((x) => x.t === "s"));
  const id = a.msgs[0]!.id as string;
  ptys.at(-1)!.emit("velho");
  await a.closeAndWait();
  const b = open(`&session=${id}`);
  await b.ready;
  await b.waitFor(() => b.output() === "velho");
  assert.equal(b.msgs[0]!.r, undefined);
  assert.equal(b.msgs[0]!.lost, undefined);
  await b.closeAndWait();
});

test("WebSocket: from inválido, sem sessão ou de sessão perdida = histórico inteiro, sem r", async () => {
  const a = open("");
  await a.ready;
  await a.waitFor((m) => m.some((x) => x.t === "s"));
  const id = a.msgs[0]!.id as string;
  ptys.at(-1)!.emit("tudo");
  await a.closeAndWait();

  for (const from of ["abc", "-1", "999999", "1.5"]) {
    const b = open(`&session=${id}&from=${from}`);
    await b.ready;
    await b.waitFor(() => b.output() === "tudo");
    assert.equal(b.msgs[0]!.r, undefined, from);
    await b.closeAndWait();
  }

  // Sem sessão pedida: from é ignorado (sessão nova).
  const fresh = open("&from=0");
  await fresh.ready;
  await fresh.waitFor((m) => m.some((x) => x.t === "s"));
  assert.equal(fresh.msgs[0]!.r, undefined);
  await fresh.closeAndWait();

  // Sessão que não existe mais: avisa lost e não finge retomar.
  const gone = open("&session=00000000-0000-0000-0000-000000000000&from=0");
  await gone.ready;
  await gone.waitFor((m) => m.some((x) => x.t === "s"));
  assert.equal(gone.msgs[0]!.lost, true);
  assert.equal(gone.msgs[0]!.r, undefined);
  await gone.closeAndWait();
});

test("WebSocket: reconectar nunca reenvia entrada ao shell", async () => {
  const a = open("");
  await a.ready;
  await a.waitFor((m) => m.some((x) => x.t === "s"));
  const id = a.msgs[0]!.id as string;
  const pty = ptys.at(-1)!;
  a.ws.send(JSON.stringify({ t: "i", d: "rm -rf build\r" }));
  await a.waitFor(() => a.output().includes("echo:rm -rf build\r"));
  const n = a.lastN()!;
  await a.closeAndWait();

  for (const q of [`&session=${id}&from=${n}`, `&session=${id}&from=0`, `&session=${id}`]) {
    const b = open(q);
    await b.ready;
    await b.waitFor((m) => m.some((x) => x.t === "s"));
    await sleep(30);
    await b.closeAndWait();
  }
  assert.deepEqual(pty.written, ["rm -rf build\r"], "o comando foi digitado uma vez só");
});
