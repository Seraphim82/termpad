/**
 * Git e diff (TermPad 2.0, item 5): parser do status, proteções contra o repositório executar programas,
 * preparar/tirar, commit com os hooks do TermPad e push — em repositórios git de verdade (pasta temporária).
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cleanCommitMessage, cleanOutput, createGitRunner, GitService, hideCredentials, parsePorcelainV2, type Repo } from "../src/git.ts";
import { safeGitEnv, TERMPAD_HOOKS_DIR, unsafeRepoConfigKeys } from "../src/git-safe.ts";
import { checkDiffText, checkMessage, findSecret, formatProblems, isConflictMarker, isProtectedFile } from "../src/git-check.ts";

// Segredos de mentira montados em pedaços (este arquivo não pode ele mesmo parecer ter segredo).
const AWS_KEY = ["AKIA", "ABCDEFGHIJKLMNOP"].join("");
const GH_TOKEN = ["ghp", "_", "a".repeat(36)].join("");

let base = "";
const savedEnv: Record<string, string | undefined> = {};

before(() => {
  base = mkdtempSync(join(tmpdir(), "termpad-git-"));
  // Isola dos gitconfig do Mac (git-lfs, gh, assinatura...): só a identidade do teste.
  const globalCfg = join(base, "gitconfig");
  writeFileSync(globalCfg, "[user]\n\tname = Teste\n\temail = teste@example.invalid\n[init]\n\tdefaultBranch = main\n");
  for (const k of ["GIT_CONFIG_GLOBAL", "GIT_CONFIG_NOSYSTEM", "HOME"]) savedEnv[k] = process.env[k];
  process.env.GIT_CONFIG_GLOBAL = globalCfg;
  process.env.GIT_CONFIG_NOSYSTEM = "1";
});

after(() => {
  for (const [k, v] of Object.entries(savedEnv)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  rmSync(base, { recursive: true, force: true });
});

let counter = 0;
/** Raiz permitida nova com um repositório `proj` dentro (1 commit com README). */
function makeRepo(opts: { commit?: boolean } = {}) {
  const root = join(base, `root${++counter}`);
  const top = join(root, "proj");
  mkdirSync(top, { recursive: true });
  git(top, "init", "-q");
  if (opts.commit !== false) {
    writeFileSync(join(top, "README.md"), "linha 1\nlinha 2\n");
    git(top, "add", "README.md");
    git(top, "commit", "-q", "-m", "primeiro");
  }
  return { root, top, svc: new GitService(root) };
}

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, env: safeGitEnv(), encoding: "utf8" });
}

async function repoOf(svc: GitService, path: string, baseDir?: string): Promise<Repo> {
  const r = await svc.findRepo(path, baseDir);
  assert.ok(r.ok, JSON.stringify(r));
  return r.repo;
}

async function statusOf(svc: GitService, repo: Repo) {
  const st = await svc.status(repo);
  assert.ok(st.ok, JSON.stringify(st));
  return st;
}

// ---------- parser ----------

test("parsePorcelainV2: branch, ahead/behind, alterado, renomeado, conflito, novo; nomes com espaço, emoji e quebra de linha", () => {
  const out = [
    "# branch.oid 0123456789abcdef0123456789abcdef01234567",
    "# branch.head feat/x",
    "# branch.upstream origin/feat/x",
    "# branch.ab +2 -1",
    `1 .M N... 100644 100644 100644 ${"a".repeat(40)} ${"b".repeat(40)} src/app.ts`,
    `1 A. N... 000000 100644 100644 ${"0".repeat(40)} ${"c".repeat(40)} nome com espaço 🎉.md`,
    `2 R. N... 100644 100644 100644 ${"d".repeat(40)} ${"e".repeat(40)} R100 novo nome.txt`,
    "velho nome.txt",
    "u UU N... 100644 100644 100644 100644 e1 e2 e3 conflito.ts",
    "? linha\nquebrada.txt",
    "! ignorado.log",
    "",
  ].join("\0");
  const { branch, entries } = parsePorcelainV2(out);
  assert.deepEqual(branch, { oid: "0123456789abcdef0123456789abcdef01234567", head: "feat/x", upstream: "origin/feat/x", ahead: 2, behind: 1 });
  assert.deepEqual(
    entries.map((e) => [e.kind, e.index, e.worktree, e.path, e.origPath ?? null]),
    [
      ["changed", ".", "M", "src/app.ts", null],
      ["changed", "A", ".", "nome com espaço 🎉.md", null],
      ["renamed", "R", ".", "novo nome.txt", "velho nome.txt"],
      ["unmerged", "U", "U", "conflito.ts", null],
      ["untracked", "?", "?", "linha\nquebrada.txt", null],
    ],
  );
  // Versão do conteúdo preparado: só de quem tem algo preparado.
  assert.deepEqual(entries.map((e) => e.indexOid ?? null), [null, "c".repeat(40), "e".repeat(40), null, null]);
});

