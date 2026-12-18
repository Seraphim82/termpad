/** Item 8: workspaces no app (pedido de salvar, plano de restauração, avisos). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
// @ts-ignore: módulo JS do navegador.
import { buildSaveRequest, cleanPairs, parseWorkspaceList, planRestore, saveUnits, selectForSave, refusedCwdNotice, restoredTabName, workspaceErrorMessage } from "../public/workspaces.js";

const ws = {
  name: "p",
  tabs: [{ name: "a", dir: "~/a" }, { name: "b", dir: null }, { name: "c", dir: "~/c" }, { name: "d", dir: "~" }],
  active: 2,
  pairs: [[0, 2]],
};

test("buildSaveRequest: corta em 9 abas, ativa fora do intervalo vira 0, par inválido ou fora das 9 some", () => {
  const tabs = Array.from({ length: 12 }, (_, i) => ({ sessionId: `s${i}`, name: `t${i}` }));
  const r = buildSaveRequest("  meu  ", tabs, 3, [[3, 5], [1, 0]]);
  assert.equal(r.name, "meu");
  assert.equal(r.tabs.length, 9);
  assert.deepEqual(r.tabs[0], { session: "s0", name: "t0" });
  assert.equal(r.active, 3);
  assert.deepEqual(r.pairs, [[3, 5], [1, 0]], "lado de cada aba preservado");
  assert.equal(buildSaveRequest("x", tabs, 10, []).active, 0);
  assert.deepEqual(buildSaveRequest("x", tabs, 2, [[2, 2]]).pairs, []);
  assert.deepEqual(buildSaveRequest("x", tabs, 2, [[2, 11]]).pairs, [], "aba fora das 9 salvas");
  assert.ok(!("split" in r), "formato novo: só pairs");
  assert.ok(!("cmd" in r) && r.tabs.every((t: object) => !("cmd" in t)), "nunca leva comando");
});

test("parseWorkspaceList descarta itens inválidos e corrige índices", () => {
  const list = parseWorkspaceList({
    workspaces: [
      ws,
      { name: "", tabs: [{ name: "a", dir: null }] },
      { name: "sem abas", tabs: [] },
      { name: "aba ruim", tabs: [{ name: "a", dir: 3 }] },
      { name: "indices", tabs: [{ name: "a", dir: null }], active: 7, pairs: [[0, 0]] },
      null,
    ],
  });
  assert.deepEqual(list.map((w: { name: string }) => w.name), ["p", "indices"]);
  assert.equal(list[1].active, 0);
  assert.deepEqual(list[1].pairs, []);
  assert.deepEqual(parseWorkspaceList(null), []);
  assert.deepEqual(parseWorkspaceList({ workspaces: "x" }), []);
});

test("planRestore: com vaga abre tudo na ordem original", () => {
  const p = planRestore(ws, 1, 20);
  assert.deepEqual(p.open.map((t: { index: number }) => t.index), [0, 1, 2, 3]);
  assert.equal(p.skipped, 0);
  assert.equal(p.activeIndex, 2);
  assert.deepEqual(p.pairs, [[0, 2]]);
});

test("planRestore: sem vaga para todas, a ativa e a parceira dela entram primeiro e o resto fica de fora", () => {
  const p = planRestore(ws, 18, 20);
  assert.deepEqual(p.open.map((t: { index: number }) => t.index), [0, 2]);
  assert.equal(p.skipped, 2);
  assert.equal(p.activeIndex, 2);
  assert.deepEqual(p.pairs, [[0, 2]]);
  const one = planRestore(ws, 19, 20);
  assert.deepEqual(one.open.map((t: { index: number }) => t.index), [2]);
  assert.deepEqual(one.pairs, [], "par com aba de fora não volta");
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

test("item 8b: vários pares; o par inteiro entra antes das soltas quando falta vaga", () => {
  const six = { name: "s", tabs: Array.from({ length: 6 }, (_, i) => ({ name: `t${i}`, dir: null })), active: 5, pairs: [[0, 1], [3, 2]] as Array<[number, number]> };
  assert.deepEqual(planRestore(six, 0, 20).pairs, [[0, 1], [3, 2]]);
  const p = planRestore(six, 16, 20); // 4 vagas: ativa (solta) + par 0+1 + 1 vaga que não cabe o par 3+2
  assert.deepEqual(p.open.map((t: { index: number }) => t.index), [0, 1, 2, 5]);
  assert.deepEqual(p.pairs, [[0, 1]]);
});

test("item 8b: lista do Mac antigo (split) vira um par; pares inválidos são descartados", () => {
  const list = parseWorkspaceList({
    workspaces: [
      { name: "velho", tabs: [{ name: "a", dir: null }, { name: "b", dir: null }, { name: "c", dir: null }], active: 2, split: 0 },
      { name: "novo", tabs: [{ name: "a", dir: null }, { name: "b", dir: null }, { name: "c", dir: null }], active: 0, pairs: [[1, 0], [1, 2], [2, 9]] },
    ],
  });
  assert.deepEqual(list[0].pairs, [[0, 2]]);
  assert.deepEqual(list[1].pairs, [[1, 0]], "aba repetida e índice fora ficam de fora");
  assert.deepEqual(cleanPairs([[0, 1], [2, 3], [4, 5], [6, 7], [8, 9]], 10).length, 4, "até 4 pares");
  assert.deepEqual(cleanPairs("x", 3), []);
});

test("item 8b: saveUnits lista cada par e cada aba solta, na ordem da barra, só entre as 9 primeiras", () => {
  const names = ["a", "b", "c", "d", "e"];
  assert.deepEqual(saveUnits(names, [[1, 3]]), [
    { key: "t:0", label: "a", indices: [0] },
    { key: "p:1-3", label: "b + d", indices: [1, 3] },
    { key: "t:2", label: "c", indices: [2] },
    { key: "t:4", label: "e", indices: [4] },
  ]);
  const twelve = Array.from({ length: 12 }, (_, i) => `t${i}`);
  assert.equal(saveUnits(twelve, [[8, 10]]).length, 9, "par com aba fora das 9 não conta: a 9ª fica solta");
});

test("item 8b: selectForSave renumera abas, pares e a ativa; nada marcado = null", () => {
  const tabs = ["a", "b", "c", "d", "e"];
  const pairs: Array<[number, number]> = [[0, 1], [4, 2]];
  assert.deepEqual(selectForSave(tabs, 3, pairs, null), { tabs, active: 3, pairs });
  const r = selectForSave(tabs, 3, pairs, new Set(["p:4-2", "t:3"]));
  assert.deepEqual(r, { tabs: ["c", "d", "e"], active: 1, pairs: [[2, 0]] }, "lado salvo preservado");
  assert.equal(selectForSave(tabs, 3, pairs, new Set(["p:0-1"]))?.active, 0, "ativa desmarcada vira a primeira");
  assert.equal(selectForSave(tabs, 0, pairs, new Set()), null);
});
