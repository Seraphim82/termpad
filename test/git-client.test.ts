/**
 * Git e diff (TermPad 2.0, item 5): lógica pura do painel (public/git.js) e a ligação no app.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ROUTES } from "../src/static.ts";
import {
  branchSummary,
  canPush,
  commitLabel,
  diffStats,
  gitErrorMessage,
  groupEntries,
  parseDiff,
  acceptReviewed,
  pushLabel,
  reviewNotice,
  snapshotStaged,
  statusLabel,
  unreviewedPaths,
  // @ts-ignore: módulo JS do navegador, testado direto no Node.
} from "../public/git.js";

const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
const e = (path: string, kind: string, index: string, worktree: string, extra: Record<string, unknown> = {}) => ({
  path, kind, index, worktree, protected: false, ...extra,
});
const branch = (o: Record<string, unknown> = {}) => ({ oid: "a".repeat(40), head: "main", upstream: "origin/main", ahead: 0, behind: 0, ...o });
const origin = { name: "origin", url: "git@github.com:x/y.git" };

test("groupEntries: conflito, preparado, alterado e novo; arquivo com os dois lados aparece nas duas seções; ordem por nome", () => {
  const g = groupEntries([
    e("z.ts", "changed", ".", "M"),
    e("b.ts", "changed", "M", "M"),
    e("a.ts", "changed", "A", "."),
    e("novo.md", "untracked", "?", "?"),
    e("c.ts", "unmerged", "U", "U"),
    e("r.ts", "renamed", "R", ".", { origPath: "q.ts" }),
  ]);
  const paths = (l: { path: string }[]) => l.map((x) => x.path);
  assert.deepEqual(paths(g.conflicts), ["c.ts"]);
  assert.deepEqual(paths(g.staged), ["a.ts", "b.ts", "r.ts"]);
  assert.deepEqual(paths(g.changed), ["b.ts", "z.ts"]);
  assert.deepEqual(paths(g.untracked), ["novo.md"]);
  assert.deepEqual(groupEntries([]), { conflicts: [], staged: [], changed: [], untracked: [] });
});

test("statusLabel", () => {
  assert.equal(statusLabel("M"), "modificado");
  assert.equal(statusLabel("A"), "novo");
  assert.equal(statusLabel("?"), "novo");
  assert.equal(statusLabel("D"), "apagado");
  assert.equal(statusLabel("R"), "renomeado");
  assert.equal(statusLabel("U"), "conflito");
  assert.equal(statusLabel("X"), "alterado");
});

test("parseDiff: tipos de linha e números da linha antiga/nova; diffStats conta + e −", () => {
  const diff = [
    "diff --git a/x.ts b/x.ts",
    "index 1..2 100644",
    "--- a/x.ts",
    "+++ b/x.ts",
    "@@ -10,3 +10,4 @@ function f() {",
    " contexto",
    "-velha",
    "+nova",
    "+outra",
    " fim",
    "\\ No newline at end of file",
    "",
  ].join("\n");
  const lines = parseDiff(diff);
  assert.deepEqual(
    lines.map((l: { kind: string; oldNo: number | null; newNo: number | null }) => [l.kind, l.oldNo, l.newNo]),
    [
      ["meta", null, null],
      ["meta", null, null],
      ["meta", null, null],
      ["meta", null, null],
      ["hunk", null, null],
      ["ctx", 10, 10],
      ["del", 11, null],
      ["add", null, 11],
      ["add", null, 12],
      ["ctx", 12, 13],
      ["note", null, null],
    ],
  );
  assert.deepEqual(diffStats(lines), { add: 2, del: 1 });
  assert.deepEqual(parseDiff(""), []);
  // "--- a/" e "+++ b/" do cabeçalho não contam como linha removida/adicionada.
  assert.deepEqual(diffStats(parseDiff("--- a/x\n+++ b/x\n")), { add: 0, del: 0 });
});

test("branchSummary: em dia, à frente/atrás, nunca enviado, sem remoto, destacado, sem commits", () => {
  assert.equal(branchSummary(branch(), origin), "main · origin/main em dia");
  assert.equal(branchSummary(branch({ ahead: 2, behind: 1 }), origin), "main · origin/main ↑2 ↓1");
  assert.equal(branchSummary(branch({ upstream: null }), origin), "main · ainda não enviado para origin");
  assert.equal(branchSummary(branch({ upstream: null }), null), "main · sem remoto");
  assert.equal(branchSummary(branch({ head: null, upstream: null }), null), "HEAD destacado (aaaaaaa)");
  assert.equal(branchSummary(branch({ oid: null, upstream: null }), null), "main · sem commits ainda · sem remoto");
});

test("canPush / pushLabel: só com algo a enviar; segundo toque deixa o destino explícito", () => {
  assert.equal(canPush(branch(), origin), false, "em dia: nada a enviar");
  assert.equal(canPush(branch({ ahead: 1 }), origin), true);
  assert.equal(canPush(branch({ upstream: null }), origin), true, "branch novo");
  assert.equal(canPush(branch({ ahead: 1 }), null), false);
  assert.equal(canPush(branch({ ahead: 1, head: null }), origin), false, "HEAD destacado");
  assert.equal(canPush(branch({ oid: null, upstream: null }), origin), false, "sem commits");
  assert.equal(pushLabel(branch({ ahead: 1 }), origin, false), "Enviar 1 commit → origin/main");
  assert.equal(pushLabel(branch({ ahead: 3 }), origin, false), "Enviar 3 commits → origin/main");
  assert.equal(pushLabel(branch({ upstream: null }), origin, false), "Enviar → origin/main");
  assert.equal(pushLabel(branch({ ahead: 1 }), origin, true), "Toque de novo: enviar para origin/main");
  assert.equal(commitLabel(0), "Commit (nada preparado)");
  assert.equal(commitLabel(1), "Commit de 1 arquivo");
  assert.equal(commitLabel(4), "Commit de 4 arquivos");
  assert.equal(commitLabel(4, 1, false), "Commit de 4 arquivos", "marcado sem toque: rótulo normal");
  assert.equal(commitLabel(4, 1, true), "Toque de novo: commit incluindo 1 marcado");
  assert.equal(commitLabel(4, 2, true), "Toque de novo: commit incluindo 2 marcados");
  assert.equal(commitLabel(4, 0, true), "Commit de 4 arquivos", "sem marcado não há segundo toque");
});

test("selo 'novo desde a sua revisão': entrou ou mudou em Preparados sem gesto seu", () => {
  const oid = (c: string) => c.repeat(40);
  const before = [
    e("README.md", "changed", "M", ".", { indexOid: oid("a") }),
    e("x.ts", "changed", ".", "M"),
    e("novo.md", "untracked", "?", "?"),
  ];
  const reviewed = snapshotStaged(before);
  assert.deepEqual([...reviewed.keys()], ["README.md"], "só o preparado entra na foto");
  assert.deepEqual(unreviewedPaths(reviewed, before), []);
  assert.deepEqual(unreviewedPaths(null, before), [], "sem foto (primeira carga) não marca nada");

  const after = [
    e("README.md", "changed", "M", ".", { indexOid: oid("b") }), // agente preparou outro conteúdo no mesmo arquivo
    e("agente.txt", "changed", "A", ".", { indexOid: oid("c") }), // agente preparou arquivo novo
    e("x.ts", "changed", ".", "M"), // não preparado: nunca marca
    e("conflito.ts", "unmerged", "U", "U"),
    e("r.ts", "renamed", "R", ".", { origPath: "q.ts", indexOid: oid("d") }),
  ];
  assert.deepEqual(unreviewedPaths(reviewed, after), ["README.md", "agente.txt", "r.ts"]);

  acceptReviewed(reviewed, after, ["agente.txt"]); // abriu o diff / preparou pelo painel
  assert.deepEqual(unreviewedPaths(reviewed, after), ["README.md", "r.ts"]);
  acceptReviewed(reviewed, [], ["README.md"]); // saiu de Preparados: sai da foto
  assert.equal(reviewed.has("README.md"), false);

  // Mesmo arquivo renomeado de outro jeito também conta como mudança.
  const r1 = snapshotStaged([e("r.ts", "renamed", "R", ".", { origPath: "q.ts", indexOid: oid("d") })]);
  assert.deepEqual(unreviewedPaths(r1, [e("r.ts", "renamed", "R", ".", { origPath: "outro.ts", indexOid: oid("d") })]), ["r.ts"]);

  assert.equal(reviewNotice([]), "");
  assert.match(reviewNotice(["agente.txt"]), /^1 item entrou ou mudou em Preparados desde a sua revisão.*agente\.txt/);
  assert.match(reviewNotice(["a", "b", "c", "d", "e"]), /^5 itens .*a, b, c e mais 2\./);
});

test("gitErrorMessage: todo código de erro que o Mac devolve tem mensagem própria", () => {
  const server = read("../src/server.ts");
  const handleGit = server.slice(server.indexOf("function handleGit("), server.indexOf("// Proteção anti-Slowloris"));
  const codes = new Set<string>();
  for (const src of [read("../src/git.ts"), handleGit]) {
    for (const line of src.split("\n")) {
      if (!/error[:?]|error =/.test(line) && !/\? "[a-z_]+" : "[a-z_]+"/.test(line)) continue;
      for (const m of line.matchAll(/"([a-z]+(?:_[a-z]+)+)"/g)) codes.add(m[1] as string);
    }
  }
  const gitCodes = [...codes];
  const generic = new Set([gitErrorMessage(400), gitErrorMessage(403), gitErrorMessage(404), gitErrorMessage(409), gitErrorMessage(413), gitErrorMessage(422), gitErrorMessage(500)]);
  for (const c of gitCodes) {
    if (c === "body_too_large") continue; // genérico (413) basta
    const msg = gitErrorMessage(400, c, { keys: ["filter.x.clean"], detail: "detalhe" });
    assert.ok(!generic.has(msg), `sem mensagem própria para ${c}`);
  }
  assert.match(gitErrorMessage(422, "unsafe_repo_config", { keys: ["filter.x.clean", "core.sshcommand"] }), /filter\.x\.clean, core\.sshcommand/);
  assert.equal(gitErrorMessage(422, "commit_blocked", { detail: "TermPad barrou o commit" }), "TermPad barrou o commit");
  assert.match(gitErrorMessage(422, "push_rejected"), /Nada foi forçado/);
  assert.equal(gitErrorMessage(401), "Token recusado.");
});

test("app: git.js servido pela lista fechada; botão 🔀 na barra; painel só com textContent; sem botões perigosos", () => {
  assert.ok(Object.hasOwn(ROUTES, "/git.js"));
  assert.match(ROUTES["/git.js"].type, /javascript/);
  const html = read("../public/index.html");
  assert.match(html, /<button data-key="git"[^>]*>🔀<\/button>/);
  for (const id of ["git", "git-list", "git-message", "git-commit", "git-push", "git-diff-text", "git-note"]) {
    assert.match(html, new RegExp(`id="${id}"`), id);
  }
  const app = read("../public/app.js");
  assert.match(app, /from "\.\/git\.js\?v=__VERSION__"/);
  assert.match(app, /if \(key === "git"\)/);
  const start = app.indexOf("// === Git e diff (item 5) ===");
  const end = app.indexOf("// === fim de git e diff ===");
  assert.ok(start > 0 && end > start);
  const panel = app.slice(start, end);
  assert.doesNotMatch(panel, /innerHTML|outerHTML|insertAdjacentHTML/);
  assert.doesNotMatch(panel, /reset|clean|force|checkout/i, "nada de reset/clean/force/checkout no painel");
  // Push só no segundo toque e sempre com o commit que estava na tela.
  assert.match(panel, /classList\.contains\("armed"\)/);
  assert.match(panel, /branch: b\.head, oid: b\.oid/);
  assert.match(panel, /expect: gitState\.stagedPrint/);
  // Selo: gestos seus contam como revisão; commit seu recomeça a foto; marcado pede segundo toque.
  assert.match(panel, /loadGit\(\{ accept: \[e\.path\] \}\)/);
  assert.match(panel, /loadGit\(\{ restart: committed \}\)/);
  assert.match(panel, /gitState\.marked\.length > 0 && !gitCommitBtn\.classList\.contains\("armed"\)/);
  assert.match(html, /id="git-review"/);
});
