/** Portas no Linux (item 10): leitura do /proc, com um /proc de mentira e com o de verdade. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decodeProcAddress, listOwnPorts, listPortsLinux, parseProcNetTcp } from "../src/ports-linux.ts";

const HEAD = "  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode\n";
const row = (addr: string, st: string, uid: number, inode: number) =>
  `   0: ${addr} 00000000:0000 ${st} 00000000:00000000 00:00000000 00000000  ${uid}        0 ${inode} 1 0000000000000000 100 0 0 10 0\n`;

test("decodeProcAddress: IPv4, IPv6, curingas e IPv4 dentro de IPv6", () => {
  assert.equal(decodeProcAddress("0100007F"), "127.0.0.1");
  assert.equal(decodeProcAddress("0A004064"), "100.64.0.10");
  assert.equal(decodeProcAddress("00000000"), "*");
  assert.equal(decodeProcAddress("0".repeat(32)), "*");
  assert.equal(decodeProcAddress("00000000000000000000000001000000"), "[::1]");
  assert.equal(decodeProcAddress("0000000000000000FFFF00000100007F"), "127.0.0.1");
  assert.equal(decodeProcAddress("0000000000000000FFFF000000000000"), "*");
  assert.equal(decodeProcAddress("000080FE000000000000000001000000"), "[fe80:0:0:0:0:0:0:1]");
  for (const bad of ["", "xyz", "0100007", "0100007F00"]) assert.equal(decodeProcAddress(bad), null, bad);
});

test("parseProcNetTcp: só sockets em escuta; linha estranha é ignorada", () => {
  const text = HEAD + row("0100007F:1435", "0A", 1001, 11) + row("0100007F:1436", "01", 1001, 12) + row("0100007F:0000", "0A", 1001, 13) + row("0100007F:1437", "0A", 1001, 0) + "lixo\n";
  assert.deepEqual(parseProcNetTcp(text), [{ host: "127.0.0.1", port: 5173, uid: 1001, inode: "11" }]);
  assert.deepEqual(parseProcNetTcp(""), []);
});

test("listPortsLinux: liga socket → processo do próprio usuário; nome vem do executável", async () => {
  const uid = process.getuid!();
  const proc = mkdtempSync(join(tmpdir(), "termpad-proc-"));
  try {
    mkdirSync(join(proc, "net"));
    writeFileSync(join(proc, "net", "tcp"), HEAD + row("0100007F:1435", "0A", uid, 11) + row("00000000:0050", "0A", uid + 1, 22) + row("0100007F:1F90", "0A", uid, 33));
    writeFileSync(join(proc, "net", "tcp6"), HEAD + row("00000000000000000000000001000000:1435", "0A", uid, 12));
    mkdirSync(join(proc, "10", "fd"), { recursive: true });
    symlinkSync("socket:[11]", join(proc, "10", "fd", "3"));
    symlinkSync("socket:[12]", join(proc, "10", "fd", "4"));
    symlinkSync("socket:[22]", join(proc, "10", "fd", "5"));
    symlinkSync("/usr/bin/node (deleted)", join(proc, "10", "exe"));
    writeFileSync(join(proc, "10", "comm"), "MainThread\n");
    symlinkSync("/home/u/proj", join(proc, "10", "cwd"));
    const l = await listPortsLinux(uid, proc);
    assert.equal(l.length, 1, "IPv4+IPv6 numa linha; de outro usuário e sem processo visível ficam fora");
    assert.deepEqual([l[0]!.port, l[0]!.command, l[0]!.cwd, l[0]!.pids, l[0]!.reach], [5173, "node", "/home/u/proj", [10], "loopback"]);
    await assert.rejects(listPortsLinux(uid, join(proc, "nao-existe")), "sem /proc: erro, nunca lista vazia");
    await assert.rejects(listPortsLinux(-1, proc));
  } finally {
    rmSync(proc, { recursive: true, force: true });
  }
});

test("/proc de verdade: acha a porta deste processo", { skip: process.platform !== "linux" }, async () => {
  const srv = createServer().listen(0, "127.0.0.1");
  await new Promise((r) => srv.once("listening", r));
  try {
    const port = (srv.address() as AddressInfo).port;
    const me = (await listOwnPorts()).find((p) => p.port === port);
    assert.ok(me, "a porta aparece");
    assert.ok(me.pids.includes(process.pid));
    assert.equal(me.cwd, process.cwd());
    assert.equal(me.reach, "loopback");
  } finally {
    srv.close();
  }
});