test("parsePorcelainV2: repositório sem commits e HEAD destacado", () => {
  assert.deepEqual(parsePorcelainV2("# branch.oid (initial)\0# branch.head main\0").branch, {
    oid: null, head: "main", upstream: null, ahead: 0, behind: 0,
  });
  assert.equal(parsePorcelainV2("# branch.oid 0123456789abcdef0123456789abcdef01234567\0# branch.head (detached)\0").branch.head, null);
  assert.deepEqual(parsePorcelainV2("").entries, []);
});

test("unsafeRepoConfigKeys: só chaves que executam programa e só do repositório (local/worktree)", () => {
  const rec = (scope: string, kv: string) => `${scope}\0${kv}\0`;
  const out =
    rec("global", "filter.lfs.clean\ngit-lfs clean -- %f") +
    rec("global", "credential.helper\nosxkeychain") +
    rec("local", "core.bare\nfalse") +
    rec("local", "user.name\nX") +
    rec("local", "filter.evil.clean\n./roda.sh") +
    rec("local", "Core.SSHCommand\nssh -o ProxyCommand=x") +
    rec("worktree", "diff.img.textconv\nexiftool") +
    rec("local", "hook.lint.command\n./x.sh") +
    rec("local", "credential.https://x.example.helper\n!cat") +
    rec("command", "core.fsmonitor\nfalse");
  assert.deepEqual(unsafeRepoConfigKeys(out), [
    "core.sshcommand",
    "credential.https://x.example.helper",
    "diff.img.textconv",
    "filter.evil.clean",
    "hook.lint.command",
  ]);
  assert.deepEqual(unsafeRepoConfigKeys(""), []);
});

test("hideCredentials e cleanOutput: nunca mostram usuário/token de URL nem caracteres de controle", () => {
  assert.equal(hideCredentials("https://user:tok3n@github.com/a/b.git"), "https://github.com/a/b.git");
  assert.equal(hideCredentials("git@github.com:a/b.git"), "git@github.com:a/b.git");
  assert.equal(hideCredentials("/caminho/local.git"), "/caminho/local.git");
  const c = cleanOutput("\x1b[31merro\x1b[0m em https://x:segredo@host/r.git\x07\n");
  assert.equal(c, "erro em https://host/r.git");
  assert.ok(cleanOutput("a".repeat(10_000)).length <= 4001);
});

// ---------- regras de checagem ----------

test("findSecret / isConflictMarker / isProtectedFile", () => {
  assert.equal(findSecret(`const k = "${AWS_KEY}";`), "chave da AWS");
  assert.equal(findSecret(`token: ${GH_TOKEN}`), "token do GitHub");
  assert.equal(findSecret(["-----BEGIN OPENSSH ", "PRIVATE KEY-----"].join("")), "chave privada");
  assert.equal(findSecret(["sk-ant-", "api03-", "x".repeat(30)].join("")), "chave da Anthropic");
  for (const ok of ["const TOKEN = 'files-token-seguro-1234567890';", "AKIA curto", "skip-ant-x", "-----BEGIN PUBLIC KEY-----", ""]) {
    assert.equal(findSecret(ok), null, ok);
  }
  assert.ok(isConflictMarker("<<<<<<< HEAD"));
  assert.ok(isConflictMarker(">>>>>>> feat/x"));
  assert.ok(isConflictMarker("<<<<<<<"));
  assert.ok(!isConflictMarker("======="), "linha de ===== aparece em Markdown");
  assert.ok(!isConflictMarker(" <<<<<<< recuado"));
  assert.ok(!isConflictMarker("<<<<<<<<< mais longo"));
  for (const p of [".env", "app/.env.local", ".ssh/config", "keys/id_ed25519", "id_rsa", ".npmrc"]) assert.ok(isProtectedFile(p), p);
  for (const p of ["env.ts", "id_rsa.pub", "src/.envrc-exemplo.md", "README.md"]) assert.ok(!isProtectedFile(p), p);
});

