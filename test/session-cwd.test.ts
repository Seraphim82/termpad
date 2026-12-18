/** Item 8: pasta inicial de uma aba nova (`cwd` no /ws), sempre dentro da raiz de arquivos. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { WebSocket } from "ws";
import { resolveSessionCwd } from "../src/session-cwd.ts";
import { SessionManager } from "../src/sessions.ts";
import { createServer } from "../src/server.ts";
import { FakePty } from "./helpers.ts";

function tree() {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "termpad-cwd-")));
  const root = join(base, "root");
  const outside = join(base, "fora");
  mkdirSync(join(root, "proj", "sub"), { recursive: true });
  mkdirSync(join(root, ".ssh"));
  mkdirSync(outside);
  writeFileSync(join(root, "arquivo.txt"), "x");
  symlinkSync(outside, join(root, "atalho-fora"));
  symlinkSync(join(root, "proj"), join(root, "atalho-dentro"));
  return { base, root, outside, done: () => rmSync(base, { recursive: true, force: true }) };
}

test("resolveSessionCwd: nada pedido = pasta padrão sem aviso", () => {
  const t = tree();
  try {
    assert.deepEqual(resolveSessionCwd(t.root, null), { kind: "none" });
    assert.deepEqual(resolveSessionCwd(t.root, undefined), { kind: "none" });
    assert.deepEqual(resolveSessionCwd(t.root, ""), { kind: "none" });
    assert.deepEqual(resolveSessionCwd(undefined, null), { kind: "none" });
  } finally {
    t.done();
  }
});

test("resolveSessionCwd: aceita pasta dentro da raiz (relativa, ~/, absoluta, a própria raiz, symlink interno)", () => {
  const t = tree();
  try {
    const proj = join(t.root, "proj");
    assert.deepEqual(resolveSessionCwd(t.root, "proj"), { kind: "ok", cwd: proj });
    assert.deepEqual(resolveSessionCwd(t.root, "~/proj/sub"), { kind: "ok", cwd: join(proj, "sub") });
    assert.deepEqual(resolveSessionCwd(t.root, proj), { kind: "ok", cwd: proj });
    assert.deepEqual(resolveSessionCwd(t.root, "~"), { kind: "ok", cwd: t.root });
    assert.deepEqual(resolveSessionCwd(t.root, "atalho-dentro"), { kind: "ok", cwd: proj });
  } finally {
    t.done();
  }
});

test("resolveSessionCwd: recusa fora da raiz, .., symlink que escapa, protegida, arquivo, inexistente, controle e sem raiz", () => {
  const t = tree();
  try {
    for (const raw of [
      t.outside,
      "../fora",
      "proj/../../fora",
      "atalho-fora",
      ".ssh",
      "arquivo.txt",
      "nao-existe",
      "proj\nrm -rf ~",
      "proj\x00",
      "/",
      "x".repeat(2000),
    ]) {
      assert.deepEqual(resolveSessionCwd(t.root, raw), { kind: "refused" }, JSON.stringify(raw.slice(0, 40)));
    }
    assert.deepEqual(resolveSessionCwd(undefined, "proj"), { kind: "refused" });
  } finally {
    t.done();
  }
});

test("SessionManager: cwd só vale para a sessão nova; a existente fica onde está", () => {
  const calls: Array<string | undefined> = [];
  const mgr = new SessionManager((c, r, _id, _nonce, cwd) => {
    calls.push(cwd);
    return new FakePty(c, r);
  }, { ttlMs: 60_000, scrollbackChars: 1000 });
  const a = mgr.getOrCreate(null, 80, 24, "/pasta/a");
  const again = mgr.getOrCreate(a.id, 80, 24, "/pasta/b");
  assert.equal(again, a);
  mgr.getOrCreate(null, 80, 24);
  assert.deepEqual(calls, ["/pasta/a", undefined]);
  mgr.disposeAll();
});

type Msg = { t: string; [k: string]: unknown };

async function startServer(filesDir: string | undefined) {
  const TOKEN = "token-cwd-de-teste-1234567890";
  const spawned: Array<{ pty: FakePty; cwd: string | undefined }> = [];
  const srv = createServer({
    token: TOKEN,
    spawn: (c, r, _id, _nonce, cwd) => {
      const pty = new FakePty(c, r);
      spawned.push({ pty, cwd });
      return pty;
    },
    sessionTtlMs: 60_000,
    scrollbackChars: 1000,
    filesDir,
  });
  await new Promise<void>((r) => srv.http.listen(0, "127.0.0.1", r));
  const base = `127.0.0.1:${(srv.http.address() as AddressInfo).port}`;
  async function open(params: Record<string, string>) {
    const q = new URLSearchParams({ token: TOKEN, cols: "80", rows: "24", ...params });
    const ws = new WebSocket(`ws://${base}/ws?${q}`);
    const msgs: Msg[] = [];
    ws.on("message", (d) => msgs.push(JSON.parse(d.toString())));
    await new Promise((res, rej) => { ws.on("open", res); ws.on("error", rej); });
    for (let i = 0; i < 100 && !msgs.some((m) => m.t === "s"); i++) await new Promise((r) => setTimeout(r, 10));
    const head = msgs.find((m) => m.t === "s");
    assert.ok(head, "sem { t: s }");
    return { ws, head };
  }
  return { srv, spawned, open };
}

test("/ws?cwd=: sessão nova nasce na pasta; pasta inválida abre na padrão com cw: refused", async () => {
  const t = tree();
  const s = await startServer(t.root);
  try {
    const ok = await s.open({ cwd: "proj/sub" });
    assert.equal(s.spawned.at(-1)!.cwd, join(t.root, "proj", "sub"));
    assert.equal(ok.head.cw, undefined);
    ok.ws.close();

    for (const bad of ["../fora", "atalho-fora", ".ssh", "nao-existe"]) {
      const r = await s.open({ cwd: bad });
      assert.equal(s.spawned.at(-1)!.cwd, undefined, bad);
      assert.equal(r.head.cw, "refused", bad);
      r.ws.close();
    }

    const plain = await s.open({});
    assert.equal(s.spawned.at(-1)!.cwd, undefined);
    assert.equal(plain.head.cw, undefined);
    plain.ws.close();
  } finally {
    await s.srv.close();
    t.done();
  }
});

test("/ws?cwd=: reconectar numa sessão viva ignora o cwd (não cria shell, não avisa)", async () => {
  const t = tree();
  const s = await startServer(t.root);
  try {
    const first = await s.open({ cwd: "proj" });
    const id = String(first.head.id);
    first.ws.close();
    const count = s.spawned.length;
    const again = await s.open({ session: id, cwd: "../fora" });
    assert.equal(again.head.id, id);
    assert.equal(again.head.cw, undefined);
    assert.equal(s.spawned.length, count);
    again.ws.close();
  } finally {
    await s.srv.close();
    t.done();
  }
});

test("/ws?cwd=: sem raiz de arquivos configurada, qualquer cwd é recusado", async () => {
  const s = await startServer(undefined);
  try {
    const r = await s.open({ cwd: tmpdir() });
    assert.equal(s.spawned.at(-1)!.cwd, undefined);
    assert.equal(r.head.cw, "refused");
    r.ws.close();
  } finally {
    await s.srv.close();
  }
});
