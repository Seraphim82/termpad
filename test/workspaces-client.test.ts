/** Item 8: workspaces no app (pedido de salvar, plano de restauração, avisos). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
// @ts-ignore: módulo JS do navegador.
import { buildSaveRequest, parseWorkspaceList, planRestore, refusedCwdNotice, restoredTabName, workspaceErrorMessage } from "../public/workspaces.js";

const ws = {
  name: "p",
  tabs: [{ name: "a", dir: "~/a" }, { name: "b", dir: null }, { name: "c", dir: "~/c" }, { name: "d", dir: "~" }],
  active: 2,
  split: 0,
};

test("buildSaveRequest: corta em 9 abas, ativa fora do intervalo vira 0, split igual à ativa some", () => {
  const tabs = Array.from({ length: 12 }, (_, i) => ({ sessionId: `s${i}`, name: `t${i}` }));
  const r = buildSaveRequest("  meu  ", tabs, 3, 5);
  assert.equal(r.name, "meu");
  assert.equal(r.tabs.length, 9);
  assert.deepEqual(r.tabs[0], { session: "s0", name: "t0" });
  assert.equal(r.active, 3);
  assert.equal(r.split, 5);
  assert.equal(buildSaveRequest("x", tabs, 10, -1).active, 0);
  assert.equal(buildSaveRequest("x", tabs, 2, 2).split, null);
  assert.equal(buildSaveRequest("x", tabs, 2, 11).split, null);
  assert.ok(!("cmd" in r) && r.tabs.every((t: object) => !("cmd" in t)), "nunca leva comando");
});

test("parseWorkspaceList descarta itens inválidos e corrige índices", () => {
  const list = parseWorkspaceList({
    workspaces: [
      ws,
      { name: "", tabs: [{ name: "a", dir: null }] },
      { name: "sem abas", tabs: [] },
      { name: "aba ruim", tabs: [{ name: "a", dir: 3 }] },
      { name: "indices", tabs: [{ name: "a", dir: null }], active: 7, split: 0 },
      null,
    ],
  });
  assert.deepEqual(list.map((w: { name: string }) => w.name), ["p", "indices"]);
  assert.equal(list[1].active, 0);
  assert.equal(list[1].split, null);
  assert.deepEqual(parseWorkspaceList(null), []);
  assert.deepEqual(parseWorkspaceList({ workspaces: "x" }), []);
});

test("planRestore: com vaga abre tudo na ordem original", () => {
  const p = planRestore(ws, 1, 20);
  assert.deepEqual(p.open.map((t: { index: number }) => t.index), [0, 1, 2, 3]);
  assert.equal(p.skipped, 0);
  assert.equal(p.activeIndex, 2);
  assert.equal(p.splitIndex, 0);
});

test("planRestore: sem vaga para todas, a ativa e a do split entram primeiro e o resto fica de fora", () => {
  const p = planRestore(ws, 18, 20);
  assert.deepEqual(p.open.map((t: { index: number }) => t.index), [0, 2]);
  assert.equal(p.skipped, 2);
  assert.equal(p.activeIndex, 2);
  assert.equal(p.splitIndex, 0);
  const one = planRestore(ws, 19, 20);
  assert.deepEqual(one.open.map((t: { index: number }) => t.index), [2]);
  assert.equal(one.splitIndex, null);
  const none = planRestore(ws, 20, 20);
  assert.deepEqual(none.open, []);
  assert.equal(none.skipped, 4);
  assert.equal(none.activeIndex, -1);
  assert.equal(planRestore(ws, 25, 20).open.length, 0);
});

test("refusedCwdNotice só aparece com cw: refused e limpa caracteres de controle da pasta", () => {
  assert.equal(refusedCwdNotice({ t: "s" }, "~/a"), null);
  assert.equal(refusedCwdNotice(null, "~/a"), null);
  const n = refusedCwdNotice({ t: "s", cw: "refused" }, "~/a\x1b]0;x\x07");
  assert.ok(n);
  assert.ok(!/\x1b\]/.test(n) && !n.includes("\x07"), "sem sequência vinda do nome da pasta");
  assert.match(n, /~\/a\]0;x/);
  assert.match(refusedCwdNotice({ cw: "refused" }, null), /pasta pedida/);
});

test("workspaceErrorMessage cobre os erros do Mac", () => {
  assert.match(workspaceErrorMessage(409, "too_many"), /20/);
  assert.match(workspaceErrorMessage(409, "unreadable"), /ilegível/);
  assert.match(workspaceErrorMessage(404, "not_found"), /não existe/);
  assert.match(workspaceErrorMessage(400, "invalid_request"), /inválid/);
  assert.match(workspaceErrorMessage(503, "x"), /desligad/);
  assert.match(workspaceErrorMessage(500, "x"), /de novo/);
});

test("workspaces.js é puro: sem DOM, rede ou envio ao terminal", () => {
  const src = readFileSync(new URL("../public/workspaces.js", import.meta.url), "utf8");
  for (const forbidden of ["document", "window", "innerHTML", "send(", "fetch(", "eval("]) {
    assert.ok(!src.includes(forbidden), forbidden);
  }
});

test("restoredTabName: nome automático (zsh N) fica com o número livre do Mac; nome escolhido volta igual", () => {
  // Achado no iPad: restaurar "zsh 1" ao lado de uma "zsh 1" aberta mostrava dois "zsh 1".
  for (const auto of ["zsh 1", "zsh 2", "zsh 10", "zsh 999999"]) assert.equal(restoredTabName(auto), null, auto);
  for (const own of ["servidor", "api", "zsh", "zsh 0", "zsh 01", "zsh 1 api", "Zsh 1", "zsh 1234567"]) {
    assert.equal(restoredTabName(own), own, own);
  }
});
