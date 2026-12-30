/**
 * Liberação temporária de porta (TermPad 2.0, item 6): o que é recusado, quando fecha sozinha, o
 * processo guarda e as rotas /api/ports. Usa um `tailscale` falso; nunca o de verdade.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer as createHttp } from "node:http";
import { createServer as createTcp, type AddressInfo, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildShareArgs, MAX_SHARES, parseServeState, PortShares, probeHttp, SHARE_GRACE_MS, SHARE_TTL_MS,
  type PortShareDeps, type ServeState,
} from "../src/port-share.ts";
import { portId, type PortEntry } from "../src/ports.ts";
import { createServer, type ServerOptions } from "../src/server.ts";
import { findTailscaleBinary } from "../src/tailscale-serve.ts";
import { FakePty } from "./helpers.ts";

const GUARD = fileURLToPath(new URL("../src/port-share-guard.ts", import.meta.url));
const TOKEN = "ports-token-seguro-1234567890";
let dir = "";
let cli = "";
let savedCli: string | undefined;

/** Imita o `tailscale` observado no Mac: `serve` fica em primeiro plano e a regra some ao sair. */
const FAKE = `#!${process.execPath}
const fs = require("node:fs"), path = require("node:path");
const dir = __dirname, a = process.argv.slice(2);
if (process.env.TAILSCALE_BE_CLI !== "1") { console.log("The Tailscale GUI failed to start: Cannot run Tailscale GUI. Another instance is already running."); process.exit(0); }
if (a[0] === "serve" && a[1] === "status") {
  const fg = {};
  for (const f of fs.readdirSync(dir)) if (f.startsWith("fg-")) fg[f] = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"));
  console.log(JSON.stringify({ Foreground: fg }));
} else if (a[0] === "serve") {
  fs.writeFileSync(path.join(dir, "env.json"), JSON.stringify({ args: a, env: Object.keys(process.env) }));
  if (fs.existsSync(path.join(dir, "disabled"))) { console.log("Serve is not enabled on your tailnet. https://login.tailscale.com/f/serve?node=segredo"); setInterval(() => {}, 1000); }
  else {
    const port = /--https=(\\d+)/.exec(a[1])[1], f = path.join(dir, "fg-" + port), tmp = path.join(dir, "tmp-" + port);
    fs.writeFileSync(tmp, JSON.stringify({ TCP: { [port]: { HTTPS: true } }, Web: { ["mac.exemplo.ts.net:" + port]: { Handlers: { "/": { Proxy: a[2] } } } } }));
    fs.renameSync(tmp, f);
    process.on("SIGTERM", () => { fs.rmSync(f, { force: true }); process.exit(0); });
    setInterval(() => {}, 1000);
  }
}
`;

before(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), "termpad-ports-")));
  mkdirSync(join(dir, "bin"));
  cli = join(dir, "bin", "tailscale");
  writeFileSync(cli, FAKE);
  chmodSync(cli, 0o755);
  savedCli = process.env.TERMPAD_TAILSCALE_CLI;
  process.env.TERMPAD_TAILSCALE_CLI = cli;
});
after(() => {
  if (savedCli === undefined) delete process.env.TERMPAD_TAILSCALE_CLI;
  else process.env.TERMPAD_TAILSCALE_CLI = savedCli;
  rmSync(dir, { recursive: true, force: true });
});

const CLI_ENV = { ...process.env, TAILSCALE_BE_CLI: "1" };
const ruleFile = (port: number) => join(dir, "bin", `fg-${port}`);
async function until(cond: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 200; i++) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  assert.fail(`não aconteceu: ${what}`);
}

function entry(port: number, over: Partial<PortEntry> = {}): PortEntry {
  const command = over.command ?? "node";
  const cwd = over.cwd === undefined ? "/u/proj" : over.cwd;
  return { id: portId(port, command, cwd), port, command, cwd, pids: [999_999], reach: "loopback", localHost: "127.0.0.1", ...over };
}

/** Guarda falso, sem processo: sai quando recebe SIGTERM. */
class FakeChild extends EventEmitter {
  pid = 1;
  exitCode: number | null = null;
  signalCode = null;
  stdin = null;
  stdout = new EventEmitter();
  stderr = new EventEmitter();
  kills: string[] = [];
  kill(sig: string) { this.kills.push(sig); this.die(); return true; }
  die() { if (this.exitCode === null) { this.exitCode = 0; this.emit("exit", 0); } }
}

