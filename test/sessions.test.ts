import { test } from "node:test";
import assert from "node:assert/strict";
import { Scrollback, SessionManager, type Viewer } from "../src/sessions.ts";
import { FakePty } from "./helpers.ts";

function setup(ttlMs = 60_000) {
  const ptys: FakePty[] = [];
  const mgr = new SessionManager((c, r) => {
    const p = new FakePty(c, r);
    ptys.push(p);
    return p;
  }, { ttlMs, scrollbackChars: 1000 });
  return { mgr, ptys };
}

function recorder() {
  const out: string[] = [];
  const exits: number[] = [];
  const v: Viewer = { output: (d) => out.push(d), exit: (c) => exits.push(c) };
  return { v, out, exits };
}

test("Scrollback guarda só o final, cortando em quebra de linha", () => {
  const sb = new Scrollback(10);
  sb.push("linha1\nlinha2\nlinha3\n");
  assert.equal(sb.value, "linha3\n");
  const raw = new Scrollback(5);
  raw.push("abcdefghij"); // sem \n: corte exato
  assert.equal(raw.value, "fghij");
});

test("cria sessão, repassa entrada e saída", () => {
  const { mgr, ptys } = setup();
  const s = mgr.getOrCreate(null, 100, 30);
  const r = recorder();
  s.attach(r.v);
  s.write("ls\r");
  assert.deepEqual(ptys[0]!.written, ["ls\r"]);
  assert.deepEqual(r.out, ["echo:ls\r"]);
  assert.deepEqual(ptys[0]!.size, [100, 30]);
  mgr.disposeAll();
});

test("reconectar com o id reaproveita a sessão e reenvia o histórico", () => {
  const { mgr, ptys } = setup();
  const s = mgr.getOrCreate(null, 80, 24);
  const a = recorder();
  s.attach(a.v);
  ptys[0]!.emit("claude rodando...");
  s.detach(a.v);
  ptys[0]!.emit(" ainda trabalhando"); // saída enquanto o iPad estava fora

  const again = mgr.getOrCreate(s.id, 120, 40);
  assert.equal(again, s);
  assert.equal(ptys.length, 1);
  assert.deepEqual(ptys[0]!.size, [120, 40]);
  const b = recorder();
  again.attach(b.v);
  assert.deepEqual(b.out, ["claude rodando... ainda trabalhando"]);
  mgr.disposeAll();
});

test("id desconhecido cria sessão nova", () => {
  const { mgr } = setup();
  const s = mgr.getOrCreate("nao-existe", 80, 24);
  assert.notEqual(s.id, "nao-existe");
  assert.equal(mgr.size, 1);
  mgr.disposeAll();
});

test("sessão sem ninguém expira após o TTL e mata o shell", async () => {
  const { mgr, ptys } = setup(20);
  const s = mgr.getOrCreate(null, 80, 24);
  const r = recorder();
  s.attach(r.v);
  s.detach(r.v);
  await new Promise((res) => setTimeout(res, 50));
  assert.equal(ptys[0]!.killed, true);
  assert.equal(mgr.size, 0);
});

test("sessão com alguém conectado não expira", async () => {
  const { mgr, ptys } = setup(20);
  const s = mgr.getOrCreate(null, 80, 24);
  s.attach(recorder().v);
  await new Promise((res) => setTimeout(res, 50));
  assert.equal(ptys[0]!.killed, false);
  mgr.disposeAll();
});

test("shell que termina avisa os visualizadores e some", () => {
  const { mgr, ptys } = setup();
  const s = mgr.getOrCreate(null, 80, 24);
  const r = recorder();
  s.attach(r.v);
  ptys[0]!.exit(3);
  assert.deepEqual(r.exits, [3]);
  assert.equal(mgr.size, 0);
  s.write("depois"); // ignorado, sem erro
  assert.deepEqual(ptys[0]!.written, []);
  assert.equal(ptys[0]!.killed, false); // já tinha saído sozinho
});

test("vários visualizadores veem a mesma saída", () => {
  const { mgr, ptys } = setup();
  const s = mgr.getOrCreate(null, 80, 24);
  const a = recorder(), b = recorder();
  s.attach(a.v); s.attach(b.v);
  ptys[0]!.emit("oi");
  assert.deepEqual([a.out, b.out], [["oi"], ["oi"]]);
  assert.equal(s.viewerCount, 2);
  mgr.disposeAll();
});

test("list, rename e kill gerenciam múltiplas sessões com nomes limpos", () => {
  const { mgr, ptys } = setup();
  const s1 = mgr.getOrCreate(null, 80, 24);
  const s2 = mgr.getOrCreate(null, 80, 24);
  assert.deepEqual(
    mgr.list().map((x) => x.name),
    ["zsh 1", "zsh 2"],
  );

  const renamed = mgr.rename(s1.id, "  claude   code  ");
  assert.equal(renamed?.name, "claude code");
  assert.equal(mgr.rename(s1.id, "   "), null);
  assert.equal(mgr.rename("nao-existe", "git"), null);

  const r = recorder();
  s2.attach(r.v);
  assert.equal(mgr.kill(s2.id), true);
  assert.equal(ptys[1]!.killed, true);
  assert.deepEqual(r.exits, [0]);
  assert.equal(mgr.kill(s2.id), false);
  assert.equal(mgr.size, 1);
  assert.deepEqual(
    mgr.list().map((x) => ({ id: x.id, name: x.name })),
    [{ id: s1.id, name: "claude code" }],
  );
  mgr.disposeAll();
});

test("blocos (item 7): cada sessão tem a sua chave, a mesma que vai para o shell", () => {
  const given: Array<string | undefined> = [];
  const mgr = new SessionManager((c, r, _id, nonce) => {
    given.push(nonce);
    return new FakePty(c, r);
  }, { ttlMs: 60_000, scrollbackChars: 1000 });
  const a = mgr.getOrCreate(null, 80, 24);
  const b = mgr.getOrCreate(null, 80, 24);
  assert.match(a.blocksNonce, /^[0-9a-f]{32}$/);
  assert.match(b.blocksNonce, /^[0-9a-f]{32}$/);
  assert.notEqual(a.blocksNonce, b.blocksNonce);
  assert.deepEqual(given, [a.blocksNonce, b.blocksNonce]);
  // Reconectar não cria shell nem troca a chave.
  assert.equal(mgr.getOrCreate(a.id, 80, 24).blocksNonce, a.blocksNonce);
  assert.equal(given.length, 2);
  // A chave não aparece na lista de sessões (/api/sessions).
  assert.ok(!JSON.stringify(mgr.list()).includes(a.blocksNonce));
  mgr.disposeAll();
});
