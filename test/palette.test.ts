/** Item 8: catálogo e busca da paleta de comandos. */
import { test } from "node:test";
import assert from "node:assert/strict";
// @ts-ignore: módulo JS do navegador.
import { buildPaletteItems, filterPalette, foldText, MAX_PALETTE_RESULTS, moveSelection, PALETTE_ACTIONS, PALETTE_WS_SAVE, scoreMatch } from "../public/palette.js";

type Item = { id: string; group: string; label: string; hint: string };

const ctx = {
  tabs: [{ name: "zsh 1", active: true }, { name: "servidor", active: false }],
  snippets: [{ label: "git status", cmd: "git status\r" }, { label: "claude", cmd: "claude\r" }],
  workspaces: [{ name: "TermPad", tabs: [{}, {}] }, { name: "Seraphim", tabs: [{}] }],
};

test("catálogo: abas, ações, workspaces (abrir e apagar) e snippets, com ids estáveis", () => {
  const items: Item[] = buildPaletteItems(ctx);
  const ids = items.map((i) => i.id);
  assert.deepEqual(ids.slice(0, 2), ["tab:0", "tab:1"]);
  for (const a of PALETTE_ACTIONS) assert.ok(ids.includes(a.id), a.id);
  assert.ok(ids.includes("action:ws-save"));
  assert.ok(ids.includes("ws-open:TermPad") && ids.includes("ws-open:Seraphim"));
  assert.ok(ids.includes("ws-delete:TermPad"));
  assert.ok(ids.includes("snippet:0") && ids.includes("snippet:1"));
  assert.equal(new Set(ids).size, ids.length, "ids repetidos");
  assert.equal(items.find((i) => i.id === "tab:0")!.hint, "aba atual");
  assert.equal(items.find((i) => i.id === "ws-open:TermPad")!.hint, "2 abas");
  assert.equal(items.find((i) => i.id === "ws-open:Seraphim")!.hint, "1 aba");
  assert.equal(items.find((i) => i.id === "snippet:0")!.hint, "git status", "a dica mostra o comando sem o Enter");
  assert.equal(items.find((i) => i.id === "ws-delete:TermPad")!.hint, "pede confirmação");
});

test("catálogo vazio de abas/snippets/workspaces ainda tem as ações e o Salvar workspace", () => {
  const items: Item[] = buildPaletteItems({ tabs: [], snippets: [], workspaces: [] });
  assert.equal(items.length, PALETTE_ACTIONS.length + 1);
  assert.equal(items[0]!.id, "action:ws-save", "sem abas, salvar é o primeiro item");
});

test("ordem: abas, abrir workspaces, Salvar workspace, ações, apagar workspaces, snippets (salvar à vista sem rolar)", () => {
  const ids: string[] = buildPaletteItems(ctx).map((i: Item) => i.id);
  assert.deepEqual(ids.slice(0, 5), ["tab:0", "tab:1", "ws-open:TermPad", "ws-open:Seraphim", "action:ws-save"]);
  assert.equal(ids[5], PALETTE_ACTIONS[0].id);
  const firstDelete = ids.indexOf("ws-delete:TermPad");
  assert.ok(firstDelete > ids.indexOf(PALETTE_ACTIONS.at(-1).id));
  assert.ok(ids.indexOf("snippet:0") > firstDelete);
  assert.equal(PALETTE_ACTIONS.some((a: Item) => a.id === "action:ws-save"), false);
  assert.equal(PALETTE_WS_SAVE.label, "Salvar workspace…");
});

test("foldText tira acento e caixa", () => {
  assert.equal(foldText("Ação Ênfase"), "acao enfase");
});