const empty = (): ServeState => ({ rules: [], taken: new Set(), funnel: new Set() });
function setup(list: PortEntry[], over: Partial<PortShareDeps> = {}) {
  const w = { list, state: empty(), now: 1_000, spawned: [] as { port: number; host: string; child: FakeChild }[] };
  const svc = new PortShares({
    list: async () => w.list,
    serveState: async () => w.state,
    probe: async () => true,
    now: () => w.now,
    watchMs: 3_600_000, // as rondas são chamadas à mão
    spawn: (port, host) => {
      const child = new FakeChild();
      w.spawned.push({ port, host, child });
      const rule = { port, url: `https://mac.exemplo.ts.net:${port}/`, targetPort: port, target: `http://${host}:${port}`, foreground: true };
      w.state.rules.push(rule);
      w.state.taken.add(port);
      child.once("exit", () => { w.state.rules = w.state.rules.filter((r) => r !== rule); w.state.taken.delete(port); });
      return child as unknown as ChildProcess;
    },
    ...over,
  });
  return { w, svc };
}

test("buildShareArgs: só https em primeiro plano para loopback; nunca funnel nem --bg", () => {
  assert.deepEqual(buildShareArgs(5173, "127.0.0.1"), ["serve", "--https=5173", "http://127.0.0.1:5173"]);
  assert.deepEqual(buildShareArgs(5173, "[::1]"), ["serve", "--https=5173", "http://[::1]:5173"]);
  for (const bad of [0, 65536, 1.5, NaN]) assert.equal(buildShareArgs(bad, "127.0.0.1"), null);
  for (const bad of ["192.168.0.1", "exemplo.com", "", null, undefined]) assert.equal(buildShareArgs(80, bad), null);
});

test("parseServeState: regras do usuário, primeiro plano, Funnel, TCP e formatos estranhos", () => {
  const s = parseServeState(JSON.stringify({
    TCP: { 443: { HTTPS: true }, 8443: { HTTPS: true }, 80: { HTTP: true }, 2222: { TCPForward: "127.0.0.1:22" } },
    Web: {
      "mac.exemplo.ts.net:443": { Handlers: { "/": { Proxy: "http://127.0.0.1:7681" } } },
      "mac.exemplo.ts.net:8443": { Handlers: { "/": { Proxy: "http://localhost:7700/" } } },
      "mac.exemplo.ts.net:80": { Handlers: { "/": { Proxy: "http://[::1]:8000" } } },
      "mac.exemplo.ts.net:9000": { Handlers: { "/api": { Proxy: "http://127.0.0.1:1" } } },
      "evil.example:9001": { Handlers: { "/": { Proxy: "http://127.0.0.1:2" } } },
      "mac.exemplo.ts.net:9002": { Handlers: { "/": { Proxy: "http://10.0.0.1:3" } } },
    },
    AllowFunnel: { "mac.exemplo.ts.net:8443": true, "mac.exemplo.ts.net:443": false },
    Foreground: { x: { TCP: { 5000: { HTTPS: true } }, Web: { "mac.exemplo.ts.net:5000": { Handlers: { "/": { Proxy: "http://127.0.0.1:5000" } } } } } },
  }))!;
  assert.deepEqual(s.rules.map((r) => [r.url, r.targetPort, r.foreground]).sort(), [
    ["http://mac.exemplo.ts.net/", 8000, false],
    ["https://mac.exemplo.ts.net/", 7681, false],
    ["https://mac.exemplo.ts.net:5000/", 5000, true],
    ["https://mac.exemplo.ts.net:8443/", 7700, false],
  ]);
  assert.deepEqual([...s.taken].sort((a, b) => a - b), [80, 443, 2222, 5000, 8443, 9000, 9001, 9002]);
  assert.deepEqual([...s.funnel], [8443]);
  assert.equal(parseServeState("{}")!.taken.size, 0);
  assert.equal(parseServeState("null")!.taken.size, 0);
  for (const bad of ["", "oi", "[]", "1"]) assert.equal(parseServeState(bad), null, bad);
});