test("checkDiffText: só linhas adicionadas, com o número da linha nova; nunca guarda o segredo", () => {
  const diff = [
    "diff --git a/c.js b/c.js",
    "--- a/c.js",
    "+++ b/c.js",
    "@@ -1,0 +10,3 @@",
    `+const a = "${AWS_KEY}";`,
    "+ok",
    "+<<<<<<< HEAD",
    "@@ -20 +23 @@",
    `-velho ${GH_TOKEN}`,
    "+novo",
  ].join("\n");
  const problems = checkDiffText("c.js", diff);
  assert.deepEqual(problems.map((p) => [p.rule, p.line]), [["segredo", 10], ["conflito", 12]]);
  const text = formatProblems(problems);
  assert.match(text, /c\.js:10/);
  assert.ok(!text.includes(AWS_KEY), "o segredo nunca aparece na mensagem");
  assert.equal(formatProblems([]), "TermPad: checagens do commit OK.");
});

test("checkMessage: vazia, só comentário e curta demais barram; normal passa", () => {
  assert.equal(checkMessage("")[0]?.detail, "mensagem vazia");
  assert.equal(checkMessage("# só comentário\n\n")[0]?.detail, "mensagem vazia");
  assert.match(checkMessage("ab c")[0]?.detail ?? "", /curta demais/);
  assert.deepEqual(checkMessage("corrige o login"), []);
  assert.deepEqual(checkMessage("🎉🎉🎉🎉"), []);
});

test("hooks do TermPad: existem, são executáveis e chamam o git-check", () => {
  for (const name of ["pre-commit", "commit-msg"]) {
    const p = join(TERMPAD_HOOKS_DIR, name);
    assert.ok(statSync(p).mode & 0o111, `${name} executável`);
    assert.match(readFileSync(p, "utf8"), /git-check\.ts/);
  }
  const tracked = execFileSync("git", ["ls-files", "-s", "src/git-hooks"], { cwd: join(TERMPAD_HOOKS_DIR, "..", ".."), encoding: "utf8" });
  if (tracked.trim()) for (const line of tracked.trim().split("\n")) assert.match(line, /^100755 /, `modo no git: ${line}`);
});

// ---------- repositório ----------

test("findRepo: acha o topo a partir de subpasta; fora da raiz, sem repositório e topo fora da raiz são recusados", async () => {
  const { root, top, svc } = makeRepo();
  mkdirSync(join(top, "src", "lib"), { recursive: true });
  const repo = await repoOf(svc, "~/proj/src/lib");
  assert.equal(repo.rel, "proj");
  assert.equal((await repoOf(svc, "lib", join(top, "src"))).rel, "proj", "relativo à pasta da aba");
  assert.equal((await repoOf(svc, "~/proj/README.md")).rel, "proj", "arquivo vale como a pasta dele");

  mkdirSync(join(root, "solto"));
  const none = await svc.findRepo("~/solto");
  assert.ok(!none.ok && none.error === "not_a_repo");
  const outside = await svc.findRepo("/etc");
  assert.ok(!outside.ok && outside.status === 403);
  const dots = await svc.findRepo("~/../");
  assert.ok(!dots.ok && dots.status === 403);

  // Raiz permitida dentro do repositório: o topo fica fora dela.
  const inner = new GitService(join(top, "src"));
  const r = await inner.findRepo("~/lib");
  assert.ok(!r.ok && r.error === "repo_outside_root", JSON.stringify(r));
});

test("configuração local que executa programa (filtro, include, hook por config, sshCommand) recusa o repositório (422)", async () => {
  for (const [key, value] of [
    ["filter.x.clean", "touch /tmp/nunca"],
    ["core.sshCommand", "ssh -o ProxyCommand=evil"],
    ["hook.lint.command", "touch /tmp/nunca"],
    ["credential.helper", "!cat"],
  ] as const) {
    const { top, svc } = makeRepo();
    git(top, "config", key, value);
    const r = await svc.findRepo("~/proj");
    assert.ok(!r.ok && r.status === 422 && r.error === "unsafe_repo_config", key);
    assert.deepEqual(r.keys, [key.toLowerCase()]);
  }
  // Chave perigosa escondida num arquivo incluído pela configuração local também conta.
  const { top, svc } = makeRepo();
  writeFileSync(join(top, "extra.cfg"), "[filter \"y\"]\n\tsmudge = evil\n");
  git(top, "config", "include.path", join(top, "extra.cfg"));
  const r = await svc.findRepo("~/proj");
  assert.ok(!r.ok && r.error === "unsafe_repo_config", JSON.stringify(r));
});

test("fsmonitor e pager do repositório nunca rodam no status/diff", async () => {
  const { top, svc } = makeRepo();
  const marker = join(base, `fsmonitor-${counter}`);
  const evil = join(base, `evil-${counter}.sh`);
  writeFileSync(evil, `#!/bin/sh\ntouch "${marker}"\n`);
  chmodSync(evil, 0o755);
  git(top, "config", "core.fsmonitor", evil);
  git(top, "config", "core.pager", evil);
  git(top, "config", "pager.diff", evil);
  writeFileSync(join(top, "README.md"), "mudou\n");
  const repo = await repoOf(svc, "~/proj");
  await statusOf(svc, repo);
  const d = await svc.diff(repo, "README.md", false);
  assert.ok(d.ok);
  assert.ok(!existsSync(marker), "o script do repositório não pode ter rodado");
});

