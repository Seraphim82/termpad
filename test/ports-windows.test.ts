/** Portas no Windows (roteiro 3.0): netstat em qualquer idioma e só programas da própria conta. */
import assert from "node:assert/strict";
import { createServer, type AddressInfo } from "node:net";
import { test } from "node:test";
import { listOwnPorts } from "../src/ports-linux.ts";
import { listPortsWindows, OWN_PROCESSES, parseNetstat, type RunTool } from "../src/ports-windows.ts";

const NETSTAT = `
Conexões ativas

  Proto  Endereço local         Endereço externo       Estado          PID
  TCP    0.0.0.0:135            0.0.0.0:0              LISTENING       1100
  TCP    127.0.0.1:5173         0.0.0.0:0              EM ESCUTA       4200
  TCP    127.0.0.1:5173         127.0.0.1:50111        ESTABLISHED     4200
  TCP    [::]:3000              [::]:0                 OUVINDO         4300
  TCP    [::1]:5173             [::]:0                 LISTENING       4200
  TCP    [fe80::1%12]:8080      [::]:0                 LISTENING       4300
  TCP    127.0.0.1:99999        0.0.0.0:0              LISTENING       4200
  UDP    0.0.0.0:5353           *:*                                    4300
`.replace(/\n/g, "\r\n");

test("netstat: só quem escuta, em qualquer idioma", () => {
  assert.deepEqual(parseNetstat(NETSTAT), [
    { host: "*", port: 135, pid: 1100 }, { host: "127.0.0.1", port: 5173, pid: 4200 }, { host: "*", port: 3000, pid: 4300 },
    { host: "[::1]", port: 5173, pid: 4200 }, { host: "[fe80::1]", port: 8080, pid: 4300 },
  ]);
  assert.deepEqual(parseNetstat("lixo\n"), []);
});

test("só programas da própria conta; PIDs vão pela entrada, nunca no comando", async () => {
  const calls: Array<{ file: string; args: string[]; input?: string }> = [];
  const run: RunTool = async (file, args, input) => {
    calls.push({ file, args, input });
    return file.endsWith("netstat.exe") ? NETSTAT : '[{"pid":4200,"name":"node.exe"},{"pid":4300,"name":"py\u202Ethon.exe"}]\r\n';
  };
  const l = await listPortsWindows(run, "C:\\Windows");
  assert.deepEqual(l.map((p) => [p.port, p.command, p.cwd, p.pids, p.reach]).sort((a, b) => Number(a[0]) - Number(b[0])).slice(0, 2),
    [[3000, "python", null, [4300], "network"], [5173, "node", null, [4200], "loopback"]]);
  assert.equal(l.some((p) => p.port === 135), false);
  assert.equal(calls[1]!.input, "1100,4200,4300");
  assert.equal(calls[1]!.args.at(-1), OWN_PROCESSES);
  assert.doesNotMatch(OWN_PROCESSES, /["\r\n`]/);
  assert.ok(calls.every((c) => c.file.startsWith("C:\\Windows\\System32\\")));
});

test("falha ou resposta estranha é erro, nunca lista vazia", async () => {
  await assert.rejects(listPortsWindows(async () => { throw new Error("x"); }));
  for (const bad of ["", "{}", "null"]) await assert.rejects(listPortsWindows(async (f) => (f.endsWith("netstat.exe") ? NETSTAT : bad)), bad);
});

test("Windows de verdade: acha a porta deste processo", { skip: process.platform !== "win32" }, async () => {
  const srv = createServer().listen(0, "127.0.0.1");
  await new Promise((r) => srv.once("listening", r));
  try {
    const port = (srv.address() as AddressInfo).port;
    const l = await listOwnPorts();
    const mine = l.find((p) => p.port === port);
    assert.deepEqual([mine?.command, mine?.pids, mine?.localHost], ["node", [process.pid], "127.0.0.1"]);
    assert.equal(l.some((p) => p.port === 135), false, "serviço do sistema fica fora");
  } finally {
    srv.close();
  }
});

test("id: outro programa na mesma porta não passa pelo primeiro; sem linha de comando, não dá para liberar", async () => {
  const list = (line: unknown, pid = 4200, start: unknown = "133") => listPortsWindows(async (f) => (f.endsWith("netstat.exe") ? NETSTAT.replaceAll("4200", String(pid)) : JSON.stringify([{ pid, name: "node.exe", line, start }]))).then((l) => l.find((p) => p.port === 5173)!);
  const a = await list("node C:\\um\\vite.js");
  assert.equal(a.owned, true);
  assert.equal((await list("node C:\\um\\vite.js")).id, a.id);
  assert.notEqual((await list("node C:\\um\\vite.js", 4999)).id, a.id, "mesma linha em outro processo pode ser outro projeto");
  assert.notEqual((await list("node C:\\outro\\vite.js")).id, a.id);
  assert.notEqual((await list("node C:\\um\\vite.js", 4200, "134")).id, a.id, "PID reaproveitado pelo Windows");
  assert.equal((await list("")).owned, undefined);
  assert.equal((await list("node x", 4200, null)).owned, undefined);
  assert.doesNotMatch(JSON.stringify(a), /vite/, "a linha de comando não sai daqui");
});