test("findTailscaleBinary: pula script (encerrar o script deixaria o programa órfão)", () => {
  const script = join(dir, "script");
  const bin = join(dir, "binario");
  writeFileSync(script, "#!/bin/sh\n");
  writeFileSync(bin, Buffer.from([0xcf, 0xfa, 0xed, 0xfe]));
  assert.equal(findTailscaleBinary([script, bin], {}), bin);
  assert.equal(findTailscaleBinary([script], {}), null);
  assert.equal(findTailscaleBinary([join(dir, "nada")], {}), null);
});

test("libera: aparece na lista com prazo; repetir não abre outra; fechar encerra", async () => {
  const e = entry(5173, { localHost: "[::1]" });
  const { w, svc } = setup([e]);
  const r = await svc.share(5173, e.id);
  assert.deepEqual(r, { ok: true, url: "https://mac.exemplo.ts.net:5173/", expiresAt: 1_000 + SHARE_TTL_MS });
  assert.deepEqual([w.spawned[0].port, w.spawned[0].host], [5173, "[::1]"]);
  assert.deepEqual(await svc.share(5173, e.id), r);
  assert.equal(w.spawned.length, 1);
  const v = (await svc.view()).ports[0];
  assert.equal(v.share?.url, r.url);
  assert.equal(v.published, null);
  assert.deepEqual(await svc.unshare(5173, "outro"), { ok: false, status: 404, error: "not_shared" });
  assert.deepEqual(await svc.unshare(5173, e.id), { ok: true });
  assert.deepEqual(w.spawned[0].child.kills, ["SIGTERM"]);
  assert.equal((await svc.view()).ports[0].share, null);
});

test("recusas: nada é executado", async () => {
  const e = entry(3000);
  const cases: [string, PortEntry[], (w: ReturnType<typeof setup>["w"]) => void, Partial<PortShareDeps>][] = [
    ["port_changed", [], () => {}, {}],
    ["port_changed", [entry(3000, { command: "outro" })], () => {}, {}],
    ["port_changed", [e, entry(3000, { cwd: "/outra" })], () => {}, {}],
    ["own_port", [{ ...e, pids: [process.pid] }], () => {}, {}],
    ["unknown_process", [{ ...e, cwd: null }], () => {}, {}],
    ["share_not_needed", [{ ...e, reach: "network" }], () => {}, {}],
    ["share_not_needed", [{ ...e, reach: "other", localHost: null }], () => {}, {}],
    ["funnel_on", [e], (w) => w.state.funnel.add(3000), {}],
    ["port_taken", [e], (w) => w.state.taken.add(3000), {}],
    ["not_http", [e], () => {}, { probe: async () => false }],
    ["tailscale_unavailable", [e], () => {}, { serveState: async () => null }],
    ["share_failed", [e], () => {}, { list: async () => { throw new Error("lsof"); } }],
  ];
  for (const [error, list, prep, over] of cases) {
    const { w, svc } = setup(list, over);
    prep(w);
    const r = await svc.share(3000, e.id);
    assert.equal(r.ok === false && r.error, error);
    assert.equal(w.spawned.length, 0, error);
  }
  const { svc } = setup([e]);
  for (const [p, id] of [["3000", e.id], [0, e.id], [70_000, e.id], [3000, 5], [undefined, undefined]]) {
    assert.deepEqual(await svc.share(p, id), { ok: false, status: 400, error: "invalid_request" });
  }
});

test("programa trocado enquanto a regra subia: fecha e recusa", async () => {
  const e = entry(3000);
  let calls = 0;
  const { w, svc } = setup([e], { list: async () => (++calls === 1 ? [e] : [entry(3000, { command: "outro" })]) });
  const r = await svc.share(3000, e.id);
  assert.equal(r.ok === false && r.error, "port_changed");
  assert.deepEqual(w.spawned[0].child.kills, ["SIGTERM"]);
});

