import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { closePrivatePaths, keepStatePrivate } from "../src/windows-private-state.ts";

const until = async (ok: () => boolean, ms = 15_000) => { for (const t = Date.now(); Date.now() - t < ms; await pause(25)) if (ok()) return; assert.fail("não aconteceu a tempo"); };
const folder = () => { const dir = mkdtempSync(join(tmpdir(), "tp-chave-")); const tokenFile = join(dir, "token"); writeFileSync(tokenFile, "x"); return { dir, tokenFile, done: () => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }) }; };

test("vigia da chave: confere ao ligar, só o que existe, e avisa quando fechou", async () => {
  const f = folder(); const calls: string[][] = []; const logs: string[] = [];
  const { stop } = keepStatePrivate({ ...f, extra: [join(f.dir, "nao-existe")], log: (l) => logs.push(l), close: async (p) => { calls.push(p); return 1; } });
  try {
    await until(() => logs.length === 1);
    assert.deepEqual(calls[0], [f.dir, f.tokenFile]);
    assert.match(logs[0]!, /fechada de novo/);
    assert.ok(!logs[0]!.includes(f.dir), "sem caminhos no log");
  } finally { stop(); f.done(); }
});

test("vigia da chave: repete no prazo, avisa uma falha só uma vez e para", async () => {
  const f = folder(); let calls = 0; const logs: string[] = [];
  const { stop } = keepStatePrivate({ ...f, everyMs: 20, log: (l) => logs.push(l), close: async () => { calls++; return null; } });
  try {
    await until(() => calls >= 4);
    stop();
    const at = calls; await pause(80);
    assert.equal(calls, at);
    assert.equal(logs.length, 1);
  } finally { stop(); f.done(); }
});

test("vigia da chave: duas conferências nunca ao mesmo tempo", async () => {
  const f = folder(); let now = 0, most = 0, calls = 0;
  const { stop } = keepStatePrivate({ ...f, everyMs: 5, log: () => {}, close: async () => { calls++; most = Math.max(most, ++now); await pause(30); now--; return 0; } });
  try { await until(() => calls >= 3); assert.equal(most, 1); } finally { stop(); f.done(); }
});

test("vigia da chave: `ready` espera a primeira conferência, mas não para sempre", async () => {
  const f = folder(); let finish = () => {}; let ready = false;
  const a = keepStatePrivate({ ...f, log: () => {}, close: () => new Promise((r) => { finish = () => r(0); }) });
  const lines: string[] = [];
  const b = keepStatePrivate({ ...f, readyMs: 30, log: (l) => lines.push(l), close: () => new Promise(() => {}) });
  try {
    void a.ready.then(() => { ready = true; });
    await b.ready;
    assert.match(lines.join("\n"), /está demorando/);
    assert.equal(ready, false);
    finish(); await a.ready;
  } finally { a.stop(); b.stop(); f.done(); }
});

test("Windows de verdade: permissão dada a outra conta na pasta é tirada sozinha", { skip: process.platform !== "win32" }, async () => {
  const f = folder(); const logs: string[] = [];
  const icacls = (...a: string[]) => spawnSync("icacls.exe", a, { encoding: "utf8" });
  // S-1-5-32-546 = Convidados: existe em todo Windows e não é a conta da pessoa.
  const open = () => assert.equal(icacls(f.dir, "/grant", "*S-1-5-32-546:(OI)(CI)M").status, 0);
  assert.equal(await closePrivatePaths([f.dir, f.tokenFile]) === null, false);
  const { stop } = keepStatePrivate({ ...f, log: (l) => logs.push(l) });
  try {
    await pause(4_000); logs.length = 0;
    open();
    await until(() => logs.some((l) => /fechada/.test(l)));
    assert.equal(await closePrivatePaths([f.dir, f.tokenFile]), 0, "nada mais aberto");
  } finally { stop(); f.done(); }
});
