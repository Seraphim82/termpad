import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { createServer, type ServerOptions } from "../src/server.ts";
import { contentVersion } from "../src/files.ts";
import { loadConfig, parseFilesDir } from "../src/config.ts";
import { FakePty } from "./helpers.ts";

const TOKEN = "files-token-seguro-1234567890";
const auth = { Authorization: `Bearer ${TOKEN}` };
const v = (s: string) => contentVersion(Buffer.from(s, "utf8"));

async function start(extra: Partial<ServerOptions> = {}) {
  const base = mkdtempSync(join(tmpdir(), "termpad-files-api-"));
  const root = join(base, "root");
  mkdirSync(root);
  const spawned: FakePty[] = [];
  const srv = createServer({
    token: TOKEN,
    spawn: (c, r) => {
      const p = Object.assign(new FakePty(c, r), { pid: 4242 });
      spawned.push(p);
      return p;
    },
    sessionTtlMs: 60_000,
    scrollbackChars: 1000,
    filesDir: root,
    backupDir: join(base, "backups"),
    ...extra,
  });
  await new Promise<void>((r) => srv.http.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${(srv.http.address() as AddressInfo).port}`;
  return {
    base,
    root,
    url,
    srv,
    async stop() {
      await srv.close();
      rmSync(base, { recursive: true, force: true });
    },
  };
}

test("rotas /api/files/* exigem token (401) em todos os métodos", async () => {
  const s = await start();
  try {
    writeFileSync(join(s.root, "a.txt"), "x");
    for (const [method, path] of [
      ["GET", "/api/files/list?path=~"],
      ["GET", "/api/files/read?path=a.txt"],
      ["PUT", "/api/files/write"],
      ["POST", "/api/files/undo"],
    ]) {
      const r = await fetch(s.url + path, { method, body: method === "GET" ? undefined : "{}" });
      assert.equal(r.status, 401, `${method} ${path}`);
    }
    const wrong = await fetch(`${s.url}/api/files/list`, { headers: { Authorization: "Bearer errado" } });
    assert.equal(wrong.status, 401);
  } finally {
    await s.stop();
  }
});

test("sem raiz configurada as rotas dão 503; sem pasta de backup o editor abre só para leitura e gravar dá 503", async () => {
  const off = await start({ filesDir: undefined });
  try {
    const r = await fetch(`${off.url}/api/files/list`, { headers: auth });
    assert.equal(r.status, 503);
    assert.deepEqual(await r.json(), { error: "files_disabled" });
  } finally {
    await off.stop();
  }
  const ro = await start({ backupDir: undefined });
  try {
    writeFileSync(join(ro.root, "a.txt"), "x");
    const read = await (await fetch(`${ro.url}/api/files/read?path=a.txt`, { headers: auth })).json();
    assert.equal(read.readOnly, true);
    const w = await fetch(`${ro.url}/api/files/write`, {
      method: "PUT",
      headers: auth,
      body: JSON.stringify({ path: "a.txt", text: "y", version: v("x") }),
    });
    assert.equal(w.status, 503);
    assert.equal(readFileSync(join(ro.root, "a.txt"), "utf8"), "x");
  } finally {
    await ro.stop();
  }
});

test("listar → abrir → salvar → 409 quando mudou por fora → desfazer, pela API", async () => {
  const s = await start();
  try {
    mkdirSync(join(s.root, "src"));
    writeFileSync(join(s.root, "src", "app.ts"), "const a = 1;\r\n");
    const list = await (await fetch(`${s.url}/api/files/list?path=${encodeURIComponent("~/src")}`, { headers: auth })).json();
    assert.deepEqual(list, { path: "src", entries: [{ name: "app.ts", kind: "file", size: 14 }], truncated: false });

    const opened = await (await fetch(`${s.url}/api/files/read?path=src/app.ts`, { headers: auth })).json();
    assert.equal(opened.text, "const a = 1;\r\n");
    assert.equal(opened.readOnly, false);

    const save = await fetch(`${s.url}/api/files/write`, {
      method: "PUT",
      headers: auth,
      body: JSON.stringify({ path: opened.path, text: "const a = 2; // 🚀\r\n", version: opened.version }),
    });
    assert.equal(save.status, 200);
    const saved = await save.json();
    assert.deepEqual(saved.warnings, []);
    assert.equal(readFileSync(join(s.root, "src", "app.ts"), "utf8"), "const a = 2; // 🚀\r\n");

    // Salvar de novo com a versão velha (o agente mudou no meio): 409 com a versão atual, nada gravado.
    const stale = await fetch(`${s.url}/api/files/write`, {
      method: "PUT",
      headers: auth,
      body: JSON.stringify({ path: opened.path, text: "por cima", version: opened.version }),
    });
    assert.equal(stale.status, 409);
    assert.deepEqual(await stale.json(), { error: "changed", version: saved.version });
    assert.equal(readFileSync(join(s.root, "src", "app.ts"), "utf8"), "const a = 2; // 🚀\r\n");

    const undo = await fetch(`${s.url}/api/files/undo`, {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ path: opened.path, version: saved.version }),
    });
    assert.equal(undo.status, 200);
    assert.equal(readFileSync(join(s.root, "src", "app.ts"), "utf8"), "const a = 1;\r\n");
  } finally {
    await s.stop();
  }
});

test("403 antes de 404 (não revela se segredo existe), binário 415, corpo grande 413, JSON ruim 400, rota desconhecida 404", async () => {
  const s = await start();
  try {
    mkdirSync(join(s.root, ".ssh"));
    writeFileSync(join(s.root, ".ssh", "id_rsa"), "k");
    writeFileSync(join(s.root, "img.png"), Buffer.from([0x89, 0x50, 0x00, 0x01]));
    writeFileSync(join(s.root, "a.txt"), "x");
    const get = (p: string) => fetch(`${s.url}${p}`, { headers: auth });
    assert.equal((await get("/api/files/read?path=~/.ssh/id_rsa")).status, 403);
    assert.equal((await get("/api/files/read?path=~/.ssh/nao-existe")).status, 403);
    assert.equal((await get("/api/files/read?path=../../etc/passwd")).status, 403);
    assert.equal((await get("/api/files/read?path=nao-existe.txt")).status, 404);
    assert.equal((await get("/api/files/read?path=img.png")).status, 415);
    assert.equal((await get("/api/files/read")).status, 400);
    assert.equal((await get("/api/files/nada")).status, 404);

    const big = await fetch(`${s.url}/api/files/write`, {
      method: "PUT",
      headers: { ...auth, "Content-Length": String(7 * 1024 * 1024) },
      body: "x".repeat(7 * 1024 * 1024),
    });
    assert.equal(big.status, 413);
    const bad = await fetch(`${s.url}/api/files/write`, { method: "PUT", headers: auth, body: "{nao e json" });
    assert.equal(bad.status, 400);
    const noText = await fetch(`${s.url}/api/files/write`, {
      method: "PUT",
      headers: auth,
      body: JSON.stringify({ path: "a.txt", version: v("x") }),
    });
    assert.equal(noText.status, 400);
    assert.equal(readFileSync(join(s.root, "a.txt"), "utf8"), "x");
  } finally {
    await s.stop();
  }
});

test("arquivo:linha relativo abre a partir da pasta atual da aba (pid do shell), sem sair da raiz", async () => {
  let asked: number | undefined;
  let cwd: string | null = null;
  const s = await start({
    processCwd: async (pid) => {
      asked = pid;
      return cwd;
    },
  });
  try {
    mkdirSync(join(s.root, "proj", "src"), { recursive: true });
    writeFileSync(join(s.root, "proj", "src", "x.ts"), "proj");
    mkdirSync(join(s.root, "src"));
    writeFileSync(join(s.root, "src", "x.ts"), "raiz");
    const aba1 = s.srv.sessions.getOrCreate(null, 80, 24).id;
    cwd = join(s.root, "proj");
    const r = await (await fetch(`${s.url}/api/files/read?path=src/x.ts&session=${aba1}`, { headers: auth })).json();
    assert.equal(asked, 4242);
    assert.equal(r.text, "proj");
    assert.equal(r.path, "proj/src/x.ts");

    // Aba desconhecida ou pasta não encontrada: relativo à raiz.
    const r2 = await (await fetch(`${s.url}/api/files/read?path=src/x.ts&session=nao-existe`, { headers: auth })).json();
    assert.equal(r2.text, "raiz");
    cwd = null;
    const r3 = await (await fetch(`${s.url}/api/files/read?path=src/x.ts&session=${aba1}`, { headers: auth })).json();
    assert.equal(r3.text, "raiz");

    // "../" a partir da pasta da aba não escapa da raiz.
    writeFileSync(join(s.base, "fora.txt"), "segredo de fora");
    cwd = join(s.root, "proj");
    const r4 = await fetch(`${s.url}/api/files/read?path=../../fora.txt&session=${aba1}`, { headers: auth });
    assert.equal(r4.status, 403);
    // Aba numa pasta fora da raiz: relativo dali também não sai.
    cwd = s.base;
    const r5 = await fetch(`${s.url}/api/files/read?path=fora.txt&session=${aba1}`, { headers: auth });
    assert.equal(r5.status, 403);
  } finally {
    await s.stop();
  }
});

test("config: raiz do editor é $HOME por padrão, aceita pasta explícita e 'off' desliga", () => {
  assert.equal(parseFilesDir(undefined, "/Users/eu"), "/Users/eu");
  assert.equal(parseFilesDir("  ", "/Users/eu"), "/Users/eu");
  assert.equal(parseFilesDir("/Users/eu/proj", "/Users/eu"), "/Users/eu/proj");
  for (const off of ["off", "OFF", "0", "false", "no"]) assert.equal(parseFilesDir(off, "/Users/eu"), undefined);
  const cfg = loadConfig({ HOME: "/Users/eu" }, { addresses: [] });
  assert.equal(cfg.filesDir, "/Users/eu");
  assert.equal(cfg.backupDir, "/Users/eu/.termpad/backups");
  assert.equal(loadConfig({ HOME: "/Users/eu", TERMPAD_FILES_DIR: "off" }, { addresses: [] }).filesDir, undefined);
});

test("abrir caminho: pasta relativa à aba lista certo; erro de relativo diz a pasta da aba só se ela estiver dentro da raiz", async () => {
  let cwd: string | null = null;
  const s = await start({ processCwd: async () => cwd });
  try {
    mkdirSync(join(s.root, "proj", "src"), { recursive: true });
    writeFileSync(join(s.root, "proj", "src", "app.ts"), "x");
    mkdirSync(join(s.root, ".ssh"));
    const aba = s.srv.sessions.getOrCreate(null, 80, 24).id;
    const get = (p: string) => fetch(`${s.url}${p}&session=${aba}`, { headers: auth });

    cwd = join(s.root, "proj");
    const list = await (await get("/api/files/list?path=src")).json();
    assert.equal(list.path, "proj/src");
    assert.deepEqual(list.entries.map((e: { name: string }) => e.name), ["app.ts"]);

    // Link antigo depois de um `cd src`: procura proj/src/src/app.ts e explica a partir de onde procurou.
    cwd = join(s.root, "proj", "src");
    const old = await get("/api/files/read?path=src/app.ts");
    assert.equal(old.status, 404);
    assert.deepEqual(await old.json(), { error: "not_found", base: "proj/src" });
    const oldDir = await get("/api/files/list?path=nada");
    assert.deepEqual(await oldDir.json(), { error: "not_found", base: "proj/src" });

    // Aba na própria raiz: base vazia ("~" no iPad).
    cwd = s.root;
    assert.deepEqual(await (await get("/api/files/read?path=x.ts")).json(), { error: "not_found", base: "" });

    // Aba fora da raiz ou em pasta protegida: não revela o caminho dela.
    cwd = s.base;
    assert.deepEqual(await (await get("/api/files/read?path=x.ts")).json(), { error: "forbidden_path" });
    cwd = join(s.root, ".ssh");
    assert.deepEqual(await (await get("/api/files/read?path=x.ts")).json(), { error: "forbidden_path" });

    // Sem aba: erro sem base (nada para explicar).
    const noTab = await fetch(`${s.url}/api/files/read?path=x.ts`, { headers: auth });
    assert.deepEqual(await noTab.json(), { error: "not_found" });
  } finally {
    await s.stop();
  }
});