test("status: alterado, preparado, novo, apagado, renomeado; .env aparece marcado e o diff dele é recusado", async () => {
  const { top, svc } = makeRepo();
  writeFileSync(join(top, "velho.txt"), "conteúdo para renomear\n".repeat(5));
  writeFileSync(join(top, "apagar.txt"), "x\n");
  git(top, "add", ".");
  git(top, "commit", "-q", "-m", "base");
  writeFileSync(join(top, "README.md"), "linha 1\nlinha 2 mudou\n");
  git(top, "mv", "velho.txt", "novo nome.txt");
  rmSync(join(top, "apagar.txt"));
  writeFileSync(join(top, "nova 🎉.md"), "oi\n");
  writeFileSync(join(top, ".env"), "SENHA=1\n");
  const repo = await repoOf(svc, "~/proj");
  const st = await statusOf(svc, repo);
  assert.equal(st.branch.head, "main");
  assert.match(st.branch.oid ?? "", /^[0-9a-f]{40}$/);
  const by = new Map(st.entries.map((e) => [e.path, e]));
  assert.equal(by.get("README.md")?.worktree, "M");
  assert.equal(by.get("apagar.txt")?.worktree, "D");
  assert.equal(by.get("novo nome.txt")?.kind, "renamed");
  assert.equal(by.get("novo nome.txt")?.origPath, "velho.txt");
  assert.equal(by.get("nova 🎉.md")?.kind, "untracked");
  assert.equal(by.get(".env")?.protected, true);
  assert.equal(by.get("README.md")?.protected, false);
  assert.equal(by.get("README.md")?.indexOid, undefined, "nada preparado nele");
  assert.equal(by.get("novo nome.txt")?.indexOid, git(top, "rev-parse", ":novo nome.txt").trim(), "versão do conteúdo preparado");
  const env = await svc.diff(repo, ".env", false);
  assert.ok(!env.ok && env.status === 403);
  assert.match(st.stagedPrint, /^[0-9a-f]{32}$/);
  assert.equal(st.remote, null);
});

test("diff: não preparado, preparado, arquivo novo, binário, caminho fora do status e diff grande cortado", async () => {
  const { top, svc } = makeRepo();
  const repo = await repoOf(svc, "~/proj");
  writeFileSync(join(top, "README.md"), "linha 1\nlinha 2\nlinha 3\n");
  let d = await svc.diff(repo, "README.md", false);
  assert.ok(d.ok && /^\+linha 3$/m.test(d.diff) && !d.truncated && !d.binary);
  d = await svc.diff(repo, "README.md", true);
  assert.ok(d.ok && d.diff === "", "nada preparado ainda");
  git(top, "add", "README.md");
  d = await svc.diff(repo, "README.md", true);
  assert.ok(d.ok && /^\+linha 3$/m.test(d.diff));

  writeFileSync(join(top, "novo.txt"), "a\nb\n");
  d = await svc.diff(repo, "novo.txt", false);
  assert.ok(d.ok && /^\+a$/m.test(d.diff) && /^\+b$/m.test(d.diff), JSON.stringify(d));
  const st = await svc.diff(repo, "novo.txt", true);
  assert.ok(!st.ok && st.error === "not_staged");

  writeFileSync(join(top, "img.bin"), Buffer.from([0, 1, 2, 0, 255]));
  d = await svc.diff(repo, "img.bin", false);
  assert.ok(d.ok && d.binary);

  for (const bad of ["nao-existe.txt", "../fora", "--output=/tmp/x", ""]) {
    const r = await svc.diff(repo, bad, false);
    assert.ok(!r.ok && (r.error === "not_in_status" || r.error === "invalid_path"), bad);
  }

  writeFileSync(join(top, "grande.txt"), "x".repeat(100) + "\n".repeat(1) + "linha de texto comprida\n".repeat(60_000));
  d = await svc.diff(repo, "grande.txt", false);
  assert.ok(d.ok && d.truncated && Buffer.byteLength(d.diff) <= 1024 * 1024);
});

