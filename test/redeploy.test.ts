import { test, after } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, readFileSync, rmSync, statSync, existsSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { createRedeployRunner, redactForDisplay, type RedeployRunner } from "../src/redeploy.ts";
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

test("createRedeployRunner roda o comando fixo uma vez por vez, aplica cooldown e grava log 0600", () => {
  const dir = mkdtempSync(join(tmpdir(), "termpad-redeploy-"));
  try {
    const f = fakeSpawn();
    const logPath = join(dir, "deploy.log");
    let clock = 1_000_000;
    const runner = createRedeployRunner({
      command: "/usr/bin/node",
      args: ["/proj/src/ios-deploy.ts"],
      cwd: "/proj",
      logPath,
      cooldownMs: 60_000,
      now: () => clock,
      spawn: f.spawn,
    });
    assert.equal(runner.isRunning(), false);
    assert.equal(runner.status().state, "idle");
    assert.deepEqual(runner.start("100.64.0.5"), { started: true });
    assert.equal(runner.isRunning(), true);
    assert.equal(runner.status().state, "running");
    assert.equal(runner.status().requestedBy, "100.64.0.5");
    assert.deepEqual(f.calls, [{ cmd: "/usr/bin/node", args: ["/proj/src/ios-deploy.ts"], cwd: "/proj" }]);
    assert.equal(statSync(logPath).mode & 0o777, 0o600);
    assert.match(readFileSync(logPath, "utf8"), /redeploy solicitado por 100\.64\.0\.5/);

    // Segundo toque enquanto roda: não dispara outro build.
    assert.deepEqual(runner.start("100.64.0.5"), { started: false, reason: "already_running" });
    assert.equal(f.calls.length, 1);

    // Terminou com sucesso: entra em cooldown de 60s.
    f.children[0]!.emit("exit", 0);
    assert.equal(runner.isRunning(), false);
    assert.equal(runner.status().state, "succeeded");
    assert.equal(runner.status().exitCode, 0);
    const cool = runner.start("100.64.0.5");
    assert.equal(cool.started, false);
    if (!cool.started) assert.equal(cool.reason, "cooldown");

    // Após passar o cooldown: libera para rodar de novo e registra falha quando erro.
    clock += 61_000;
    assert.deepEqual(runner.start("ts:user"), { started: true });
    f.children[1]!.emit("error", new Error("ENOENT"));
    assert.equal(runner.isRunning(), false);
    assert.equal(runner.status().state, "failed");
    assert.equal(runner.status().exitCode, 1);
    assert.match(runner.status().tail, /redeploy solicitado por ts:user/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

const TOKEN = "token-redeploy-1234567890";
let fakeRunning = false;
let fakeCooldown = false;
const starts: string[] = [];
const fakeRunner: RedeployRunner = {
  isRunning: () => fakeRunning,
  status: () => ({
    state: fakeRunning ? "running" : "failed",
    startedAt: "2026-11-30T12:00:00.000Z",
    finishedAt: fakeRunning ? null : "2026-11-30T12:01:00.000Z",
    exitCode: fakeRunning ? null : 1,
    requestedBy: starts.at(-1) ?? null,
    tail: "iPad inacessível",
  }),
  start: (requester = "unknown") => {
    if (fakeRunning) return { started: false, reason: "already_running" };
    if (fakeCooldown) return { started: false, reason: "cooldown", retryAfterSec: 45 };
    fakeRunning = true;
    starts.push(requester);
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

test("GET /api/redeploy/status exige token, retorna status + tail e POST respeita cooldown (429)", async () => {
  assert.equal((await fetch(`http://${base1}/api/redeploy/status`)).status, 401);
  assert.equal((await fetch(`http://${base2}/api/redeploy/status`, { headers: auth })).status, 503);

  fakeRunning = false;
  fakeCooldown = true;
  const cd = await fetch(`http://${base1}/api/redeploy`, { method: "POST", headers: auth });
  assert.equal(cd.status, 429);
  assert.deepEqual(await cd.json(), { error: "cooldown", retryAfterSec: 45 });
  fakeCooldown = false;

  const st = await fetch(`http://${base1}/api/redeploy/status`, { headers: auth });
  assert.equal(st.status, 200);
  const body = (await st.json()) as { state: string; exitCode: number; tail: string };
  assert.equal(body.state, "failed");
  assert.equal(body.exitCode, 1);
  assert.match(body.tail, /iPad inacessível/);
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

test("depois de uma FALHA a espera para tentar de novo é curta (10 s); depois de sucesso continua 60 s", () => {
  const dir = mkdtempSync(join(tmpdir(), "termpad-redeploy-fail-"));
  try {
    const f = fakeSpawn();
    let clock = 5_000_000;
    const runner = createRedeployRunner({
      command: "/usr/bin/node", args: ["x"], cwd: "/proj", logPath: join(dir, "deploy.log"),
      cooldownMs: 60_000, failureCooldownMs: 10_000, now: () => clock, spawn: f.spawn,
    });
    assert.deepEqual(runner.start("a"), { started: true });
    f.children[0]!.emit("exit", 65); // falhou rápido (ex.: iPad em outro Wi-Fi)
    clock += 5_000;
    const cedo = runner.start("a");
    assert.equal(cedo.started, false);
    if (!cedo.started && cedo.reason === "cooldown") assert.equal(cedo.retryAfterSec, 5);
    clock += 5_001;
    assert.deepEqual(runner.start("a"), { started: true }, "10 s depois da falha já pode tentar de novo");
    f.children[1]!.emit("exit", 0);
    clock += 10_001;
    assert.equal(runner.start("a").started, false, "depois de sucesso o cooldown continua 60 s");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("erro síncrono ao iniciar o processo vira falha registrada (não derruba o servidor)", () => {
  const dir = mkdtempSync(join(tmpdir(), "termpad-redeploy-throw-"));
  try {
    const runner = createRedeployRunner({
      command: "/nao/existe", args: [], cwd: "/proj", logPath: join(dir, "deploy.log"),
      spawn: (() => { throw new Error("spawn EACCES"); }) as never,
    });
    const r = runner.start("a");
    assert.deepEqual(r, { started: false, reason: "spawn_failed" });
    assert.equal(runner.status().state, "failed");
    assert.equal(runner.status().exitCode, 1);
    assert.equal(runner.isRunning(), false);
    assert.match(readFileSync(join(dir, "deploy.log"), "utf8"), /spawn EACCES/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("POST /api/redeploy responde 500 quando o processo não consegue iniciar", async () => {
  const failing: RedeployRunner = {
    isRunning: () => false,
    status: () => ({ state: "failed", startedAt: null, finishedAt: null, exitCode: 1, requestedBy: null, tail: "" }),
    start: () => ({ started: false, reason: "spawn_failed" }),
  };
  const srv = createServer({ ...opts, redeploy: failing });
  await new Promise<void>((r) => srv.http.listen(0, "127.0.0.1", r));
  try {
    const port = (srv.http.address() as AddressInfo).port;
    const r = await fetch(`http://127.0.0.1:${port}/api/redeploy`, { method: "POST", headers: auth });
    assert.equal(r.status, 500);
    assert.deepEqual(await r.json(), { error: "spawn_failed" });
  } finally {
    await srv.close();
  }
});

test("redactForDisplay esconde e-mail, Team ID e nome de usuário do que vai para o iPad", () => {
  const raw = [
    'Signing Identity:     "Apple Development: fulano.silva@exemplo.com (ABCDE12345)"',
    "Provisioning Profile: iOS Team Provisioning Profile: com.example.termpad (N7Q2X4Z9K1)",
    "DEVELOPMENT_TEAM = ZZYYXX9988",
    "/Users/fulano/Desktop/meu-projeto/termpad/ios/build/x.app",
    "error: Unable to install (CoreDeviceError 4016)",
  ].join("\n");
  const out = redactForDisplay(raw);
  assert.doesNotMatch(out, /fulano\.silva@exemplo\.com|ABCDE12345|N7Q2X4Z9K1|ZZYYXX9988|\/Users\/fulano/);
  assert.match(out, /<e-mail>/);
  assert.match(out, /\(<team>\)/);
  assert.match(out, /DEVELOPMENT_TEAM = <team>/);
  assert.match(out, /~\/Desktop\/meu-projeto/);
  assert.match(out, /CoreDeviceError 4016/, "o erro útil continua visível");
  assert.equal(redactForDisplay("100.64.0.5"), "100.64.0.5");
});

test("status() devolve tail e requestedBy mascarados, mas o deploy.log no Mac fica completo", () => {
  const dir = mkdtempSync(join(tmpdir(), "termpad-redeploy-redact-"));
  try {
    const f = fakeSpawn();
    const logPath = join(dir, "deploy.log");
    const runner = createRedeployRunner({ command: "x", args: [], cwd: "/p", logPath, spawn: f.spawn });
    runner.start("ts:fulano.silva@exemplo.com");
    const st = runner.status();
    assert.equal(st.requestedBy, "ts:<e-mail>");
    assert.doesNotMatch(st.tail, /fulano\.silva@exemplo\.com/);
    assert.match(readFileSync(logPath, "utf8"), /fulano\.silva@exemplo\.com/, "o log local (0600) não é alterado");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("o resultado sobrevive a reiniciar o serviço, e o de um pedido antigo não vale para o novo", () => {
  const dir = mkdtempSync(join(tmpdir(), "termpad-redeploy-"));
  try {
    const f = fakeSpawn();
    let clock = Date.parse("2026-12-26T12:00:00Z");
    const resultPath = join(dir, "ios-deploy.json");
    const make = () => createRedeployRunner({ command: "/n", args: [], cwd: "/", logPath: join(dir, "deploy.log"), resultPath, now: () => clock, spawn: f.spawn });
    assert.equal(make().status().state, "idle", "sem arquivo, nada a dizer");

    writeFileSync(resultPath, JSON.stringify({ finishedAt: "2026-12-26T11:00:00.000Z", ok: true, expiresAt: "2027-01-02T11:00:00.000Z", message: "vale até 02/01, /Users/fulano/x" }));
    const runner = make();
    const st = runner.status();
    assert.equal(st.state, "succeeded");
    assert.equal(st.finishedAt, "2026-12-26T11:00:00.000Z");
    assert.equal(st.expiresAt, "2027-01-02T11:00:00.000Z");
    assert.equal(st.message, "vale até 02/01, ~/x", "sem o nome do usuário");

    runner.start("100.64.0.5");
    assert.equal(runner.status().state, "running");
    assert.equal(runner.status().message, null);
    clock += 5_000;
    f.children[0]!.emit("exit", 1);
    assert.equal(runner.status().state, "failed", "o sucesso das 11h não esconde a falha de agora");

    writeFileSync(resultPath, JSON.stringify({ finishedAt: new Date(clock).toISOString(), ok: false, expiresAt: null, message: "A busca pelo iPad não terminou" }));
    assert.equal(runner.status().message, "A busca pelo iPad não terminou");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("página: textos do pedido e do fim da reinstalação (o app vencido não abre, o Safari sim)", async () => {
  // @ts-ignore: módulo JS do navegador.
  const { redeployDone, redeployStartMessage } = await import("../public/redeploy.js");
  assert.match(redeployStartMessage(202), /começou/);
  assert.match(redeployStartMessage(429, { retryAfterSec: 9.2 }), /10 s/);
  assert.match(redeployStartMessage(429, null), /um pouco/);
  assert.match(redeployStartMessage(503), /Xcode/);
  assert.match(redeployStartMessage(0), /conexão/);
  for (const st of [null, {}, { state: "running" }, { state: "idle" }]) assert.equal(redeployDone(st), null);
  assert.deepEqual(redeployDone({ state: "succeeded", message: "vale até 02/01" }), { ok: true, text: "vale até 02/01" });
  assert.equal(redeployDone({ state: "failed" })?.ok, false);
  const app = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
  assert.match(app, /if \(id === "action:redeploy"\) \{\s*setPaletteMode\(\{ kind: "redeploy" \}\);/, "pede confirmação antes");
});
