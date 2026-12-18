/** Item 8: armazenamento dos workspaces (validação, limites, arquivo ilegível, gravação atômica). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  loadWorkspaces,
  MAX_WORKSPACE_TABS,
  MAX_WORKSPACES,
  MAX_WORKSPACES_FILE_BYTES,
  parseSaveRequest,
  parseStore,
  parsePairs,
  parseWorkspace,
  removeWorkspace,
  sanitizeWorkspaceDir,
  saveWorkspaces,
  upsertWorkspace,
  type Workspace,
} from "../src/workspaces.ts";

const ws = (name: string, extra: Partial<Workspace> = {}): Workspace => ({
  name,
  tabs: [{ name: "zsh 1", dir: "~/proj" }, { name: "servidor", dir: null }],
  active: 0,
  pairs: [[0, 1]],
  ...extra,
});
/** Formato antigo (item 8): um único `split`, sem `pairs`. */
const legacy = (name: string, extra: Record<string, unknown> = {}) => ({
  name,
  tabs: [{ name: "zsh 1", dir: "~/proj" }, { name: "servidor", dir: null }, { name: "c", dir: null }],
  active: 0,
  split: 1,
  ...extra,
});

function tmp() {
  const dir = mkdtempSync(join(tmpdir(), "termpad-ws-"));
  return { dir, file: join(dir, "sub", "workspaces.json"), done: () => rmSync(dir, { recursive: true, force: true }) };
}

test("workspace não tem campo de comando: campos extras somem ao ler e nunca são gravados", () => {
  const parsed = parseWorkspace({ ...ws("a"), pairs: [], cmd: "rm -rf ~", tabs: [{ name: "x", dir: null, cmd: "ls" }] });
  assert.deepEqual(parsed, { name: "a", tabs: [{ name: "x", dir: null }], active: 0, pairs: [] });
});

test("sanitizeWorkspaceDir: só ~ ou ~/…, sem .., sem controle, até 512", () => {
  assert.equal(sanitizeWorkspaceDir("~"), "~");
  assert.equal(sanitizeWorkspaceDir("~/proj/sub"), "~/proj/sub");
  for (const bad of ["/etc", "proj", "~/../x", "~/a/../../b", "~/a\nb", "~/a\x00", "", "~/" + "a".repeat(600), 3, null]) {
    assert.equal(sanitizeWorkspaceDir(bad), null, JSON.stringify(bad));
  }
});

test("parseWorkspace recusa índices, nomes e listas inválidos", () => {
  assert.ok(parseWorkspace(ws("ok")));
  assert.ok(parseWorkspace(ws("sem pares", { pairs: [] })));
  const bad: unknown[] = [
    null,
    "x",
    ws("", {}),
    ws("a\x1b[31m"),
    ws("a", { tabs: [] }),
    ws("a", { tabs: Array.from({ length: MAX_WORKSPACE_TABS + 1 }, () => ({ name: "t", dir: null })) }),
    ws("a", { active: 2 }),
    ws("a", { active: -1 }),
    ws("a", { active: 0.5 }),
    legacy("a", { split: 0 }), // formato antigo: igual à ativa
    legacy("a", { split: 5 }),
    legacy("a", { split: "1" }),
    { ...ws("a"), split: 1 }, // os dois formatos juntos: ambíguo
    (({ pairs: _p, ...rest }) => rest)(ws("a")), // nenhum dos dois
    ws("a", { pairs: [[0, 0]] }),
    ws("a", { pairs: [[0, 2]] }),
    ws("a", { pairs: [[0]] as never }),
    ws("a", { pairs: [[0, 1, 1]] as never }),
    ws("a", { pairs: [[0.5, 1]] }),
    ws("a", { pairs: "0,1" as never }),
    ws("a", { tabs: [{ name: "t", dir: "/etc" }] }),
    ws("a", { tabs: [{ name: "", dir: null }] }),
    { ...ws("a"), name: "x".repeat(41) },
  ];
  for (const b of bad) assert.equal(parseWorkspace(b), null, JSON.stringify(b));
});

test("parseStore: vazio = lista vazia; JSON ruim, formato errado, nome repetido ou acima do limite = ilegível", () => {
  assert.deepEqual(parseStore(""), { ok: true, workspaces: [] });
  assert.deepEqual(parseStore(JSON.stringify({ workspaces: [ws("a")] })), { ok: true, workspaces: [ws("a")] });
  for (const text of [
    "{",
    "[]",
    "null",
    JSON.stringify({ workspaces: "x" }),
    JSON.stringify({ workspaces: [ws("a"), ws("A")] }),
    JSON.stringify({ workspaces: [ws("a"), { name: "b" }] }),
    JSON.stringify({ workspaces: Array.from({ length: MAX_WORKSPACES + 1 }, (_, i) => ws(`w${i}`)) }),
  ]) {
    assert.deepEqual(parseStore(text), { ok: false }, text.slice(0, 60));
  }
});

test("loadWorkspaces: sem arquivo = vazio; arquivo enorme ou ilegível = { ok: false }", () => {
  const t = tmp();
  try {
    assert.deepEqual(loadWorkspaces(t.file), { ok: true, workspaces: [] });
    const big = join(t.dir, "big.json");
    writeFileSync(big, " ".repeat(MAX_WORKSPACES_FILE_BYTES + 1));
    assert.deepEqual(loadWorkspaces(big), { ok: false });
    const broken = join(t.dir, "broken.json");
    writeFileSync(broken, "{ quebrado");
    assert.deepEqual(loadWorkspaces(broken), { ok: false });
    assert.deepEqual(loadWorkspaces(t.dir), { ok: false }, "pasta no lugar do arquivo");
  } finally {
    t.done();
  }
});

