/** Integração Linux: /proc, HTTP, API e guarda reais; somente a CLI Tailscale é falsa. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { PortShares, SHARE_GRACE_MS } from "../src/port-share.ts";
import { listOwnPorts, listPortsLinux } from "../src/ports-linux.ts";
import { createServer } from "../src/server.ts";
import { FakePty } from "./helpers.ts";

const token = "teste-linux-portas-1234567890";
const pause = () => new Promise((r) => setTimeout(r, 25));
async function until(fn: () => boolean) {
  for (let i = 0; i < 200; i++) { if (fn()) return; await pause(); }
  assert.fail("processo não terminou ou estado não apareceu em 5 s");
}
function alive(pid: number) { try { process.kill(pid, 0); return true; } catch { return false; } }
async function stop(child: ChildProcess) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const done = once(child, "exit");
  child.kill("SIGTERM");
  await done;
}
function box() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "termpad-linux-ports-")));
  const cli = join(dir, "tailscale.cjs");
  const saved = process.env.TERMPAD_TAILSCALE_CLI;
  // O guarda recebe o caminho absoluto da CLI. Nenhuma busca alcança o Tailscale real.
  process.env.TERMPAD_TAILSCALE_CLI = cli;
  writeFileSync(cli, `#!${process.execPath}
const fs = require('node:fs'), path = require('node:path');
const a = process.argv.slice(2), file = n => path.join(__dirname, n);
if (a.join(' ') === 'serve status --json') {
  console.log(fs.existsSync(file('rule')) ? fs.readFileSync(file('rule'), 'utf8') : '{}');
} else {
  fs.appendFileSync(file('pids'), process.pid + '\\n');
  fs.writeFileSync(file('args'), JSON.stringify(a));
  if (fs.existsSync(file('denied'))) { console.error(fs.readFileSync(file('denied'), 'utf8')); process.exit(1); }
  const port = Number(a[1].split('=')[1]);
  const cfg = { TCP: { [port]: { HTTPS: true } }, Web: { ['linux.exemplo.ts.net:' + port]: { Handlers: { '/': { Proxy: a[2] } } } } };
  process.on('SIGTERM', () => { fs.rmSync(file('rule'), { force: true }); process.exit(0); });
  fs.writeFileSync(file('tmp'), JSON.stringify({ Foreground: { teste: cfg } }));
  fs.renameSync(file('tmp'), file('rule'));
  setInterval(() => {}, 1000);
}
`, { mode: 0o755 });
  return { dir, dispose() {
    if (saved === undefined) delete process.env.TERMPAD_TAILSCALE_CLI; else process.env.TERMPAD_TAILSCALE_CLI = saved;
    rmSync(dir, { recursive: true, force: true });
  } };
}

for (const real of [false, true]) test(`Linux pela API: ciclo completo com /proc ${real ? "real" : "simulado"}`, { skip: real && process.platform !== "linux" }, async () => {
  const b = box();
  const children: ChildProcess[] = [];
  const proc = join(b.dir, "proc");
  mkdirSync(join(proc, "net"), { recursive: true });
  let now = Date.now();
  const svc = new PortShares({ list: real ? () => listOwnPorts() : () => listPortsLinux(process.getuid!(), proc), now: () => now, watchMs: 60_000 });
  const srv = createServer({ token, spawn: (c, r) => new FakePty(c, r), sessionTtlMs: 60_000, scrollbackChars: 1000, filesDir: b.dir, ports: svc });
  const head = "sl local_address rem_address st tx_queue rx_queue tr tm->when retrnsmt uid timeout inode\n";
  function fixture(child: ChildProcess | null, port = 0, cwd = "") {
    for (const f of ["10"]) rmSync(join(proc, f), { recursive: true, force: true });
    writeFileSync(join(proc, "net", "tcp"), head + (child ? `0: 0100007F:${port.toString(16).padStart(4, "0")} 00000000:0000 0A 0:0 00:0 0 ${process.getuid!()} 0 11\n` : ""));
    if (!child) return;
    mkdirSync(join(proc, "10", "fd"), { recursive: true });
    symlinkSync("socket:[11]", join(proc, "10", "fd", "3"));
    symlinkSync("/usr/bin/node", join(proc, "10", "exe"));
    symlinkSync(cwd, join(proc, "10", "cwd"));
  }
  async function web(port = 0, name = "projeto") {
    const cwd = join(b.dir, name); mkdirSync(cwd, { recursive: true });
    const child = spawn(process.execPath, ["-e", `const s = require('node:http').createServer((q,r) => r.end('ok')); s.listen(${port}, '127.0.0.1', () => console.log(s.address().port))`], { cwd, stdio: ["ignore", "pipe", "pipe"] });
    children.push(child);
    const [data] = await once(child.stdout!, "data");
    const opened = Number(String(data).trim());
    fixture(child, opened, cwd);
    return { child, port: opened };
  }
  await new Promise<void>((r) => srv.http.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${(srv.http.address() as AddressInfo).port}`;
  async function call(path: string, body?: object) {
    const res = await fetch(url + "/api/ports" + path, { method: body ? "POST" : "GET", headers: { Authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined });
    assert.equal(res.status, 200, await res.clone().text());
    return await res.json() as any;
  }
  async function row(port: number) {
    const r = (await call("")).ports.find((p: any) => p.port === port);
    assert.ok(r); assert.equal(r.reach, "loopback"); assert.ok(!("cwd" in r));
    return { port, id: r.id };
  }
  async function open(r: { port: number; id: string }) {
    assert.equal((await call("/share", r)).url, `https://linux.exemplo.ts.net:${r.port}/`);
    assert.deepEqual(JSON.parse(readFileSync(join(b.dir, "args"), "utf8")), ["serve", `--https=${r.port}`, `http://127.0.0.1:${r.port}`]);
  }
  try {
    const first = await web(); const r = await row(first.port);
    await open(r); await call("/unshare", r);
    assert.ok(!existsSync(join(b.dir, "rule")), "fechamento manual");
    await open(r); await stop(first.child); fixture(null);
    await svc.check(); now += SHARE_GRACE_MS - 1; await svc.check();
    assert.ok(existsSync(join(b.dir, "rule")), "tolera reinício por 30 s");
    now += 1; await svc.check();
    assert.ok(!existsSync(join(b.dir, "rule")), "fecha depois que o programa sai");
    const second = await web(first.port); const r2 = await row(second.port); await open(r2);
    await stop(second.child); await web(first.port, "outro-projeto");
    const r3 = await row(first.port); assert.notEqual(r2.id, r3.id);
    await svc.check(); assert.ok(!existsSync(join(b.dir, "rule")), "troca de programa fecha na hora");
    await open(r3);
  } finally {
    await srv.close();
    await Promise.all(children.map(stop));
    try {
      assert.ok(!existsSync(join(b.dir, "rule")), "fechar servidor remove regra");
      for (const pid of readFileSync(join(b.dir, "pids"), "utf8").trim().split("\n").map(Number)) await until(() => !alive(pid));
    } finally { b.dispose(); }
  }
});

// Textos oficiais, sem inventar variantes. v1.80 também cobre a recusa antiga do WatchIPNBus.
// https://github.com/tailscale/tailscale/blob/v1.80.0/ipn/localapi/localapi.go#L1192-L1218
// https://github.com/tailscale/tailscale/blob/main/ipn/localapi/serve.go#L24-L48
// https://github.com/tailscale/tailscale/blob/main/cmd/tailscale/cli/cli.go#L180-L193
const denied = [
  "serve config denied",
  "watch ipn bus access denied",
  "watch IPN bus access denied, must set ipn.NotifyNoPrivateKeys when not running as admin/root or operator",
  "Access denied: serve config denied\n\nUse 'sudo tailscale serve --https=5173 http://127.0.0.1:5173'.\nTo not require root, use 'sudo tailscale set --operator=$USER' once.",
];
for (const message of denied) test(`recusa oficial: ${message.split("\n")[0]}`, async () => {
  const b = box();
  writeFileSync(join(b.dir, "denied"), message);
  const svc = new PortShares({ list: async () => [{ id: "teste", port: 5173, command: "node", cwd: b.dir, pids: [999999], reach: "loopback", localHost: "127.0.0.1" }], probe: async () => true, readyTimeoutMs: 1500 });
  try {
    assert.deepEqual(await svc.share(5173, "teste"), { ok: false, status: 502, error: "serve_denied" });
    assert.equal((await svc.view()).ports[0]!.share, null);
    assert.ok(!existsSync(join(b.dir, "rule")));
  } finally {
    await svc.close();
    try { for (const pid of readFileSync(join(b.dir, "pids"), "utf8").trim().split("\n").map(Number)) await until(() => !alive(pid)); }
    finally { b.dispose(); }
  }
});