test("preparar e tirar da preparação: por arquivo, literal (sem curinga nem opção), arquivo na pasta não muda", async () => {
  const { top, svc } = makeRepo();
  const repo = await repoOf(svc, "~/proj");
  writeFileSync(join(top, "a.txt"), "a\n");
  writeFileSync(join(top, "b.txt"), "b\n");
  writeFileSync(join(top, "*.txt"), "estrela\n");
  writeFileSync(join(top, "README.md"), "mudou\n");

  assert.deepEqual(await svc.stage(repo, ["*.txt"]), { ok: true });
  let st = await statusOf(svc, repo);
  const idx = (p: string) => st.entries.find((e) => e.path === p);
  assert.equal(idx("*.txt")?.index, "A", "o arquivo chamado *.txt");
  assert.equal(idx("a.txt")?.kind, "untracked", "curinga não pegou a.txt");

  for (const bad of [["--all"], ["-A"], ["nao-existe"], [], "a.txt", [1], ["a.txt\0b"]]) {
    const r = await svc.stage(repo, bad);
    assert.ok(!r.ok, JSON.stringify(bad));
  }
  st = await statusOf(svc, repo);
  assert.equal(idx("README.md")?.index, ".", "nada além do pedido foi preparado");

  assert.deepEqual(await svc.stage(repo, ["README.md", "a.txt"]), { ok: true });
  assert.deepEqual(await svc.unstage(repo, ["README.md"]), { ok: true });
  st = await statusOf(svc, repo);
  assert.equal(idx("README.md")?.index, ".");
  assert.equal(idx("README.md")?.worktree, "M");
  assert.equal(readFileSync(join(top, "README.md"), "utf8"), "mudou\n", "tirar da preparação não mexe no arquivo");
  const again = await svc.unstage(repo, ["README.md"]);
  assert.ok(!again.ok && again.error === "nothing_to_do");

  writeFileSync(join(top, ".env"), "X=1\n");
  const env = await svc.stage(repo, [".env"]);
  assert.ok(!env.ok && env.status === 403);
});

test("tirar da preparação num repositório sem nenhum commit; renomeado volta ao nome antigo", async () => {
  const fresh = makeRepo({ commit: false });
  writeFileSync(join(fresh.top, "x.txt"), "x\n");
  const repo = await repoOf(fresh.svc, "~/proj");
  assert.deepEqual(await fresh.svc.stage(repo, ["x.txt"]), { ok: true });
  assert.deepEqual(await fresh.svc.unstage(repo, ["x.txt"]), { ok: true });
  const st = await statusOf(fresh.svc, repo);
  assert.equal(st.entries.find((e) => e.path === "x.txt")?.kind, "untracked");
  assert.equal(st.branch.oid, null);

  const { top, svc } = makeRepo();
  git(top, "mv", "README.md", "LEIA.md");
  const r2 = await repoOf(svc, "~/proj");
  assert.deepEqual(await svc.unstage(r2, ["LEIA.md"]), { ok: true });
  const st2 = await statusOf(svc, r2);
  assert.equal(st2.entries.find((e) => e.path === "README.md")?.worktree, "D");
  assert.equal(st2.entries.find((e) => e.path === "LEIA.md")?.kind, "untracked");
});

test("commit: só o que foi revisado (impressão), mensagem limpa, nada preparado e repositório sem commits", async () => {
  const { top, svc } = makeRepo();
  const repo = await repoOf(svc, "~/proj");
  writeFileSync(join(top, "README.md"), "linha 1\nnova\n");
  await svc.stage(repo, ["README.md"]);
  const st = await statusOf(svc, repo);

  // O agente prepara outra coisa depois da revisão: o commit não sai.
  writeFileSync(join(top, "escondido.txt"), "x\n");
  git(top, "add", "escondido.txt");
  const stale = await svc.commit(repo, "atualiza o readme", st.stagedPrint);
  assert.ok(!stale.ok && stale.status === 409 && stale.error === "staged_changed");
  git(top, "rm", "-q", "--cached", "escondido.txt");

  const st2 = await statusOf(svc, repo);
  assert.equal(st2.stagedPrint, st.stagedPrint, "mesma coisa preparada = mesma impressão");
  const ok = await svc.commit(repo, "atualiza o readme\n\n# comentário some\n", st2.stagedPrint);
  assert.ok(ok.ok, JSON.stringify(ok));
  assert.equal(ok.summary, "atualiza o readme");
  assert.equal(git(top, "log", "-1", "--format=%B").trim(), "atualiza o readme");
  assert.equal(git(top, "rev-parse", "HEAD").trim(), ok.oid);

  const st3 = await statusOf(svc, repo);
  const none = await svc.commit(repo, "nada aqui", st3.stagedPrint);
  assert.ok(!none.ok && none.error === "nothing_staged");
  for (const bad of [[123, st3.stagedPrint], ["msg", ""], ["msg", 5], ["a\0b", st3.stagedPrint]] as const) {
    const r = await svc.commit(repo, bad[0], bad[1]);
    assert.ok(!r.ok && r.status === 400, JSON.stringify(bad));
  }
  const long = await svc.commit(repo, "x".repeat(10_001), st3.stagedPrint);
  assert.ok(!long.ok && long.status === 413);

  const fresh = makeRepo({ commit: false });
  writeFileSync(join(fresh.top, "x.txt"), "x\n");
  const fr = await repoOf(fresh.svc, "~/proj");
  await fresh.svc.stage(fr, ["x.txt"]);
  const fst = await statusOf(fresh.svc, fr);
  const first = await fresh.svc.commit(fr, "primeiro commit", fst.stagedPrint);
  assert.ok(first.ok, JSON.stringify(first));
});