test("saveWorkspaces: cria a pasta, grava 0600, troca atômica sem sobrar temporário, e relê igual", () => {
  const t = tmp();
  try {
    saveWorkspaces(t.file, [ws("a")]);
    saveWorkspaces(t.file, [ws("a"), ws("b", { pairs: [] })]);
    assert.equal(statSync(t.file).mode & 0o777, 0o600);
    assert.deepEqual(readdirSync(join(t.dir, "sub")), ["workspaces.json"]);
    assert.deepEqual(loadWorkspaces(t.file), { ok: true, workspaces: [ws("a"), ws("b", { pairs: [] })] });
    assert.doesNotMatch(readFileSync(t.file, "utf8"), /"split"/, "grava só o formato novo");
    assert.ok(readFileSync(t.file, "utf8").endsWith("\n"));
  } finally {
    t.done();
  }
});

test("upsertWorkspace troca o de mesmo nome (sem maiúsculas) e recusa o 21º", () => {
  const a2 = ws("A", { pairs: [] });
  assert.deepEqual(upsertWorkspace([ws("a"), ws("b")], a2), [a2, ws("b")]);
  const full = Array.from({ length: MAX_WORKSPACES }, (_, i) => ws(`w${i}`));
  assert.equal(upsertWorkspace(full, ws("novo")), null);
  assert.equal(upsertWorkspace(full, ws("W3"))?.length, MAX_WORKSPACES, "trocar continua valendo com a lista cheia");
});

test("removeWorkspace tira pelo nome e devolve null quando não acha", () => {
  assert.deepEqual(removeWorkspace([ws("a"), ws("b")], "B"), [ws("a")]);
  assert.equal(removeWorkspace([ws("a")], "z"), null);
});

test("parseSaveRequest valida o corpo do salvar", () => {
  const id = "0b7f4c2e-1111-4a2b-9c3d-123456789abc";
  assert.deepEqual(parseSaveRequest({ name: " meu  projeto ", tabs: [{ session: id, name: "zsh 1" }, { name: "b" }], active: 1 }), {
    name: "meu projeto",
    tabs: [{ session: id, name: "zsh 1" }, { session: null, name: "b" }],
    active: 1,
    pairs: [],
  });
  const bad: unknown[] = [
    null,
    { name: "", tabs: [{ name: "a" }], active: 0 },
    { name: "x", tabs: [], active: 0 },
    { name: "x", tabs: [{ name: "a", session: "../etc" }], active: 0 },
    { name: "x", tabs: [{ name: "a" }], active: 1 },
    { name: "x", tabs: [{ name: "a" }, { name: "b" }], active: 0, split: 0 },
    { name: "x", tabs: [{ name: "a" }, { name: "b" }], active: 0, pairs: [[0, 0]] },
    { name: "x", tabs: [{ name: "a" }, { name: "b" }], active: 0, pairs: [[0, 1]], split: 1 },
    { name: "x", tabs: [{ name: "a" }, { name: "b" }, { name: "c" }], active: 0, pairs: [[0, 1], [1, 2]] },
    { name: "x", tabs: Array.from({ length: MAX_WORKSPACE_TABS + 1 }, () => ({ name: "t" })), active: 0 },
  ];
  for (const b of bad) assert.equal(parseSaveRequest(b), null, JSON.stringify(b));
});

test("item 8b: vários pares, cada aba em no máximo um par, até 4 pares", () => {
  const nine = Array.from({ length: 9 }, (_, i) => ({ name: `t${i}`, dir: null }));
  const four: Array<[number, number]> = [[0, 1], [3, 2], [4, 5], [6, 7]];
  assert.deepEqual(parseWorkspace(ws("a", { tabs: nine, pairs: four }))?.pairs, four, "lado de cada aba preservado ([3, 2])");
  assert.equal(parseWorkspace(ws("a", { tabs: nine, pairs: [...four, [8, 0]] })), null, "5º par");
  assert.equal(parseWorkspace(ws("a", { tabs: nine, pairs: [[0, 1], [1, 2]] })), null, "aba em dois pares");
  assert.equal(parsePairs([[0, 1]], 2)?.length, 1);
  assert.equal(parsePairs([[0, 1]], 1), null);
});

test("item 8b: workspace salvo no formato antigo (split) continua abrindo, como um par", () => {
  assert.deepEqual(parseWorkspace(legacy("velho"))?.pairs, [[0, 1]]);
  assert.deepEqual(parseWorkspace(legacy("velho", { active: 2, split: 1 }))?.pairs, [[1, 2]], "a que vem antes fica à esquerda");
  assert.deepEqual(parseWorkspace(legacy("velho", { split: null }))?.pairs, []);
  const t = tmp();
  try {
    saveWorkspaces(t.file, []);
    writeFileSync(t.file, JSON.stringify({ workspaces: [legacy("velho"), ws("novo")] }));
    const r = loadWorkspaces(t.file);
    assert.ok(r.ok);
    assert.deepEqual(r.ok && r.workspaces.map((w) => w.pairs), [[[0, 1]], [[0, 1]]]);
  } finally {
    t.done();
  }
});

test("item 8b: salvar aceita pares (app novo) e o split antigo (página antiga ainda aberta)", () => {
  const tabs = [{ name: "a" }, { name: "b" }, { name: "c" }, { name: "d" }];
  assert.deepEqual(parseSaveRequest({ name: "x", tabs, active: 0, pairs: [[0, 1], [3, 2]] })?.pairs, [[0, 1], [3, 2]]);
  assert.deepEqual(parseSaveRequest({ name: "x", tabs, active: 2, split: 0 })?.pairs, [[0, 2]]);
  assert.deepEqual(parseSaveRequest({ name: "x", tabs, active: 0, split: null })?.pairs, []);
});
