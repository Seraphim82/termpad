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
  split: 1,
  ...extra,
});

function tmp() {
  const dir = mkdtempSync(join(tmpdir(), "termpad-ws-"));
  return { dir, file: join(dir, "sub", "workspaces.json"), done: () => rmSync(dir, { recursive: true, force: true }) };
}

test("workspace não tem campo de comando: campos extras somem ao ler e nunca são gravados", () => {
  const parsed = parseWorkspace({ ...ws("a"), split: null, cmd: "rm -rf ~", tabs: [{ name: "x", dir: null, cmd: "ls" }] });
  assert.deepEqual(parsed, { name: "a", tabs: [{ name: "x", dir: null }], active: 0, split: null });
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
  assert.ok(parseWorkspace(ws("sem split", { split: null })));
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
    ws("a", { split: 0 }), // igual à ativa
    ws("a", { split: 5 }),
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
    saveWorkspaces(t.file, [ws("a"), ws("b", { split: null })]);
    assert.equal(statSync(t.file).mode & 0o777, 0o600);
    assert.deepEqual(readdirSync(join(t.dir, "sub")), ["workspaces.json"]);
    assert.deepEqual(loadWorkspaces(t.file), { ok: true, workspaces: [ws("a"), ws("b", { split: null })] });
    assert.ok(readFileSync(t.file, "utf8").endsWith("\n"));
  } finally {
    t.done();
  }
});

test("upsertWorkspace troca o de mesmo nome (sem maiúsculas) e recusa o 21º", () => {
  const a2 = ws("A", { split: null });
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
    split: null,
  });
  const bad: unknown[] = [
    null,
    { name: "", tabs: [{ name: "a" }], active: 0 },
    { name: "x", tabs: [], active: 0 },
    { name: "x", tabs: [{ name: "a", session: "../etc" }], active: 0 },
    { name: "x", tabs: [{ name: "a" }], active: 1 },
    { name: "x", tabs: [{ name: "a" }, { name: "b" }], active: 0, split: 0 },
    { name: "x", tabs: Array.from({ length: MAX_WORKSPACE_TABS + 1 }, () => ({ name: "t" })), active: 0 },
  ];
  for (const b of bad) assert.equal(parseSaveRequest(b), null, JSON.stringify(b));
});
