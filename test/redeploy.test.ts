import { test, after } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync, statSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { createRedeployRunner, type RedeployRunner } from "../src/redeploy.ts";
import { createServer } from "../src/server.ts";
import { FakePty } from "./helpers.ts";

/** spawn falso: guarda as chamadas e deixa o teste decidir quando o processo termina. */
function fakeSpawn() {
  const calls: { cmd: string; args: string[]; cwd?: string }[] = [];
  const children: EventEmitter[] = [];
  const spawn = ((cmd: string, args: string[], opts: { cwd?: string }) => {
    calls.push({ cmd, args, cwd: opts.cwd });
    const child = new EventEmitter();
    children.push(child);
    return child;
  }) as never;
  return { spawn, calls, children };
}

test("createRedeployRunner roda o comando fixo uma vez por vez e grava log 0600", () => {
  const dir = mkdtempSync(join(tmpdir(), "termpad-redeploy-"));
  try {
    const f = fakeSpawn();
    const logPath = join(dir, "deploy.log");
    const runner = createRedeployRunner({
      command: "/usr/bin/node",
      args: ["/proj/src/ios-deploy.ts"],
      cwd: "/proj",
      logPath,
      spawn: f.spawn,
    });
    assert.equal(runner.isRunning(), false);
    assert.deepEqual(runner.start(), { started: true });
    assert.equal(runner.isRunning(), true);
    assert.deepEqual(f.calls, [{ cmd: "/usr/bin/node", args: ["/proj/src/ios-deploy.ts"], cwd: "/proj" }]);
    assert.equal(statSync(logPath).mode & 0o777, 0o600);

    // Segundo toque enquanto roda: não dispara outro build.
    assert.deepEqual(runner.start(), { started: false, reason: "already_running" });
    assert.equal(f.calls.length, 1);

    // Terminou: libera para rodar de novo.
    f.children[0]!.emit("exit", 0);
    assert.equal(runner.isRunning(), false);
    assert.deepEqual(runner.start(), { started: true });
    // Erro ao iniciar também libera.
    f.children[1]!.emit("error", new Error("ENOENT"));
    assert.equal(runner.isRunning(), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

const TOKEN = "token-redeploy-1234567890";
let fakeRunning = false;
const starts: number[] = [];
const fakeRunner: RedeployRunner = {
  isRunning: () => fakeRunning,
  start: () => {
    if (fakeRunning) return { started: false, reason: "already_running" };
    fakeRunning = true;
    starts.push(Date.now());
    return { started: true };
  },
};
const opts = { token: TOKEN, spawn: (c: number, r: number) => new FakePty(c, r), sessionTtlMs: 60_000, scrollbackChars: 10_000 };
const withRunner = createServer({ ...opts, redeploy: fakeRunner });
const withoutRunner = createServer(opts);
await new Promise<void>((r) => withRunner.http.listen(0, "127.0.0.1", r));
await new Promise<void>((r) => withoutRunner.http.listen(0, "127.0.0.1", r));
const base1 = `127.0.0.1:${(withRunner.http.address() as AddressInfo).port}`;
const base2 = `127.0.0.1:${(withoutRunner.http.address() as AddressInfo).port}`;
after(() => Promise.all([withRunner.close(), withoutRunner.close()]));
const auth = { Authorization: `Bearer ${TOKEN}` };

test("POST /api/redeploy exige token e não dispara nada sem ele", async () => {
  assert.equal((await fetch(`http://${base1}/api/redeploy`, { method: "POST" })).status, 401);
  assert.equal(
    (await fetch(`http://${base1}/api/redeploy`, { method: "POST", headers: { Authorization: "Bearer errado" } })).status,
    401,
  );
  assert.equal(starts.length, 0);
});

test("POST /api/redeploy inicia (202) e recusa um segundo enquanto roda (409)", async () => {
  const r1 = await fetch(`http://${base1}/api/redeploy`, { method: "POST", headers: auth });
  assert.equal(r1.status, 202);
  assert.equal(r1.headers.get("x-frame-options"), "DENY");
  assert.deepEqual(await r1.json(), { status: "started" });
  const r2 = await fetch(`http://${base1}/api/redeploy`, { method: "POST", headers: auth });
  assert.equal(r2.status, 409);
  assert.deepEqual(await r2.json(), { error: "already_running" });
  assert.equal(starts.length, 1);
  assert.equal((await fetch(`http://${base1}/api/redeploy`, { headers: auth })).status, 404, "GET não dispara");
});

test("POST /api/redeploy responde 503 quando o Mac não oferece reinstalação", async () => {
  const r = await fetch(`http://${base2}/api/redeploy`, { method: "POST", headers: auth });
  assert.equal(r.status, 503);
  assert.deepEqual(await r.json(), { error: "redeploy_unavailable" });
});

test("main.ts só liga a reinstalação no macOS e grava o log em ~/.termpad/deploy.log", async () => {
  const { readFileSync } = await import("node:fs");
  const main = readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");
  assert.match(main, /createRedeployRunner\(/);
  assert.match(main, /process\.platform === "darwin"/);
  assert.match(main, /"deploy\.log"/);
  assert.match(main, /ios-deploy\.ts/);
  assert.ok(!existsSync("/proj"), "sanidade: o spawn falso nunca rodou nada de verdade");
});