test("dois pedidos juntos abrem uma vez só; limite de portas ao mesmo tempo", async () => {
  const list = Array.from({ length: MAX_SHARES + 1 }, (_, i) => entry(4000 + i));
  const { w, svc } = setup(list);
  const [a, b] = await Promise.all([svc.share(4000, list[0].id), svc.share(4000, list[0].id)]);
  assert.equal([a, b].filter((r) => r.ok).length, 1);
  assert.equal(w.spawned.length, 1);
  const rest = await Promise.all(list.slice(1).map((e) => svc.share(e.port, e.id)));
  assert.equal(rest.filter((r) => r.ok).length, MAX_SHARES - 1);
  assert.ok(rest.some((r) => !r.ok && r.error === "too_many_shares"));
  await svc.close();
  assert.ok(w.spawned.every((s) => s.child.exitCode === 0), "parar o TermPad fecha todas");
  assert.equal((await svc.share(4000, list[0].id)).ok, false, "depois de parar não abre mais");
});

test("fecha sozinha: reinício rápido é tolerado, sumiço não, troca fecha na hora, prazo vale", async () => {
  const e = entry(3000);
  const open = async () => {
    const s = setup([e]);
    assert.ok((await s.svc.share(3000, e.id)).ok);
    return { ...s, alive: () => s.w.spawned[0].child.exitCode === null };
  };
  const restart = await open();
  restart.w.list = [];
  await restart.svc.check();
  restart.w.now += SHARE_GRACE_MS - 1;
  await restart.svc.check();
  restart.w.list = [{ ...e, pids: [123_456] }]; // voltou com outro pid
  await restart.svc.check();
  restart.w.now += SHARE_GRACE_MS * 2;
  await restart.svc.check();
  assert.ok(restart.alive(), "mesmo programa e pasta, voltou a tempo");

  const gone = await open();
  gone.w.list = [];
  await gone.svc.check();
  gone.w.now += SHARE_GRACE_MS;
  await gone.svc.check();
  assert.ok(!gone.alive(), "não voltou em 30 s");

  const swapped = await open();
  swapped.w.list = [entry(3000, { command: "outro" })];
  await swapped.svc.check();
  assert.ok(!swapped.alive(), "outro programa na porta");

  const old = await open();
  old.w.now += SHARE_TTL_MS - 1;
  await old.svc.check();
  assert.ok(old.alive());
  old.w.now += 1;
  await old.svc.check();
  assert.ok(!old.alive(), "passou de 8 h");
});

test("tailscale caiu sozinho: a porta deixa de constar como liberada", async () => {
  const e = entry(3000);
  const { w, svc } = setup([e]);
  await svc.share(3000, e.id);
  w.spawned[0].child.die();
  assert.equal((await svc.view()).ports[0].share, null);
});

test("view: regra sua aparece como publicada (com aviso de Funnel); a porta do TermPad fica fora", async () => {
  const { w, svc } = setup([entry(7700), { ...entry(7681), pids: [process.pid] }]);
  w.state.rules.push({ port: 8443, url: "https://mac.exemplo.ts.net:8443/", targetPort: 7700, target: "http://127.0.0.1:7700", foreground: false });
  w.state.funnel.add(8443);
  const v = await svc.view();
  assert.deepEqual(v.ports.map((p) => p.port), [7700]);
  assert.deepEqual(v.ports[0].published, { url: "https://mac.exemplo.ts.net:8443/", funnel: true });
});

async function listen(srv: Server, host = "127.0.0.1"): Promise<number> {
  await new Promise<void>((r) => srv.listen(0, host, r));
  return (srv.address() as AddressInfo).port;
}

test("probeHttp: HTTP sim (até 404, IPv4 e IPv6); banco, mudo e porta fechada não", async () => {
  const web = createHttp((_q, r) => r.writeHead(404).end());
  const web6 = createHttp((_q, r) => r.end());
  const db = createTcp((s) => { s.on("error", () => {}).resume(); s.end("-ERR unknown command\r\n"); });
  const mute = createTcp((s) => s.on("error", () => {}).resume());
  try {
    assert.equal(await probeHttp(await listen(web), "127.0.0.1"), true);
    assert.equal(await probeHttp(await listen(web6, "::1"), "[::1]"), true);
    const dbPort = await listen(db);
    assert.equal(await probeHttp(dbPort, "127.0.0.1"), false);
    assert.equal(await probeHttp(await listen(mute), "127.0.0.1", 150), false);
    await new Promise((r) => db.close(r));
    assert.equal(await probeHttp(dbPort, "127.0.0.1"), false);
  } finally {
    for (const s of [web, web6, mute]) s.close();
  }
});