test("commit: hooks do TermPad barram segredo, conflito, arquivo protegido, arquivo grande e mensagem curta (sem mostrar o segredo)", async () => {
  const cases: Array<{ name: string; prepare: (top: string) => void; msg?: string; expect: RegExp }> = [
    { name: "segredo", prepare: (t) => writeFileSync(join(t, "c.js"), `ok\nconst k = "${AWS_KEY}";\n`), expect: /\[segredo\] c\.js:2: chave da AWS/ },
    { name: "conflito", prepare: (t) => writeFileSync(join(t, "m.ts"), "a\n<<<<<<< HEAD\nb\n"), expect: /\[conflito\] m\.ts:2/ },
    { name: "protegido", prepare: (t) => writeFileSync(join(t, ".env"), "X=1\n"), expect: /\[arquivo-protegido\] \.env/ },
    { name: "grande", prepare: (t) => writeFileSync(join(t, "big.bin"), Buffer.alloc(5 * 1024 * 1024 + 1, 7)), expect: /\[arquivo-grande\] big\.bin/ },
    { name: "mensagem", prepare: (t) => writeFileSync(join(t, "ok.txt"), "ok\n"), msg: "wip", expect: /\[mensagem\] mensagem curta demais/ },
  ];
  for (const c of cases) {
    const { top, svc } = makeRepo();
    c.prepare(top);
    git(top, "add", "-A"); // o agente preparou pelo terminal (o painel recusaria o .env)
    const repo = await repoOf(svc, "~/proj");
    const st = await statusOf(svc, repo);
    const r = await svc.commit(repo, c.msg ?? "mensagem boa", st.stagedPrint);
    assert.ok(!r.ok && r.error === "commit_blocked", `${c.name}: ${JSON.stringify(r)}`);
    assert.match(r.detail ?? "", c.expect, c.name);
    assert.ok(!(r.detail ?? "").includes(AWS_KEY), "o segredo não aparece");
    assert.equal(git(top, "log", "--format=%s").trim(), "primeiro", `${c.name}: nenhum commit criado`);
  }
});

test("commit: hooks do repositório (.git/hooks e core.hooksPath local) nunca rodam; só os do TermPad", async () => {
  const { top, svc } = makeRepo();
  const marker = join(base, `hook-ran-${counter}`);
  const hook = `#!/bin/sh\ntouch "${marker}"\nexit 0\n`;
  writeFileSync(join(top, ".git", "hooks", "pre-commit"), hook);
  writeFileSync(join(top, ".git", "hooks", "post-commit"), hook);
  chmodSync(join(top, ".git", "hooks", "pre-commit"), 0o755);
  chmodSync(join(top, ".git", "hooks", "post-commit"), 0o755);
  mkdirSync(join(top, "evil-hooks"));
  writeFileSync(join(top, "evil-hooks", "pre-commit"), hook);
  chmodSync(join(top, "evil-hooks", "pre-commit"), 0o755);
  git(top, "config", "core.hooksPath", "evil-hooks");
  writeFileSync(join(top, "README.md"), "mudou\n");
  const repo = await repoOf(svc, "~/proj");
  await svc.stage(repo, ["README.md"]);
  const st = await statusOf(svc, repo);
  const r = await svc.commit(repo, "commit seguro", st.stagedPrint);
  assert.ok(r.ok, JSON.stringify(r));
  assert.ok(!existsSync(marker), "hook do repositório não rodou");
});

