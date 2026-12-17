/** Lista de portas (TermPad 2.0, item 6): leitura do lsof, agrupamento e identidade. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { cleanCommand, groupListeners, listPorts, parseLsofCwds, parseLsofListeners } from "../src/ports.ts";

const LSOF = [
  "p10", "cnode", "f12", "n127.0.0.1:5173", "f13", "n[::1]:5173",
  "p11", "cAirPlay Receiver", "f6", "n*:7000", "f7", "n*:7000",
  "p12", "cpython3.13", "f3", "n100.64.0.10:8000",
  "p13", "cruby", "f3", "n192.168.0.5:4000",
  "p14", "cvite", "f3", "n[::1]:3000", "",
].join("\n");
const cwds = new Map([[10, "/u/proj"], [11, "/"], [12, "/u/py"], [13, "/u/rb"], [14, "/u/v6"]]);

test("parseLsofListeners: IPv4, IPv6, *, nome com espaço; lixo é ignorado", () => {
  const l = parseLsofListeners(LSOF);
  assert.equal(l.length, 7);
  assert.deepEqual(l[1], { pid: 10, command: "node", host: "[::1]", port: 5173 });
  assert.equal(l[2].command, "AirPlay Receiver");
  assert.deepEqual(parseLsofListeners(""), []);
  for (const bad of ["n*:*", "n127.0.0.1:0", "n127.0.0.1:99999", "nalgo:80", "n127.0.0.1:80->1.1.1.1:2", "n"]) {
    assert.deepEqual(parseLsofListeners(`p1\ncx\n${bad}\n`), [], bad);
  }
  assert.deepEqual(parseLsofListeners("n*:80\n"), [], "socket sem processo");
  assert.deepEqual(parseLsofListeners("pabc\ncx\nn*:80\n"), [], "pid inválido");
});

test("o programa de um processo não vaza para o seguinte", () => {
  assert.equal(parseLsofListeners("p1\ncnode\nn*:1\np2\nn*:2\n")[1].command, "?");
});

test("cleanCommand tira controle e marcas invisíveis e limita o tamanho", () => {
  assert.equal(cleanCommand("no\x1bde\u202e\u200b"), "node");
  assert.equal(cleanCommand("\x00"), "?");
  assert.equal(cleanCommand("x".repeat(500)).length, 80);
});

test("groupListeners: junta IPv4+IPv6 e repetidas; alcance e endereço local certos", () => {
  const by = new Map(groupListeners(parseLsofListeners(LSOF), cwds).map((p) => [p.port, p]));
  assert.equal(by.size, 5);
  const pick = (p: number) => [by.get(p)!.reach, by.get(p)!.localHost];
  assert.deepEqual(pick(5173), ["loopback", "127.0.0.1"]);
  assert.deepEqual(pick(7000), ["network", "127.0.0.1"]);
  assert.deepEqual(pick(8000), ["network", null], "só no IP do Tailscale");
  assert.deepEqual(pick(4000), ["other", null]);
  assert.deepEqual(pick(3000), ["loopback", "[::1]"], "Vite costuma escutar só em IPv6");
  assert.deepEqual([...by.keys()], [3000, 4000, 5173, 7000, 8000], "em ordem de porta");
});

test("identidade: filhos do mesmo programa viram uma linha; outro programa ou outra pasta, não", () => {
  const raw = parseLsofListeners("p1\ncnode\nn*:80\np2\ncnode\nn*:80\np3\ncnode\nn*:80\np4\ncruby\nn*:80\n");
  const g = groupListeners(raw, new Map([[1, "/a"], [2, "/a"], [3, "/b"], [4, "/a"]]));
  assert.equal(g.length, 3);
  assert.deepEqual(g.find((x) => x.command === "node" && x.cwd === "/a")!.pids, [1, 2]);
  assert.equal(new Set(g.map((x) => x.id)).size, 3);
});

test("parseLsofCwds lê pid → pasta", () => {
  assert.deepEqual([...parseLsofCwds("p1\nfcwd\nn/a b\np2\nfcwd\nnerro\n")], [[1, "/a b"]]);
});

type Cb = (err: unknown, stdout: string) => void;
const fakeRun = (replies: [unknown, string][], calls: string[][] = []) =>
  ((file: string, args: string[], _o: unknown, cb: Cb) => { calls.push([file, ...args]); const [e, o] = replies.shift()!; cb(e, o); }) as never;

test("listPorts: argumentos separados, só do usuário; saída 1 do lsof = nada encontrado; outra falha rejeita", async () => {
  const calls: string[][] = [];
  const r = await listPorts(501, fakeRun([[null, "p9\ncnode\nn127.0.0.1:80\n"], [{ code: 1 }, "p9\nfcwd\nn/p\n"]], calls));
  assert.equal(r[0].cwd, "/p");
  assert.deepEqual(calls[0], ["/usr/sbin/lsof", "-nP", "-a", "-u", "501", "-iTCP", "-sTCP:LISTEN", "-Fpcn"]);
  assert.deepEqual(calls[1], ["/usr/sbin/lsof", "-a", "-p", "9", "-d", "cwd", "-Fpn"]);
  assert.deepEqual(await listPorts(501, fakeRun([[{ code: 1 }, ""]])), []);
  await assert.rejects(listPorts(501, fakeRun([[{ code: "ENOENT" }, ""]])));
  await assert.rejects(listPorts(-1, fakeRun([])));
});

test("lsof de verdade: acha a porta deste processo", { skip: process.platform !== "darwin" }, async () => {
  const srv = createServer().listen(0, "127.0.0.1");
  await new Promise((r) => srv.once("listening", r));
  try {
    const port = (srv.address() as AddressInfo).port;
    const me = (await listPorts()).find((p) => p.port === port);
    assert.ok(me, "a porta aparece");
    assert.ok(me.pids.includes(process.pid));
    assert.equal(me.cwd, process.cwd());
    assert.equal(me.reach, "loopback");
  } finally {
    srv.close();
  }
});
