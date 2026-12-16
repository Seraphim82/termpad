/**
 * Item 3 do roteiro, lado do app: guarda a posição da saída, pede "continue daqui" ao voltar,
 * só apaga a tela quando o Mac não consegue continuar e avisa quando parte se perdeu.
 */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { WebSocket } from "ws";
import { createServer } from "../src/server.ts";
import { resolveRoute } from "../src/static.ts";
// @ts-ignore: módulos JS do navegador.
import { lostSessionNotice, outputSeq, resumeStart } from "../public/connection.js";
// @ts-ignore: módulo JS do navegador.
import { wsUrl } from "../public/keys.js";
import { FakePty } from "./helpers.ts";

const ID = "6f1c2a8e-1111-4222-8333-944455556666";
const app = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");

test("outputSeq: guarda o n do Mac; Mac antigo ou valor estranho = null", () => {
  assert.equal(outputSeq({ t: "o", d: "x", n: 0 }), 0);
  assert.equal(outputSeq({ t: "o", d: "x", n: 4567 }), 4567);
  for (const bad of [{ t: "o", d: "x" }, { n: -1 }, { n: 1.5 }, { n: "12" }, { n: 2 ** 60 }, { n: Number.NaN }, null, "x", 3]) {
    assert.equal(outputSeq(bad), null, JSON.stringify(bad));
  }
});

test("resumeStart: só não apaga a tela com resume da mesma sessão pedida", () => {
  assert.deepEqual(resumeStart({ t: "s", id: ID, name: "zsh 1", r: "resume" }, ID), { reset: false, notice: null });
  // Resume de outra sessão, sem sessão pedida ou junto com lost: não confia, apaga.
  assert.equal(resumeStart({ t: "s", id: "outra", name: "zsh 1", r: "resume" }, ID).reset, true);
  assert.equal(resumeStart({ t: "s", id: ID, name: "zsh 1", r: "resume" }, null).reset, true);
  assert.equal(resumeStart({ t: "s", id: ID, name: "zsh 1", r: "resume", lost: true }, ID).reset, true);
  // Mac antigo (sem r) e conexão nova: como sempre foi.
  assert.deepEqual(resumeStart({ t: "s", id: ID, name: "zsh 1" }, ID), { reset: true, notice: null });
  assert.deepEqual(resumeStart({ t: "s", id: ID, name: "zsh 1", r: "outra coisa" }, ID), { reset: true, notice: null });
  assert.deepEqual(resumeStart(null, ID), { reset: true, notice: null });
});

test("resumeStart: buraco apaga, redesenha e avisa quanto se perdeu", () => {
  const r = resumeStart({ t: "s", id: ID, name: "zsh 1", r: "gap", gap: 12345 }, ID);
  assert.equal(r.reset, true);
  assert.match(r.notice!, /Parte da saída se perdeu \(12\.345 caracteres\)/);
  assert.ok(r.notice!.endsWith("\x1b[0m\r\n"));
  // Tamanho estranho: avisa mesmo assim, sem número.
  const odd = resumeStart({ t: "s", id: ID, name: "zsh 1", r: "gap", gap: "muito" }, ID);
  assert.match(odd.notice!, /^\x1b\[33m\[Parte da saída se perdeu:/);
  // Sessão perdida já tem o próprio aviso; não soma outro.
  assert.equal(resumeStart({ t: "s", id: ID, name: "zsh 1", r: "gap", gap: 3, lost: true }, ID).notice, null);
});

test("wsUrl manda from só com sessão e inteiro válido", () => {
  const loc = { protocol: "https:", host: "mac.tail:443" };
  const base = { token: "t", cols: 80, rows: 24 };
  assert.equal(new URL(wsUrl(loc, { ...base, session: ID, from: 99 })).searchParams.get("from"), "99");
  assert.equal(new URL(wsUrl(loc, { ...base, session: ID, from: 0 })).searchParams.get("from"), "0");
  for (const from of [null, undefined, -1, 1.5, Number.NaN, 2 ** 60]) {
    assert.equal(new URL(wsUrl(loc, { ...base, session: ID, from })).searchParams.get("from"), null, String(from));
  }
  assert.equal(new URL(wsUrl(loc, { ...base, session: null, from: 5 })).searchParams.get("from"), null, "sem sessão não há o que continuar");
  // Chamada antiga (sem from) continua igual.
  assert.equal(wsUrl(loc, { ...base, session: ID }), `wss://mac.tail:443/ws?token=t&cols=80&rows=24&session=${ID}`);
});

test("app.js: a tela não é mais apagada ao abrir; só quando o Mac manda resumeStart reset", () => {
  const onopen = app.slice(app.indexOf("sock.onopen"), app.indexOf("sock.onmessage"));
  assert.ok(onopen.length > 0);
  assert.doesNotMatch(onopen, /term\.reset\(\)/, "apagar no onopen jogaria fora o que o app já tem");
  assert.equal(app.match(/term\.reset\(\)/g)?.length, 1, "um único lugar apaga a tela");
  assert.match(app, /function resetScreen\(tab\) \{\n\s*tab\.term\.reset\(\);\n\s*tab\.outSeq = null;\n\}/);
  assert.match(app, /const start = resumeStart\(msg, requestedId\);\n\s*if \(start\.reset\) resetScreen\(tab\);/);
  assert.match(app, /tab\.outSeq = outputSeq\(msg\);/);
  assert.match(app, /wsUrl\(location, \{ token, session: requestedId, cols, rows, from \}\)/);
});

test("app.js: nada digitado fica guardado para reenviar depois de reconectar", () => {
  // send() descarta quando o socket não está aberto: não existe fila de entrada.
  assert.match(app, /function send\(tab, msg\) \{\n\s*if \(tab\.ws\?\.readyState === WebSocket\.OPEN\) tab\.ws\.send\(JSON\.stringify\(msg\)\);\n\}/);
  const onopen = app.slice(app.indexOf("sock.onopen"), app.indexOf("sock.onmessage"));
  assert.doesNotMatch(onopen, /t: "i"/, "ao abrir só vai o aviso de visibilidade, nunca teclas");
  assert.doesNotMatch(app, /pending(Input|Keys)|inputQueue|outbox/i);
});

test("connection.js segue na lista fechada de estáticos (o app importa daqui)", () => {
  assert.ok(resolveRoute("/connection.js?v=x"));
  assert.match(app, /import \{[^}]*outputSeq[^}]*resumeStart[^}]*\} from "\.\/connection\.js\?v=__VERSION__"/);
});

