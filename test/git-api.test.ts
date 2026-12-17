/**
 * Rotas /api/git/* (TermPad 2.0, item 5): autenticação, repositório da aba, fluxo revisar → preparar →
 * commit → push pela API, e recusas (repositório trocado, configuração perigosa, corpo grande).
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { createServer, type ServerOptions } from "../src/server.ts";
import { safeGitEnv } from "../src/git-safe.ts";
import { FakePty } from "./helpers.ts";

const TOKEN = "git-token-seguro-1234567890";
const auth = { Authorization: `Bearer ${TOKEN}` };
const json = { ...auth, "Content-Type": "application/json" };

let base = "";
const savedEnv: Record<string, string | undefined> = {};
before(() => {
  base = mkdtempSync(join(tmpdir(), "termpad-git-api-"));
  const globalCfg = join(base, "gitconfig");
  writeFileSync(globalCfg, "[user]\n\tname = Teste\n\temail = teste@example.invalid\n[init]\n\tdefaultBranch = main\n");
  for (const k of ["GIT_CONFIG_GLOBAL", "GIT_CONFIG_NOSYSTEM"]) savedEnv[k] = process.env[k];
  process.env.GIT_CONFIG_GLOBAL = globalCfg;
  process.env.GIT_CONFIG_NOSYSTEM = "1";
});
after(() => {
  for (const [k, v] of Object.entries(savedEnv)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  rmSync(base, { recursive: true, force: true });
});

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, env: safeGitEnv(), encoding: "utf8" });
}

let n = 0;
async function start(extra: Partial<ServerOptions> = {}, cwdOf: (top: string) => string | null = () => null) {
  const root = join(base, `root${++n}`);
  const top = join(root, "proj");
  mkdirSync(join(top, "src"), { recursive: true });
  git(top, "init", "-q");
  writeFileSync(join(top, "README.md"), "um\n");
  git(top, "add", ".");
  git(top, "commit", "-q", "-m", "primeiro");
  const srv = createServer({
    token: TOKEN,
    spawn: (c, r) => Object.assign(new FakePty(c, r), { pid: 4242 }),
    sessionTtlMs: 60_000,
    scrollbackChars: 1000,
    filesDir: root,
    processCwd: async () => cwdOf(top),
    ...extra,
  });
  await new Promise<void>((r) => srv.http.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${(srv.http.address() as AddressInfo).port}`;
  return {
    root,
    top,
    url,
    srv,
    get: (path: string) => fetch(url + path, { headers: auth }),
    post: (path: string, body: unknown) => fetch(url + path, { method: "POST", headers: json, body: JSON.stringify(body) }),
    stop: () => srv.close(),
  };
}

test("rotas /api/git/* exigem token (401)", async () => {
  const s = await start();
  try {
    for (const [method, path] of [
      ["GET", "/api/git/status"],
      ["GET", "/api/git/diff?repo=proj&path=README.md"],
      ["POST", "/api/git/stage"],
      ["POST", "/api/git/unstage"],
      ["POST", "/api/git/commit"],
      ["POST", "/api/git/push"],
    ]) {
      const r = await fetch(s.url + path, { method, body: method === "GET" ? undefined : "{}" });
      assert.equal(r.status, 401, `${method} ${path}`);
      const wrong = await fetch(s.url + path, { method, headers: { Authorization: "Bearer errado" }, body: method === "GET" ? undefined : "{}" });
      assert.equal(wrong.status, 401);
    }
  } finally {
    await s.stop();
  }
});

test("sem raiz de arquivos ou com git: false as rotas dão 503; rota desconhecida 404", async () => {
  for (const extra of [{ filesDir: undefined }, { git: false as const }]) {
    const s = await start(extra);
    try {
      const r = await s.get("/api/git/status?path=~/proj");
      assert.equal(r.status, 503);
      assert.equal((await r.json()).error, "git_disabled");
    } finally {
      await s.stop();
    }
  }
  const s = await start();
  try {
    assert.equal((await s.get("/api/git/nada")).status, 404);
    assert.equal((await fetch(`${s.url}/api/git/status`, { method: "DELETE", headers: auth })).status, 404);
  } finally {
    await s.stop();
  }
});

test("status pela pasta atual da aba (subpasta do repositório) e pelo caminho digitado", async () => {
  const s = await start({}, (top) => join(top, "src"));
  try {
    const id = s.srv.sessions.getOrCreate(null, 80, 24).id;
    writeFileSync(join(s.top, "README.md"), "dois\n");
    let r = await s.get(`/api/git/status?session=${encodeURIComponent(id)}`);
    assert.equal(r.status, 200);
    let data = await r.json();
    assert.equal(data.repo, "proj");
    assert.equal(data.branch.head, "main");
    assert.deepEqual(data.entries.map((e: { path: string; worktree: string }) => [e.path, e.worktree]), [["README.md", "M"]]);
    assert.match(data.stagedPrint, /^[0-9a-f]{32}$/);

    r = await s.get("/api/git/status?path=~/proj/src");
    assert.equal((await r.json()).repo, "proj");
    r = await s.get("/api/git/status?path=/etc");
    assert.equal(r.status, 403);
    mkdirSync(join(s.root, "solto"));
    r = await s.get("/api/git/status?path=~/solto");
    assert.equal(r.status, 404);
    data = await r.json();
    assert.equal(data.error, "not_a_repo");
  } finally {
    await s.stop();
  }
});

test("fluxo completo pela API: diff → preparar → commit (com impressão) → push para remoto local", async () => {
  const s = await start();
  try {
    const remote = join(base, `remoto${n}.git`);
    execFileSync("git", ["init", "-q", "--bare", remote], { env: safeGitEnv() });
    git(s.top, "remote", "add", "origin", remote);
    writeFileSync(join(s.top, "README.md"), "um\ndois\n");

    const d = await s.get("/api/git/diff?repo=proj&path=README.md");
    assert.equal(d.status, 200);
    assert.match((await d.json()).diff, /^\+dois$/m);

    assert.equal((await s.post("/api/git/stage", { repo: "proj", paths: ["README.md"] })).status, 200);
    const staged = await s.get("/api/git/diff?repo=proj&path=README.md&staged=1");
    assert.match((await staged.json()).diff, /^\+dois$/m);

    let st = await (await s.get("/api/git/status?path=~/proj")).json();
    const c = await s.post("/api/git/commit", { repo: "proj", message: "acrescenta dois", expect: st.stagedPrint });
    assert.equal(c.status, 200);
    const commit = await c.json();
    assert.equal(commit.summary, "acrescenta dois");

    st = await (await s.get("/api/git/status?path=~/proj")).json();
    assert.equal(st.remote.name, "origin");
    const bad = await s.post("/api/git/push", { repo: "proj", branch: "main", oid: "0".repeat(40) });
    assert.equal(bad.status, 409);
    assert.equal((await bad.json()).error, "head_changed");
    const p = await s.post("/api/git/push", { repo: "proj", branch: "main", oid: st.branch.oid });
    assert.equal(p.status, 200, await p.clone().text());
    assert.equal((await p.json()).ref, "refs/heads/main");
    assert.equal(execFileSync("git", ["--git-dir", remote, "rev-parse", "main"], { encoding: "utf8", env: safeGitEnv() }).trim(), commit.oid);
  } finally {
    await s.stop();
  }
});

test("commit barrado pelo hook do TermPad volta 422 com o motivo", async () => {
  const s = await start();
  try {
    writeFileSync(join(s.top, "m.ts"), "<<<<<<< HEAD\n");
    await s.post("/api/git/stage", { repo: "proj", paths: ["m.ts"] });
    const st = await (await s.get("/api/git/status?path=~/proj")).json();
    const c = await s.post("/api/git/commit", { repo: "proj", message: "mensagem boa", expect: st.stagedPrint });
    assert.equal(c.status, 422);
    const body = await c.json();
    assert.equal(body.error, "commit_blocked");
    assert.match(body.detail, /\[conflito\] m\.ts:1/);
  } finally {
    await s.stop();
  }
});

test("repositório pedido diferente do achado (subpasta), corpo inválido ou grande demais são recusados", async () => {
  const s = await start();
  try {
    let r = await s.post("/api/git/stage", { repo: "proj/src", paths: ["README.md"] });
    assert.equal(r.status, 409);
    assert.equal((await r.json()).error, "repo_changed");
    r = await s.get("/api/git/diff?repo=proj/src&path=README.md");
    assert.equal(r.status, 409);
    r = await s.post("/api/git/stage", { paths: ["README.md"] });
    assert.equal(r.status, 400);
    r = await fetch(`${s.url}/api/git/commit`, { method: "POST", headers: json, body: "não é json" });
    assert.equal(r.status, 400);
    r = await fetch(`${s.url}/api/git/commit`, { method: "POST", headers: json, body: JSON.stringify({ repo: "proj", message: "x".repeat(300_000) }) });
    assert.equal(r.status, 413);
  } finally {
    await s.stop();
  }
});

test("configuração local perigosa: 422 com as chaves (para o iPad explicar), sem rodar nada", async () => {
  const s = await start();
  try {
    git(s.top, "config", "filter.x.clean", "touch /tmp/nunca-termpad");
    const r = await s.get("/api/git/status?path=~/proj");
    assert.equal(r.status, 422);
    assert.deepEqual(await r.json(), { error: "unsafe_repo_config", keys: ["filter.x.clean"] });
  } finally {
    await s.stop();
  }
});

test(".env aparece no status, mas diff e preparar dão 403", async () => {
  const s = await start();
  try {
    writeFileSync(join(s.top, ".env"), "SENHA=1\n");
    const st = await (await s.get("/api/git/status?path=~/proj")).json();
    assert.equal(st.entries.find((e: { path: string }) => e.path === ".env")?.protected, true);
    assert.equal((await s.get("/api/git/diff?repo=proj&path=.env")).status, 403);
    assert.equal((await s.post("/api/git/stage", { repo: "proj", paths: [".env"] })).status, 403);
  } finally {
    await s.stop();
  }
});