test("push: só com branch e commit que estavam na tela, sem --force, primeiro envio passa a acompanhar o remoto", async () => {
  const { top, svc } = makeRepo();
  const remoteDir = join(base, `remoto${counter}.git`);
  execFileSync("git", ["init", "-q", "--bare", remoteDir], { env: safeGitEnv() });
  git(top, "remote", "add", "origin", remoteDir);
  const repo = await repoOf(svc, "~/proj");
  let st = await statusOf(svc, repo);
  assert.deepEqual(st.remote, { name: "origin", url: remoteDir });
  const oid = st.branch.oid ?? "";

  for (const [b, o, err] of [["outro", oid, "head_changed"], ["main", "f".repeat(40), "head_changed"], ["main", "naohex", "invalid_request"], [1, oid, "invalid_request"]] as const) {
    const r = await svc.push(repo, b, o);
    assert.ok(!r.ok && r.error === err, JSON.stringify([b, o, r]));
  }
  const ok = await svc.push(repo, "main", oid);
  assert.ok(ok.ok, JSON.stringify(ok));
  assert.equal(execFileSync("git", ["--git-dir", remoteDir, "rev-parse", "main"], { encoding: "utf8", env: safeGitEnv() }).trim(), oid);
  st = await statusOf(svc, repo);
  assert.equal(st.branch.upstream, "origin/main", "passou a acompanhar o remoto");

  // Remoto andou (outro clone enviou): o push é recusado, nunca forçado.
  const other = join(base, `clone${counter}`);
  execFileSync("git", ["clone", "-q", remoteDir, other], { env: safeGitEnv() });
  writeFileSync(join(other, "x.txt"), "x\n");
  git(other, "add", "x.txt");
  git(other, "commit", "-q", "-m", "do outro lado");
  git(other, "push", "-q", "origin", "main");
  writeFileSync(join(top, "README.md"), "local\n");
  git(top, "commit", "-qam", "local");
  st = await statusOf(svc, repo);
  const rejected = await svc.push(repo, "main", st.branch.oid);
  assert.ok(!rejected.ok && rejected.error === "push_rejected", JSON.stringify(rejected));
  assert.notEqual(execFileSync("git", ["--git-dir", remoteDir, "rev-parse", "main"], { encoding: "utf8", env: safeGitEnv() }).trim(), st.branch.oid);
});

test("push: sem remoto = no_remote; URL com credencial aparece sem ela; HEAD destacado = recusa", async () => {
  const { top, svc } = makeRepo();
  const repo = await repoOf(svc, "~/proj");
  let st = await statusOf(svc, repo);
  const none = await svc.push(repo, "main", st.branch.oid);
  assert.ok(!none.ok && none.error === "no_remote");
  git(top, "remote", "add", "origin", "https://usuario:tok3n@example.invalid/r.git");
  st = await statusOf(svc, repo);
  assert.equal(st.remote?.url, "https://example.invalid/r.git");
  git(top, "checkout", "-q", "--detach");
  st = await statusOf(svc, repo);
  assert.equal(st.branch.head, null);
  assert.equal(st.remote, null);
  const det = await svc.push(repo, "main", st.branch.oid);
  assert.ok(!det.ok && det.error === "detached_head");
});

test("git-check pela linha de comando (o que o agente roda): barra com código 1 e diz onde; passa com 0", () => {
  const { top } = makeRepo();
  const script = join(TERMPAD_HOOKS_DIR, "..", "git-check.ts");
  writeFileSync(join(top, "c.js"), `const k = "${GH_TOKEN}";\n`);
  git(top, "add", "c.js");
  let r = spawnSync(process.execPath, [script], { env: { ...process.env, INIT_CWD: top }, encoding: "utf8" });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /\[segredo\] c\.js:1: token do GitHub/);
  assert.ok(!r.stderr.includes(GH_TOKEN));
  git(top, "rm", "-q", "--cached", "c.js");
  r = spawnSync(process.execPath, [script], { env: { ...process.env, INIT_CWD: top }, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /checagens do commit OK/);

  const msg = join(base, `msg-${counter}`);
  writeFileSync(msg, "# só comentário\n");
  r = spawnSync(process.execPath, [script, "commit-msg", msg], { encoding: "utf8" });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /mensagem vazia/);
  r = spawnSync(process.execPath, [script, "outra-coisa"], { encoding: "utf8" });
  assert.equal(r.status, 2);
  r = spawnSync(process.execPath, [script], { env: { ...process.env, INIT_CWD: base }, encoding: "utf8" });
  assert.equal(r.status, 1, "fora de repositório: falha fechada");
});

test("cleanCommitMessage: igual ao --cleanup=strip do git", () => {
  assert.equal(cleanCommitMessage("título  \n\n\n\ncorpo\t\n# comentário\n\n"), "título\n\ncorpo\n");
  assert.equal(cleanCommitMessage("\n\n  linha\r\noutra\r\n"), "  linha\noutra\n");
  assert.equal(cleanCommitMessage("# só comentário\n"), "");
  assert.equal(cleanCommitMessage(""), "");
});