test("scoreMatch: começo > começo de palavra > trecho > palavras > letras na ordem; sem combinar = null", () => {
  const start = scoreMatch("Nova aba", "nov")!;
  const word = scoreMatch("Fechar aba", "aba")!;
  const inner = scoreMatch("Renomear aba", "omea")!;
  const words = scoreMatch("Abrir workspace: TermPad", "abr term")!;
  const subseq = scoreMatch("Dividir tela", "dvt")!;
  assert.ok(start > word && word > inner && inner > words && words > subseq, `${start} ${word} ${inner} ${words} ${subseq}`);
  assert.equal(scoreMatch("Nova aba", "xyz"), null);
  assert.equal(scoreMatch("Nova aba", "aon"), null, "ordem importa");
  assert.equal(scoreMatch("qualquer", "   "), 0);
  assert.ok(scoreMatch("Ação", "acao")! > 0);
});

test("filterPalette: busca vazia mantém a ordem; busca ordena pelo melhor e empate mantém a ordem", () => {
  const items: Item[] = buildPaletteItems(ctx);
  assert.deepEqual(filterPalette(items, ""), items.slice(0, MAX_PALETTE_RESULTS));
  const r: Item[] = filterPalette(items, "git");
  assert.equal(r[0]!.id, "action:git");
  assert.ok(r.some((i) => i.id === "snippet:0"));
  const ws: Item[] = filterPalette(items, "termpad");
  assert.deepEqual(ws.slice(0, 2).map((i) => i.id), ["ws-open:TermPad", "ws-delete:TermPad"]);
  assert.deepEqual(filterPalette(items, "zzzzqq"), []);
});

test("filterPalette também acha pela dica (atalho ou comando), abaixo do rótulo", () => {
  const items: Item[] = buildPaletteItems(ctx);
  const byHint: Item[] = filterPalette(items, "ctrl+shift+w");
  assert.equal(byHint[0]!.id, "action:close-tab");
});

test("filterPalette limita o número de resultados", () => {
  const many = Array.from({ length: 200 }, (_, i) => ({ id: `x:${i}`, group: "action", label: `item ${i}`, hint: "" }));
  assert.equal(filterPalette(many, "item").length, MAX_PALETTE_RESULTS);
  assert.equal(filterPalette(many, "").length, MAX_PALETTE_RESULTS);
});

test("moveSelection dá a volta e trata lista vazia", () => {
  assert.equal(moveSelection(0, 3, 1), 1);
  assert.equal(moveSelection(2, 3, 1), 0);
  assert.equal(moveSelection(0, 3, -1), 2);
  assert.equal(moveSelection(-1, 3, 1), 0);
  assert.equal(moveSelection(-1, 3, -1), 2);
  assert.equal(moveSelection(0, 0, 1), -1);
});

test("palette.js não executa nada nem toca no DOM (módulo puro)", async () => {
  const { readFileSync } = await import("node:fs");
  const src = readFileSync(new URL("../public/palette.js", import.meta.url), "utf8");
  for (const forbidden of ["document", "window", "innerHTML", "send(", "fetch(", "eval("]) {
    assert.ok(!src.includes(forbidden), forbidden);
  }
});

test("F1 a F12 (item 17): 12 itens com a sequência do xterm; sem pedir, não aparecem", async () => {
  // @ts-ignore: módulo JS do navegador.
  const { FUNCTION_KEYS } = await import("../public/keys.js");
  assert.equal(FUNCTION_KEYS.length, 12);
  assert.equal(new Set(FUNCTION_KEYS).size, 12);
  assert.deepEqual([FUNCTION_KEYS[0], FUNCTION_KEYS[1], FUNCTION_KEYS[4], FUNCTION_KEYS[11]], ["\x1bOP", "\x1bOQ", "\x1b[15~", "\x1b[24~"]);
  const items = buildPaletteItems({ ...ctx, functionKeys: FUNCTION_KEYS.length });
  assert.equal(items.filter((i: Item) => i.id.startsWith("fkey:")).length, 12);
  assert.equal(filterPalette(items, "f2")[0].id, "fkey:2");
  assert.equal(filterPalette(items, "f1")[0].id, "fkey:1");
  assert.equal(buildPaletteItems(ctx).some((i: Item) => i.id.startsWith("fkey:")), false);
});