// ---------- o app (funções reais) contra o servidor real ----------

const TOKEN = "token-de-teste-1234567890";
const ptys: FakePty[] = [];
const srv = createServer({
  token: TOKEN,
  spawn: (c, r) => { const p = new FakePty(c, r); ptys.push(p); return p; },
  sessionTtlMs: 60_000,
  scrollbackChars: 40,
});
await new Promise<void>((r) => srv.http.listen(0, "127.0.0.1", r));
const loc = { protocol: "http:", host: `127.0.0.1:${(srv.http.address() as AddressInfo).port}` };
after(() => srv.close());

/** Imita a aba do app: uma "tela" (texto) que só é apagada quando resumeStart manda. */
function fakeTab() {
  return { sessionId: null as string | null, outSeq: null as number | null, screen: "" };
}

async function connect(tab: ReturnType<typeof fakeTab>) {
  const requestedId = tab.sessionId;
  const ws = new WebSocket(wsUrl(loc, { token: TOKEN, session: requestedId, cols: 80, rows: 24, from: requestedId ? tab.outSeq : null }));
  let started = false;
  ws.on("message", (raw) => {
    const msg = JSON.parse(raw.toString());
    if (msg.t === "s") {
      const start = resumeStart(msg, requestedId);
      if (start.reset) { tab.screen = ""; tab.outSeq = null; }
      tab.sessionId = msg.id;
      tab.screen += lostSessionNotice(msg) ?? "";
      tab.screen += start.notice ?? "";
      started = true;
    } else if (msg.t === "o") {
      tab.outSeq = outputSeq(msg);
      tab.screen += msg.d;
    }
  });
  await new Promise((res, rej) => { ws.on("open", res); ws.on("error", rej); });
  for (let i = 0; i < 100 && !started; i++) await new Promise((r) => setTimeout(r, 5));
  await new Promise((r) => setTimeout(r, 30));
  return {
    ws,
    close: async () => {
      const closed = new Promise((r) => ws.on("close", r));
      ws.close();
      await closed;
      await new Promise((r) => setTimeout(r, 20));
    },
  };
}

test("ida e volta: a tela fica idêntica ao fluxo, sem duplicar, em várias reconexões", async () => {
  const tab = fakeTab();
  let c = await connect(tab);
  const pty = ptys.at(-1)!;
  let stream = "";
  for (let round = 0; round < 4; round++) {
    const online = `on${round};`;
    pty.emit(online);
    stream += online;
    await new Promise((r) => setTimeout(r, 20));
    await c.close();
    const away = `off${round};`;
    pty.emit(away); // iPad dormindo
    stream += away;
    c = await connect(tab);
    assert.equal(tab.screen, stream, `rodada ${round}`);
  }
  await c.close();
});

test("ida e volta com saída demais: tela redesenhada com o aviso e o que sobrou", async () => {
  const tab = fakeTab();
  let c = await connect(tab);
  const pty = ptys.at(-1)!;
  pty.emit("começo;");
  await new Promise((r) => setTimeout(r, 20));
  await c.close();
  pty.emit("y".repeat(100)); // memória do servidor de teste: 40
  c = await connect(tab);
  assert.match(tab.screen, /^\x1b\[33m\[Parte da saída se perdeu \(60 caracteres\)/); // 107 no total, guarda 40 → início 67; de 7 a 67 = 60
  assert.ok(tab.screen.endsWith("y".repeat(40)));
  assert.ok(!tab.screen.includes("começo;"), "a tela velha foi apagada antes de redesenhar");
  // Depois do buraco, a próxima volta continua normal (resume).
  pty.emit("fim");
  await new Promise((r) => setTimeout(r, 20));
  const before = tab.screen;
  await c.close();
  c = await connect(tab);
  assert.equal(tab.screen, before);
  await c.close();
});