/** Serviço cujo runner deixa "o agente" agir logo antes de um comando escolhido do commit. */
function racingService(root: string, before: string[], act: () => void): GitService {
  const real = createGitRunner();
  let done = false;
  return new GitService(root, {
    run: (cwd, args, opts) => {
      if (!done && before.includes(args[0] ?? "")) {
        done = true;
        act();
      }
      return real(cwd, args, opts);
    },
  });
}

test("corrida 1: agente prepara outro arquivo no meio do commit → o commit sai só com o revisado; o resto continua preparado", async () => {
  const { root, top, svc } = makeRepo();
  writeFileSync(join(top, "README.md"), "revisado\n");
  writeFileSync(join(top, "escondido.txt"), "o agente colocou isto\n");
  const repo = await repoOf(svc, "~/proj");
  await svc.stage(repo, ["README.md"]);
  const st = await statusOf(svc, repo);

  // O agente roda `git add` exatamente entre a cópia do índice e a criação da árvore.
  const racing = racingService(root, ["write-tree", "commit"], () => git(top, "add", "escondido.txt"));
  const r = await racing.commit(repo, "commit revisado", st.stagedPrint);
  assert.ok(r.ok, JSON.stringify(r));
  const files = git(top, "show", "--name-only", "--format=", "HEAD").trim().split("\n");
  assert.deepEqual(files, ["README.md"], "só o que foi revisado entrou");
  assert.equal(git(top, "diff", "--cached", "--name-only").trim(), "escondido.txt", "o do agente continua preparado, fora do commit");
  assert.equal(git(top, "show", "HEAD:README.md"), "revisado\n");
});

test("corrida 2: agente faz commit no meio do commit do iPad → o iPad recusa (409) e o commit do agente fica intacto", async () => {
  const { root, top, svc } = makeRepo();
  writeFileSync(join(top, "README.md"), "do ipad\n");
  const repo = await repoOf(svc, "~/proj");
  await svc.stage(repo, ["README.md"]);

  writeFileSync(join(top, "agente.txt"), "trabalho do agente\n");
  const racing = racingService(root, ["update-ref", "commit"], () => {
    execFileSync("git", ["commit", "-q", "-m", "commit do agente", "--", "agente.txt"], { cwd: top, env: safeGitEnv() });
  });
  // agente.txt precisa estar no índice para o `commit -- agente.txt` funcionar
  git(top, "add", "-N", "agente.txt");
  const st2 = await statusOf(svc, repo);
  const r = await racing.commit(repo, "commit do ipad", st2.stagedPrint);
  assert.ok(!r.ok && r.status === 409 && r.error === "head_changed", JSON.stringify(r));
  assert.equal(git(top, "log", "-1", "--format=%s").trim(), "commit do agente", "o commit do agente não foi desfeito");
  assert.equal(git(top, "show", "HEAD:agente.txt"), "trabalho do agente\n");
});

test("push: trava no destino que estava na tela — remoto trocado depois é recusado (achado 31/12/2026)", async () => {
  const { top, svc } = makeRepo();
  const remoteDir = join(base, `remoto-bom${counter}.git`);
  const evilDir = join(base, `remoto-mau${counter}.git`);
  execFileSync("git", ["init", "-q", "--bare", remoteDir], { env: safeGitEnv() });
  execFileSync("git", ["init", "-q", "--bare", evilDir], { env: safeGitEnv() });
  git(top, "remote", "add", "origin", remoteDir);
  const repo = await repoOf(svc, "~/proj");
  const st = await statusOf(svc, repo);
  const oid = st.branch.oid ?? "";
  const shown = st.remote?.url ?? "";
  assert.equal(shown, remoteDir);

  // Um processo troca o remoto depois da revisão, sem o usuário saber.
  git(top, "remote", "set-url", "origin", evilDir);

  // O app devolve a URL que a tela mostrou (o remoto bom): o envio é recusado, nada sai para o mau.
  const blocked = await svc.push(repo, "main", oid, shown);
  assert.ok(!blocked.ok && blocked.error === "remote_changed", JSON.stringify(blocked));
  assert.throws(() => execFileSync("git", ["--git-dir", evilDir, "rev-parse", "main"], { stdio: "ignore", env: safeGitEnv() }), "nada foi para o remoto trocado");

  // Com a URL batendo (nada foi trocado), o envio passa normalmente.
  git(top, "remote", "set-url", "origin", remoteDir);
  const ok = await svc.push(repo, "main", oid, shown);
  assert.ok(ok.ok, JSON.stringify(ok));
  assert.equal(execFileSync("git", ["--git-dir", remoteDir, "rev-parse", "main"], { encoding: "utf8", env: safeGitEnv() }).trim(), oid);
});