test("guarda: fechar o stdin encerra o tailscale e a regra some", async () => {
  const g = spawn(process.execPath, [GUARD, cli, "41001", "127.0.0.1"], { stdio: ["pipe", "ignore", "ignore"], env: CLI_ENV });
  await until(() => existsSync(ruleFile(41001)), "regra criada");
  g.stdin.end();
  await until(() => g.exitCode !== null, "guarda saiu");
  assert.ok(!existsSync(ruleFile(41001)));
});

test("guarda: TermPad morto à força (SIGKILL) também derruba a regra", async () => {
  const code = `require("node:child_process").spawn(process.execPath, ${JSON.stringify([GUARD, cli, "41002", "127.0.0.1"])}, { stdio: ["pipe", "ignore", "ignore"] }); setInterval(() => {}, 1000)`;
  const parent = spawn(process.execPath, ["-e", code], { stdio: "ignore", env: CLI_ENV });
  await until(() => existsSync(ruleFile(41002)), "regra criada");
  parent.kill("SIGKILL");
  await until(() => !existsSync(ruleFile(41002)), "regra removida");
});

test("guarda: argumento inválido não executa nada", async () => {
  const g = spawn(process.execPath, [GUARD, cli, "80", "exemplo.com"], { stdio: "ignore" });
  assert.equal(await new Promise((r) => g.once("exit", r)), 2);
});

async function startApi(ports: ServerOptions["ports"]) {
  const srv = createServer({ token: TOKEN, spawn: (c, r) => new FakePty(c, r), sessionTtlMs: 60_000, scrollbackChars: 1000, filesDir: dir, ports });
  await new Promise<void>((r) => srv.http.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${(srv.http.address() as AddressInfo).port}`;
  const call = async (method: string, path: string, body?: unknown, token = TOKEN) => {
    const res = await fetch(url + path, { method, headers: { Authorization: `Bearer ${token}` }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, data: await res.json().catch(() => null) as any };
  };
  return { srv, url, call };
}

test("rotas: sem token 401; sem serviço 503; rota desconhecida 404; corpo inválido 400", async () => {
  const off = await startApi(undefined);
  const on = await startApi(setup([]).svc);
  try {
    for (const [m, p] of [["GET", "/api/ports"], ["POST", "/api/ports/share"], ["POST", "/api/ports/unshare"]]) {
      assert.equal((await fetch(on.url + p, { method: m })).status, 401, p);
      assert.equal((await on.call(m, p, m === "POST" ? {} : undefined, "errado")).status, 401, p);
      assert.equal((await off.call(m, p, m === "POST" ? {} : undefined)).status, 503, p);
    }
    assert.equal((await on.call("DELETE", "/api/ports")).status, 404);
    assert.equal((await on.call("POST", "/api/ports/x", {})).status, 404);
    assert.equal((await on.call("POST", "/api/ports/share", "oi")).status, 400);
  } finally {
    await Promise.all([off.srv.close(), on.srv.close()]);
  }
});

test("pela API, com processo guarda de verdade: listar, liberar, fechar; parar o servidor fecha", async () => {
  mkdirSync(join(dir, "proj"), { recursive: true });
  const web = createHttp((_q, r) => r.end("oi"));
  const port = await listen(web);
  const e = entry(port, { cwd: join(dir, "proj") });
  const outside = entry(1, { cwd: "/private/segredo" });
  const { srv, call } = await startApi(new PortShares({ list: async () => [outside, e] }));
  process.env.TERMPAD_TESTE_SEGREDO = "x";
  try {
    const list = await call("GET", "/api/ports");
    assert.equal(list.status, 200);
    assert.deepEqual(list.data.ports.map((p: any) => p.project), [null, "proj"]);
    assert.ok(!JSON.stringify(list.data).includes("segredo"), "pasta fora da raiz não aparece");
    assert.ok(!("cwd" in list.data.ports[0]));

    const s = await call("POST", "/api/ports/share", { port, id: e.id });
    assert.equal(s.status, 200, JSON.stringify(s.data));
    assert.equal(s.data.url, `https://mac.exemplo.ts.net:${port}/`);
    const seen = JSON.parse(readFileSync(join(dir, "bin", "env.json"), "utf8"));
    assert.deepEqual(seen.args, ["serve", `--https=${port}`, `http://127.0.0.1:${port}`]);
    assert.ok(!seen.env.some((k: string) => k.startsWith("TERMPAD_")), "nada do TermPad no ambiente da CLI");

    assert.equal((await call("POST", "/api/ports/unshare", { port, id: e.id })).status, 200);
    assert.ok(!existsSync(ruleFile(port)));
    assert.equal((await call("POST", "/api/ports/unshare", { port, id: e.id })).status, 404);

    assert.equal((await call("POST", "/api/ports/share", { port, id: e.id })).status, 200);
    assert.ok(existsSync(ruleFile(port)));
  } finally {
    delete process.env.TERMPAD_TESTE_SEGREDO;
    await srv.close();
    web.close();
  }
  assert.ok(!existsSync(ruleFile(port)), "parar o servidor fecha");
});

