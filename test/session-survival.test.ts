/**
 * Regressão: "o iPad dormiu, voltei e abriu a zsh 2; a zsh 1 sumiu com o Claude".
 * Causa: o prazo de 60 min sem iPad matava a sessão mesmo com o Claude trabalhando,
 * e o app trocava por uma nova sem avisar.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { WebSocket } from "ws";
import { DEFAULT_SESSION_TTL_MIN, loadConfig } from "../src/config.ts";
import { createServer } from "../src/server.ts";
import { MAX_TIMER_MS, SessionManager, type Viewer } from "../src/sessions.ts";
// @ts-ignore: módulo JS do navegador.
import { lostSessionNotice } from "../public/connection.js";
import { FakePty } from "./helpers.ts";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const viewer = (): Viewer => ({ output() {}, exit() {} });

function setup(ttlMs: number) {
  const ptys: FakePty[] = [];
  const mgr = new SessionManager((c, r) => {
    const p = new FakePty(c, r);
    ptys.push(p);
    return p;
  }, { ttlMs, scrollbackChars: 1000 });
  return { mgr, ptys };
}

test("Claude trabalhando com o iPad dormindo: a saída renova o prazo e a sessão não morre", (t) => {
  // Relógio simulado: com a máquina ocupada, uma espera real de 20 ms passava do prazo de 60.
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const { mgr, ptys } = setup(60);
  const s = mgr.getOrCreate(null, 80, 24);
  const v = viewer();
  s.attach(v);
  s.detach(v); // iPad dormiu
  for (let i = 0; i < 10; i++) {
    t.mock.timers.tick(20);
    ptys[0]!.emit(`passo ${i}\n`); // Claude ainda escrevendo
  }
  // 200 ms se passaram (> 3x o prazo), mas sempre com atividade recente
  assert.equal(ptys[0]!.killed, false, "não pode matar o shell que está trabalhando");
  assert.equal(mgr.has(s.id), true);
  // Parou de trabalhar: aí sim expira depois do prazo
  t.mock.timers.tick(150);
  assert.equal(ptys[0]!.killed, true, "parada e sem ninguém: expira");
  assert.equal(mgr.has(s.id), false);
});

test("o histórico produzido enquanto o iPad dormia volta ao reconectar", (t) => {
  // Relógio simulado: numa máquina lenta, uma espera real de 40 ms já levou 88 e passou do prazo de 60.
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const { mgr, ptys } = setup(60);
  const s = mgr.getOrCreate(null, 80, 24);
  const v = viewer();
  s.attach(v);
  s.detach(v);
  t.mock.timers.tick(40);
  ptys[0]!.emit("resposta do Claude");
  t.mock.timers.tick(40); // 80 ms desde o detach > prazo, mas só 40 ms desde a última saída
  const again = mgr.getOrCreate(s.id, 80, 24);
  assert.equal(again, s);
  const out: string[] = [];
  again.attach({ output: (d) => out.push(d), exit() {} });
  assert.match(out.join(""), /resposta do Claude/);
  assert.equal(ptys.length, 1, "é a mesma aba, não uma nova");
  assert.equal(ptys[0]!.killed, false);
  mgr.disposeAll();
});

test("saída com o iPad conectado não arma o prazo (só conta quando ninguém está olhando)", async () => {
  const { mgr, ptys } = setup(20);
  const s = mgr.getOrCreate(null, 80, 24);
  s.attach(viewer());
  ptys[0]!.emit("x");
  await sleep(60);
  assert.equal(ptys[0]!.killed, false);
  mgr.disposeAll();
});

test("saída depois de o shell sair não ressuscita o timer", async () => {
  const { mgr, ptys } = setup(20);
  const s = mgr.getOrCreate(null, 80, 24);
  ptys[0]!.exit(0);
  assert.equal(mgr.size, 0);
  ptys[0]!.emit("lixo tardio");
  await sleep(50);
  assert.equal(mgr.size, 0);
  assert.equal(mgr.has(s.id), false);
});

test("TTL gigante não estoura o setTimeout (o Node dispararia na hora e mataria a sessão)", async () => {
  assert.equal(MAX_TIMER_MS, 2 ** 31 - 1);
  const { mgr, ptys } = setup(50_000 * 60_000); // ~34 dias > limite do setTimeout
  const s = mgr.getOrCreate(null, 80, 24);
  const v = viewer();
  s.attach(v);
  s.detach(v);
  ptys[0]!.emit("ainda aqui");
  await sleep(40);
  assert.equal(ptys[0]!.killed, false);
  assert.equal(mgr.has(s.id), true);
  mgr.disposeAll();
});

test("padrão de 24 h; valores inválidos voltam ao padrão; o usuário ainda pode escolher", () => {
  assert.equal(DEFAULT_SESSION_TTL_MIN, 1440);
  const day = 24 * 60 * 60_000;
  assert.equal(loadConfig({ HOME: "/h" }).sessionTtlMs, day);
  for (const bad of ["0", "-5", "abc", "1.5", " "]) {
    assert.equal(loadConfig({ HOME: "/h", TERMPAD_SESSION_TTL_MIN: bad }).sessionTtlMs, day, `inválido: ${JSON.stringify(bad)}`);
  }
  assert.equal(loadConfig({ HOME: "/h", TERMPAD_SESSION_TTL_MIN: "30" }).sessionTtlMs, 30 * 60_000);
});

const TOKEN = "sobrevive-token-super-secreto-123456";

async function start() {
  const srv = createServer({ token: TOKEN, spawn: (c, r) => new FakePty(c, r), sessionTtlMs: 60_000, scrollbackChars: 10_000 });
  await new Promise<void>((r) => srv.http.listen(0, "127.0.0.1", r));
  return { srv, base: `127.0.0.1:${(srv.http.address() as AddressInfo).port}` };
}

async function firstS(base: string, query: string) {
  const ws = new WebSocket(`ws://${base}/ws?token=${TOKEN}${query}`);
  const msg = await new Promise<Record<string, unknown>>((res, rej) => {
    ws.on("message", (d) => {
      const m = JSON.parse(d.toString());
      if (m.t === "s") res(m);
    });
    ws.on("error", rej);
  });
  return { ws, msg };
}

test("servidor: reconectar na sessão viva não marca perda; sessão que sumiu volta com lost:true", async () => {
  const { srv, base } = await start();
  try {
    const a = await firstS(base, "");
    assert.equal(a.msg.lost, undefined, "sessão nova pedida sem id não é perda");
    const id = a.msg.id as string;
    a.ws.close();

    const back = await firstS(base, `&session=${id}`);
    assert.equal(back.msg.id, id);
    assert.equal(back.msg.lost, undefined, "voltou para a mesma sessão");
    assert.equal(back.msg.name, "zsh 1");
    back.ws.close();

    srv.sessions.kill(id); // simula a sessão expirada/fechada no Mac
    const lost = await firstS(base, `&session=${id}`);
    assert.equal(lost.msg.lost, true, "o iPad precisa saber que a anterior se perdeu");
    assert.notEqual(lost.msg.id, id);
    assert.equal(lost.msg.name, "zsh 1", "a zsh 1 sumiu: a nova reaproveita o número");
    lost.ws.close();

    const garbage = await firstS(base, `&session=${encodeURIComponent("<script>")}`);
    assert.equal(garbage.msg.lost, true);
    assert.match(String(garbage.msg.id), /^[0-9a-f-]{36}$/, "o id pedido nunca é ecoado");
    garbage.ws.close();
  } finally {
    await srv.close();
  }
});

test("cliente: aviso de sessão perdida só aparece com lost === true", () => {
  const text = lostSessionNotice({ t: "s", id: "x", name: "zsh 2", lost: true });
  assert.ok(text);
  assert.match(text, /não existe mais no Mac/);
  assert.match(text, /sessão nova/);
  assert.doesNotMatch(text, /[<>]/, "sem HTML: vai direto para o terminal");
  for (const m of [{ t: "s", id: "x", name: "zsh 1" }, { t: "s", lost: "true" }, { t: "s", lost: 1 }, null, undefined, "lost"]) {
    assert.equal(lostSessionNotice(m), null, JSON.stringify(m));
  }
});

test("app.js avisa a perda e, sem sessões vivas, pede a última salva para o Mac poder avisar", () => {
  const app = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
  assert.match(app, /import \{[^}]*lostSessionNotice[^}]*\} from "\.\/connection\.js\?v=__VERSION__"/);
  assert.match(app, /msg\.t === "s"\) \{[\s\S]{0,300}lostSessionNotice\(msg\)[\s\S]{0,80}tab\.term\.write\(lost\)/);
  const init = app.slice(app.indexOf("async function initSessions"));
  const body = init.slice(0, init.indexOf("\n}\n"));
  assert.doesNotMatch(body, /createTab\(null, null, true\)/, "não pode abrir sessão nova calada se havia uma salva");
  assert.match(body, /createTab\(savedActive, null, true\)/);
});

test("numeração: nova aba usa o menor número livre (fechou a 2, a próxima é 2 de novo)", () => {
  const { mgr } = setup(60_000);
  const names = () => mgr.list().map((x) => x.name).sort();
  const s1 = mgr.getOrCreate(null, 80, 24);
  const s2 = mgr.getOrCreate(null, 80, 24);
  mgr.getOrCreate(null, 80, 24);
  assert.deepEqual(names(), ["zsh 1", "zsh 2", "zsh 3"]);

  mgr.kill(s2.id);
  assert.equal(mgr.getOrCreate(null, 80, 24).name, "zsh 2", "fechou a 2: a próxima é 2");
  mgr.kill(s1.id);
  assert.equal(mgr.getOrCreate(null, 80, 24).name, "zsh 1", "fechou a 1: a próxima é 1");
  assert.equal(mgr.getOrCreate(null, 80, 24).name, "zsh 4", "sem buraco: continua depois da maior");
  mgr.disposeAll();

  // Trabalhando só com a zsh 1 e fechando no ×: a substituta é zsh 1 de novo
  const only = mgr.getOrCreate(null, 80, 24);
  assert.equal(only.name, "zsh 1");
  mgr.kill(only.id);
  assert.equal(mgr.getOrCreate(null, 80, 24).name, "zsh 1");
  mgr.disposeAll();
});

test("numeração: aba renomeada libera o número; nome que imita zsh N ocupa", () => {
  const { mgr } = setup(60_000);
  const s1 = mgr.getOrCreate(null, 80, 24);
  mgr.rename(s1.id, "claude");
  assert.equal(mgr.getOrCreate(null, 80, 24).name, "zsh 1", "a renomeada não segura o 1");
  const s3 = mgr.getOrCreate(null, 80, 24);
  assert.equal(s3.name, "zsh 2");
  mgr.rename(s3.id, "zsh 5");
  assert.equal(mgr.getOrCreate(null, 80, 24).name, "zsh 2");
  assert.equal(mgr.getOrCreate(null, 80, 24).name, "zsh 3");
  assert.equal(mgr.getOrCreate(null, 80, 24).name, "zsh 4");
  assert.equal(mgr.getOrCreate(null, 80, 24).name, "zsh 6", "pula o 5 que já está em uso");
  for (const weird of ["zsh 01", "zsh 0", "zsh 9999999", "zsh 1 2"]) {
    const s = mgr.getOrCreate(null, 80, 24);
    mgr.rename(s.id, weird);
  }
  assert.equal(mgr.getOrCreate(null, 80, 24).name, "zsh 7", "nomes estranhos não confundem a conta");
  mgr.disposeAll();
});

test("app.js: ao fechar a última aba, espera o Mac encerrar antes de abrir a substituta", () => {
  const app = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
  const start = app.indexOf("async function closeTab");
  const body = app.slice(start, app.indexOf("\n}\n", start));
  const del = body.indexOf('method: "DELETE"');
  const wait = body.indexOf("await Promise.race([deleted,");
  const create = body.indexOf("createTab(null, null, true)");
  assert.ok(del > 0 && wait > del && create > wait, "DELETE → espera (com limite) → nova aba");
  assert.match(body, /setTimeout\(r, 2000\)/, "a espera tem limite: Mac fora do ar não trava a tela");
  assert.match(body, /if \(tabs\.length === 0\) createTab\(null, null, true\)/, "não duplica se outra aba surgiu na espera");
});
