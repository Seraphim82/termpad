/** Item 8b: pares de abas divididas (módulo puro do app). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
// @ts-ignore: módulo JS do navegador.
import { addPair, appendPairs, freeColor, layoutFor, looseTabs, MAX_PAIRS, PAIR_COLORS, pairOf, pairsFromIndices, pairsToIndices, partnerOf, pickPartner, prunePairs, removeTab, restorePairs, serializePairs } from "../public/pairs.js";

type P = { left: string; right: string; color: number };
const tabs = ["a", "b", "c", "d", "e"];

test("addPair: a que vem antes na barra fica à esquerda, seja qual for a ativa", () => {
  const p1 = addPair([], tabs, "c", "a");
  assert.deepEqual(p1, [{ left: "a", right: "c", color: 0 }]);
  const p2 = addPair([], tabs, "a", "c");
  assert.deepEqual(p2, p1);
});

test("addPair recusa aba repetida, aba já em par, aba fora da lista e passa do limite", () => {
  const one = addPair([], tabs, "a", "b");
  assert.deepEqual(addPair(one, tabs, "a", "c"), one, "a já tem par");
  assert.deepEqual(addPair(one, tabs, "c", "b"), one, "b já tem par");
  assert.deepEqual(addPair([], tabs, "a", "a"), []);
  assert.deepEqual(addPair([], tabs, "a", "zz"), []);
  const many = Array.from({ length: 10 }, (_, i) => `t${i}`);
  let pairs: P[] = [];
  for (let i = 0; i < 10; i += 2) pairs = addPair(pairs, many, many[i], many[i + 1]);
  assert.equal(pairs.length, MAX_PAIRS);
});

test("addPair não altera a lista recebida", () => {
  const one = addPair([], tabs, "a", "b");
  const copy = structuredClone(one);
  addPair(one, tabs, "c", "d");
  removeTab(one, "a");
  assert.deepEqual(one, copy);
});

test("vários pares: 4 abas = pares 1+2 e 3+4, cada um com sua cor", () => {
  let pairs: P[] = addPair([], tabs, "a", "b");
  pairs = addPair(pairs, tabs, "c", "d");
  assert.deepEqual(pairs.map((p) => p.color), [0, 1]);
  assert.equal(partnerOf(pairs, "a"), "b");
  assert.equal(partnerOf(pairs, "d"), "c");
  assert.equal(partnerOf(pairs, "e"), null);
  assert.deepEqual(looseTabs(tabs, pairs), ["e"]);
});

test("layoutFor: abrir qualquer aba do par mostra as duas sempre no mesmo lado; solta = tela toda", () => {
  const pairs = addPair(addPair([], tabs, "b", "a"), tabs, "c", "d");
  assert.deepEqual(layoutFor(pairs, "a"), { left: "a", right: "b" });
  assert.deepEqual(layoutFor(pairs, "b"), { left: "a", right: "b" });
  assert.deepEqual(layoutFor(pairs, "d"), { left: "c", right: "d" });
  assert.equal(layoutFor(pairs, "e"), null);
  assert.equal(layoutFor(pairs, null), null);
});

test("removeTab (fechar ou desfazer): a outra aba fica sozinha e os outros pares continuam", () => {
  const pairs = addPair(addPair([], tabs, "a", "b"), tabs, "c", "d");
  const after = removeTab(pairs, "b");
  assert.equal(pairOf(after, "a"), null);
  assert.deepEqual(after, [{ left: "c", right: "d", color: 1 }], "cor do outro par não muda");
  assert.deepEqual(removeTab(pairs, "e"), pairs);
});

test("freeColor reaproveita a cor liberada e, com todas em uso, pega a menos usada", () => {
  const pairs: P[] = [{ left: "a", right: "b", color: 1 }];
  assert.equal(freeColor([]), 0);
  assert.equal(freeColor(pairs), 0);
  const all: P[] = PAIR_COLORS.map((_: unknown, i: number) => ({ left: `l${i}`, right: `r${i}`, color: i }));
  all.push({ left: "x", right: "y", color: 0 });
  assert.equal(freeColor(all), 1);
});

test("pickPartner: a solta mais próxima à direita, senão à esquerda, senão nenhuma", () => {
  const pairs = addPair([], tabs, "b", "c");
  assert.equal(pickPartner(tabs, pairs, "a"), "d", "pula o par b+c");
  assert.equal(pickPartner(tabs, pairs, "e"), "d");
  assert.equal(pickPartner(tabs, pairs, "b"), null, "aba com par não escolhe outra");
  assert.equal(pickPartner(["a"], [], "a"), null);
  assert.equal(pickPartner(tabs, [], "zz"), null);
});

test("prunePairs tira par com aba fechada", () => {
  const pairs = addPair(addPair([], tabs, "a", "b"), tabs, "c", "d");
  assert.deepEqual(prunePairs(pairs, ["a", "b", "c"]), [pairs[0]]);
});

test("pairsToIndices / pairsFromIndices: ida e volta, respeitando o limite de abas salvas", () => {
  const pairs = addPair(addPair([], tabs, "a", "b"), tabs, "c", "e");
  assert.deepEqual(pairsToIndices(pairs, tabs), [[0, 1], [2, 4]]);
  assert.deepEqual(pairsToIndices(pairs, tabs, 4), [[0, 1]], "par com aba fora das salvas não vai");
  const back = pairsFromIndices([[0, 1], [2, 4]], (i: number) => tabs[i]);
  assert.deepEqual(back.map((p: P) => [p.left, p.right]), [["a", "b"], ["c", "e"]]);
});

test("pairsFromIndices ignora índice inválido, aba repetida e aba que ficou de fora", () => {
  const opened = new Map([[0, "a"], [1, "b"], [2, "c"]]);
  const back = pairsFromIndices([[0, 1], [1, 2], [2, 7], [2, 2]], (i: number) => opened.get(i));
  assert.deepEqual(back.map((p: P) => [p.left, p.right]), [["a", "b"]]);
});

test("pairs.js é módulo puro: não toca no DOM nem executa nada", () => {
  const src = readFileSync(new URL("../public/pairs.js", import.meta.url), "utf8");
  assert.doesNotMatch(src, /document\.|window\.|innerHTML|fetch\(|eval\(|new Function/);
});

test("pairs.js está na lista fechada de arquivos estáticos", async () => {
  const { ROUTES } = await import("../src/static.ts");
  assert.match(ROUTES["/pairs.js"]!.type, /javascript/);
});

test("appendPairs mantém o lado salvo, dá cor livre e ignora par com aba já pareada", () => {
  const cur = addPair([], tabs, "a", "b");
  const out = appendPairs(cur, [{ left: "d", right: "c", color: 0 }, { left: "b", right: "e", color: 0 }, { left: "e", right: "e", color: 0 }]);
  assert.deepEqual(out, [{ left: "a", right: "b", color: 0 }, { left: "d", right: "c", color: 1 }]);
  assert.deepEqual(cur, [{ left: "a", right: "b", color: 0 }], "não altera a lista recebida");
});

test("serializePairs/restorePairs: os pares voltam ao reabrir, com lado e cor, pelos ids das sessões", () => {
  const pairs = addPair(addPair([], tabs, "a", "b"), tabs, "d", "c");
  const ids: Record<string, string | null> = { a: "id-a", b: "id-b", c: "id-c", d: "id-d", e: null };
  const text = serializePairs(pairs, (t: string) => ids[t]);
  const byId = (id: string) => Object.keys(ids).find((k) => ids[k] === id);
  assert.deepEqual(restorePairs(text, byId), pairs);
  assert.equal(serializePairs(addPair([], tabs, "a", "e"), (t: string) => ids[t]), "[]", "aba sem id não entra");
});

test("restorePairs ignora lixo, aba que sumiu, aba repetida e cor inválida (nunca quebra)", () => {
  const byId = (id: string) => (["x", "y", "z"].includes(id) ? id : undefined);
  for (const bad of [null, "", "{", "{}", '"x"', "[1]", '[["x"]]', '[["x","x",0]]', '[["x","sumiu",0]]', '[[1,2,0]]']) {
    assert.deepEqual(restorePairs(bad, byId), [], String(bad));
  }
  const r = restorePairs('[["x","y",99],["y","z",1],["z","x",0]]', byId);
  assert.deepEqual(r, [{ left: "x", right: "y", color: 0 }], "cor inválida vira livre; aba já pareada fica de fora");
  const many = JSON.stringify(Array.from({ length: 6 }, (_, i) => [`l${i}`, `r${i}`, i]));
  assert.equal(restorePairs(many, (id: string) => id).length, MAX_PAIRS);
});