test("Serve desligado na conta: erro próprio, sem repassar o link de login, e nada fica rodando", async () => {
  writeFileSync(join(dir, "bin", "disabled"), "");
  const e = entry(41003);
  const svc = new PortShares({ list: async () => [e], probe: async () => true, readyTimeoutMs: 1_500 });
  try {
    assert.deepEqual(await svc.share(41003, e.id), { ok: false, status: 502, error: "serve_disabled" });
  } finally {
    rmSync(join(dir, "bin", "disabled"));
    await svc.close();
  }
});

test("Linux: conta sem permissão no Tailscale tem erro próprio, com o que fazer", async () => {
  const { spawn } = await import("node:child_process");
  const e = entry(41004);
  const denied = "sending serve config: Access denied: serve config denied\n\nTo not require root, use 'sudo tailscale set --operator=$USER' once.";
  const svc = new PortShares({
    list: async () => [e],
    probe: async () => true,
    serveState: async () => ({ rules: [], taken: new Set(), funnel: new Set() }),
    spawn: () => spawn(process.execPath, ["-e", `console.error(${JSON.stringify(denied)}); setTimeout(() => process.exit(1), 100)`]),
    readyTimeoutMs: 1_500,
  });
  try {
    assert.deepEqual(await svc.share(41004, e.id), { ok: false, status: 502, error: "serve_denied" });
    // @ts-ignore: módulo JS do navegador.
    const ports = await import("../public/ports.js");
    assert.match(ports.portsErrorMessage(502, "serve_denied"), /tailscale set --operator/);
  } finally {
    await svc.close();
  }
});

test("Windows: fecha só pelo stdin (kill deixaria o tailscale solto), libera programa sem pasta e leva as variáveis do sistema", async () => {
  const { cliEnv } = await import("../src/port-share.ts");
  const env = cliEnv({ SystemRoot: "C:\\Windows", USERPROFILE: "C:\\Users\\x", TERMPAD_TOKEN: "segredo" }, "win32");
  assert.deepEqual(env, { TAILSCALE_BE_CLI: "1", SystemRoot: "C:\\Windows", USERPROFILE: "C:\\Users\\x" });
  assert.equal(cliEnv({ SystemRoot: "x" }, "darwin").SystemRoot, undefined);
  for (const platform of ["win32", "darwin"]) {
    const e: PortEntry = { id: "abc", port: 5173, command: "node", cwd: null, pids: [4242], reach: "loopback", localHost: "127.0.0.1", owned: true };
    const { w, svc } = setup([e], { platform });
    assert.equal((await svc.share(5173, "abc")).ok, true);
    const child = w.spawned[0]!.child, signals: unknown[] = [], kill = child.kill.bind(child);
    (child as any).stdin = { end: () => { if (platform === "win32") child.die(); } }; // o guarda real sai quando o stdin fecha
    child.kill = ((sig?: any) => { signals.push(sig); return kill(sig); }) as typeof child.kill;
    assert.deepEqual(await svc.unshare(5173, "abc"), { ok: true });
    assert.deepEqual(signals, platform === "win32" ? [] : ["SIGTERM"]);
    await svc.close();
  }
});
