/** Item 8: rotas /api/workspaces (token, limites, pasta de cada aba sempre dentro da raiz). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { WebSocket } from "ws";
import { createServer, type ServerOptions } from "../src/server.ts";
import { FakePty } from "./helpers.ts";

const TOKEN = "workspaces-token-seguro-1234567890";
const auth = { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" };

async function start(extra: Partial<ServerOptions> = {}) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "termpad-ws-api-")));
  const root = join(base, "root");
  const outside = join(base, "fora");
  mkdirSync(join(root, "proj", "sub"), { recursive: true });
  mkdirSync(join(root, ".ssh"));
  mkdirSync(outside);
  symlinkSync(outside, join(root, "atalho-fora"));
  const file = join(base, "state", "workspaces.json");
  // pid → pasta atual do shell (o servidor pergunta isso ao salvar).
  const cwdOf = new Map<number, string>();
  let nextPid = 1000;
  const srv = createServer({
    token: TOKEN,
    spawn: (c, r) => Object.assign(new FakePty(c, r), { pid: nextPid++ }),
    sessionTtlMs: 60_000,
    scrollbackChars: 1000,
    filesDir: root,
    workspacesFile: file,
    processCwd: async (pid) => (pid ? cwdOf.get(pid) ?? null : null),
    ...extra,
  });
  await new Promise<void>((r) => srv.http.listen(0, "127.0.0.1", r));
  const port = (srv.http.address() as AddressInfo).port;
  const url = `http://127.0.0.1:${port}`;
  /** Abre uma aba (sessão) e diz em que pasta o "shell" dela está. */
  async function tab(dir: string | null): Promise<string> {
    const pid = nextPid;
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?token=${TOKEN}&cols=80&rows=24`);
    const id = await new Promise<string>((res, rej) => {
      ws.on("message", (d) => {
        const m = JSON.parse(d.toString());
        if (m.t === "s") res(m.id);
      });
      ws.on("error", rej);
    });
    ws.close();
    if (dir) cwdOf.set(pid, dir);
    return id;
  }
  const put = (body: unknown) =>
    fetch(`${url}/api/workspaces`, { method: "PUT", headers: auth, body: JSON.stringify(body) });
  return {
    root,
    outside,
    file,
    url,
    tab,
    put,
    async stop() {
      await srv.close();
      rmSync(base, { recursive: true, force: true });
    },
  };
}

test("/api/workspaces exige token em todos os métodos", async () => {
  const s = await start();
  try {
    for (const method of ["GET", "PUT", "DELETE"]) {
      const r = await fetch(`${s.url}/api/workspaces?name=a`, { method, body: method === "PUT" ? "{}" : undefined });
      assert.equal(r.status, 401, method);
      const wrong = await fetch(`${s.url}/api/workspaces?name=a`, { method, headers: { Authorization: "Bearer errado" } });
      assert.equal(wrong.status, 401, method);
    }
  } finally {
    await s.stop();
  }
});

test("sem arquivo configurado as rotas dão 503", async () => {
  const s = await start({ workspacesFile: undefined });
  try {
    const r = await fetch(`${s.url}/api/workspaces`, { headers: auth });
    assert.equal(r.status, 503);
  } finally {
    await s.stop();
  }
});

test("salvar guarda nome, pasta de cada aba (relativa à raiz), ativa e pares; listar devolve; apagar tira", async () => {
  const s = await start();
  try {
    assert.deepEqual(await (await fetch(`${s.url}/api/workspaces`, { headers: auth })).json(), { workspaces: [] });
    const a = await s.tab(join(s.root, "proj", "sub"));
    const b = await s.tab(s.root);
    const c = await s.tab(null);
    const r = await s.put({
      name: "Meu projeto",
      tabs: [{ session: a, name: "app" }, { session: b, name: "raiz" }, { session: c, name: "sem pasta" }],
      active: 0,
      pairs: [[1, 0]],
    });
    assert.equal(r.status, 200);
    const expected = {
      name: "Meu projeto",
      tabs: [
        { name: "app", dir: "~/proj/sub" },
        { name: "raiz", dir: "~" },
        { name: "sem pasta", dir: null },
      ],
      active: 0,
      pairs: [[1, 0]],
    };
    assert.deepEqual((await r.json()).workspace, expected);
    assert.deepEqual(await (await fetch(`${s.url}/api/workspaces`, { headers: auth })).json(), { workspaces: [expected] });
    const onDisk = readFileSync(s.file, "utf8");
    assert.ok(!onDisk.includes(a), "id de sessão não vai para o disco");

    const del = await fetch(`${s.url}/api/workspaces?name=${encodeURIComponent("meu PROJETO")}`, { method: "DELETE", headers: auth });
    assert.equal(del.status, 200);
    assert.deepEqual((await del.json()).workspaces, []);
    const again = await fetch(`${s.url}/api/workspaces?name=x`, { method: "DELETE", headers: auth });
    assert.equal(again.status, 404);
  } finally {
    await s.stop();
  }
});

test("aba fora da raiz, em pasta protegida ou por symlink que escapa é salva sem pasta (null)", async () => {
  const s = await start();
  try {
    const out = await s.tab(s.outside);
    const ssh = await s.tab(join(s.root, ".ssh"));
    const link = await s.tab(join(s.root, "atalho-fora"));
    const unknown = "0b7f4c2e-1111-4a2b-9c3d-123456789abc"; // sessão que não existe
    const r = await s.put({
      name: "x",
      tabs: [{ session: out, name: "a" }, { session: ssh, name: "b" }, { session: link, name: "c" }, { session: unknown, name: "d" }],
      active: 0,
    });
    assert.equal(r.status, 200);
    assert.deepEqual((await r.json()).workspace.tabs.map((t: { dir: unknown }) => t.dir), [null, null, null, null]);
  } finally {
    await s.stop();
  }
});

test("corpo inválido ou grande demais = 400; método estranho = 405", async () => {
  const s = await start();
  try {
    assert.equal((await s.put({ name: "", tabs: [{ name: "a" }], active: 0 })).status, 400);
    assert.equal((await s.put({ name: "x", tabs: [{ name: "a", session: "../../etc" }], active: 0 })).status, 400);
    const big = await fetch(`${s.url}/api/workspaces`, { method: "PUT", headers: auth, body: "x".repeat(20 * 1024) }).catch(() => null);
    assert.ok(!big || big.status === 400, `status ${big?.status}`);
    assert.equal((await fetch(`${s.url}/api/workspaces?name=`, { method: "DELETE", headers: auth })).status, 400);
    assert.equal((await fetch(`${s.url}/api/workspaces`, { method: "POST", headers: auth, body: "{}" })).status, 405);
  } finally {
    await s.stop();
  }
});

test("arquivo ilegível: lista vem vazia com aviso e salvar/apagar não sobrescrevem (409)", async () => {
  const s = await start();
  try {
    mkdirSync(join(s.file, ".."), { recursive: true });
    writeFileSync(s.file, "{ arquivo meu, editado à mão");
    const list = await (await fetch(`${s.url}/api/workspaces`, { headers: auth })).json();
    assert.deepEqual(list, { workspaces: [], unreadable: true });
    assert.equal((await s.put({ name: "x", tabs: [{ name: "a" }], active: 0 })).status, 409);
    assert.equal((await fetch(`${s.url}/api/workspaces?name=x`, { method: "DELETE", headers: auth })).status, 409);
    assert.equal(readFileSync(s.file, "utf8"), "{ arquivo meu, editado à mão");
  } finally {
    await s.stop();
  }
});

test("lista cheia: salvar um novo dá 409; regravar um que já existe continua valendo", async () => {
  const s = await start();
  try {
    for (let i = 0; i < 20; i++) assert.equal((await s.put({ name: `w${i}`, tabs: [{ name: "a" }], active: 0 })).status, 200);
    const full = await s.put({ name: "novo", tabs: [{ name: "a" }], active: 0 });
    assert.equal(full.status, 409);
    assert.deepEqual(await full.json(), { error: "too_many" });
    assert.equal((await s.put({ name: "W5", tabs: [{ name: "b" }], active: 0 })).status, 200);
  } finally {
    await s.stop();
  }
});
