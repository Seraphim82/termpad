/** Falhas achadas na revisão do "Atualizar tudo" (roteiro 2.6, item 7). */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { applyGitUpdate } from "../src/git-update.ts";
import { Maintenance } from "../src/maintenance.ts";
import { createUpdateAllRunner, npmEnv, performUpdateAll } from "../src/update-all.ts";

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const read = (rel: string) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");

/** Cópia em uso + candidata uma versão à frente, as duas com dependências. */
function scene() {
  const root = mkdtempSync(join(tmpdir(), "termpad-troca-"));
  const local = join(root, "local"), work = join(root, "work"), next = join(work, "termpad");
  mkdirSync(local);
  mkdirSync(work);
  git(local, "init", "-b", "main");
  for (const [k, v] of [["user.name", "Teste"], ["user.email", "teste@example.invalid"]]) git(local, "config", k!, v!);
  writeFileSync(join(local, ".gitignore"), "node_modules\n");
  writeFileSync(join(local, "versao"), "antiga");
  git(local, "add", ".");
  git(local, "commit", "-m", "base");
  const before = git(local, "rev-parse", "HEAD");
  git(root, "clone", local, next);
  for (const [k, v] of [["user.name", "Teste"], ["user.email", "teste@example.invalid"]]) git(next, "config", k!, v!);
  writeFileSync(join(next, "versao"), "nova");
  git(next, "commit", "-am", "nova");
  writeFileSync(join(work, "before"), before);
  for (const [dir, v] of [[local, "antigas"], [next, "novas"]]) { mkdirSync(join(dir!, "node_modules")); writeFileSync(join(dir!, "node_modules", "v"), v!); }
  const state = () => [readFileSync(join(local, "versao"), "utf8"), readFileSync(join(local, "node_modules", "v"), "utf8")];
  return { root, local, work, state, journal: join(local, ".git", "termpad-update.json") };
}

test("versão nova já respondeu: falha na limpeza não a desfaz, e a sobra não trava a próxima", async () => {
  const s = scene();
  try {
    let restarts = 0;
    assert.equal(await applyGitUpdate(s.local, s.work, async () => { restarts++; return true; }, (p) => { if (p === "cleanup") throw new Error("disco"); }), true);
    assert.deepEqual([restarts, ...s.state(), existsSync(s.journal)], [1, "nova", "novas", false]);
    assert.ok(readdirSync(join(s.local, ".git")).includes("termpad-node-modules"));

    // Próxima atualização, com a sobra ainda lá.
    const next = join(s.work, "termpad");
    mkdirSync(s.work);
    git(s.root, "clone", s.local, next);
    for (const [k, v] of [["user.name", "Teste"], ["user.email", "teste@example.invalid"]]) git(next, "config", k!, v!);
    writeFileSync(join(next, "versao"), "terceira");
    git(next, "commit", "-am", "terceira");
    mkdirSync(join(next, "node_modules"));
    writeFileSync(join(next, "node_modules", "v"), "terceiras");
    writeFileSync(join(s.work, "before"), git(s.local, "rev-parse", "HEAD"));
    assert.equal(await applyGitUpdate(s.local, s.work, async () => true), true);
    assert.deepEqual(s.state(), ["terceira", "terceiras"]);
    assert.equal(existsSync(join(s.local, ".git", "termpad-node-modules")), false);
  } finally { rmSync(s.root, { recursive: true, force: true }); }
});

test("reinício que dá exceção também na volta: arquivos restaurados e nada fica travado", async () => {
  const s = scene();
  try {
    assert.equal(await applyGitUpdate(s.local, s.work, async () => { throw new Error("launchctl"); }), false);
    assert.deepEqual([...s.state(), existsSync(s.journal), existsSync(s.work)], ["antiga", "antigas", false, false]);
  } finally { rmSync(s.root, { recursive: true, force: true }); }
});

test("servidor aberto à mão: não troca nada nem instala serviço", async () => {
  const s = scene();
  try {
    await assert.rejects(performUpdateAll(s.local, { platform: "darwin", prepare: async () => s.work, deploy: () => assert.fail("não reinstalar") }), /aberto à mão.*Nada foi alterado/);
    assert.deepEqual([...s.state(), existsSync(s.work)], ["antiga", "antigas", false]);
  } finally { rmSync(s.root, { recursive: true, force: true }); }
});

test("falhou: tentar de novo espera 10 s; deu certo: 60 s", () => {
  const dir = mkdtempSync(join(tmpdir(), "termpad-espera-"));
  try {
    let now = 1_000_000;
    const m = new Maintenance(dir, () => now);
    assert.equal(m.acquire().started, true);
    m.finish(undefined, true);
    now += 9_000;
    assert.deepEqual(m.acquire(), { started: false, reason: "cooldown", retryAfterSec: 1 });
    now += 1_001;
    assert.equal(m.acquire().started, true);
    m.finish();
    now += 10_001;
    assert.equal(m.acquire().started, false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("o npm do PATH vale primeiro; a pasta do Node em uso é a reserva", () => {
  assert.equal(npmEnv({ PATH: "/usr/bin" }).PATH, `/usr/bin:${dirname(process.execPath)}`);
  assert.equal(npmEnv({}).PATH, dirname(process.execPath));
});

test("menu Ajuda do app chama a mesma pergunta da página", () => {
  const app = read("ios/Termpad/TermpadApp.swift");
  assert.match(app.slice(app.indexOf("CommandGroup(after: .help)")), /Button\("Atualizar tudo…"\) \{ bridge\.updateAll\(\) \}/);
  assert.match(read("ios/Termpad/TerminalWebView.swift"), /func updateAll\(\) \{ eval\("window\.termpadBridge\?\.updateAll\?\.\(\)"\) \}/);
  assert.match(read("public/app.js"), /updateAll: \(\) => \{ if \(token && loginForm\.hidden\) void updateAllUI\.request\(\); \}/);
});

test("arquivo pessoal ignorado pelo Git, que a versão nova passa a ter, não é apagado", async () => {
  const s = scene();
  try {
    const next = join(s.work, "termpad");
    writeFileSync(join(next, "novo.js"), "publicado");
    git(next, "add", ".");
    git(next, "commit", "-m", "novo.js");
    writeFileSync(join(s.local, ".git", "info", "exclude"), "novo.js\n");
    writeFileSync(join(s.local, "novo.js"), "meu");
    assert.equal(await applyGitUpdate(s.local, s.work, async () => assert.fail("não deve reiniciar")), false);
    assert.deepEqual([readFileSync(join(s.local, "novo.js"), "utf8"), ...s.state(), existsSync(s.journal)], ["meu", "antiga", "antigas", false]);
  } finally { rmSync(s.root, { recursive: true, force: true }); }
});

test("voltou atrás ou o app não foi reinstalado: conta como falha; tudo certo, não", async () => {
  for (const [ok, deployed, want] of [[false, true, 1], [true, false, 1], [true, true, 0]] as const) {
    let failed = 0;
    await performUpdateAll("/fake", { platform: "darwin", prepare: async () => "/work", apply: async () => ok, deploy: () => { if (!deployed) throw new Error("x"); }, onFailed: () => failed++ });
    assert.equal(failed, want);
  }
});

test("Linux sem versão nova: a próxima tentativa espera menos; com troca feita, espera o normal", async () => {
  for (const [work, expected] of [[null, true], ["/work", false]] as const) {
    let short = false;
    const message = await performUpdateAll("/fake", { platform: "linux", prepare: async () => work, apply: async () => true, onFailed: () => { short = true; } });
    assert.equal(short, expected);
    assert.match(message, work ? /Servidor atualizado/ : /já está na versão mais nova/);
  }
});

test("card de espera: 3 palavras por segundo, no mínimo 5 s", async () => {
  // @ts-expect-error módulo web sem tipos
  const { readMs, updateStartMessage } = await import("../public/update-all.js");
  assert.deepEqual([readMs("Atualizando"), readMs("uma duas três quatro cinco seis"), readMs("palavra ".repeat(18))], [5000, 5000, 6000]);
  assert.equal(readMs(updateStartMessage(202, null)), 5000);
});

test("resultado antigo que ninguém leu não responde a um pedido novo", async () => {
  const root = mkdtempSync(join(tmpdir(), "termpad-resultado-velho-"));
  try {
    const project = join(root, "projeto"), state = join(root, "estado");
    for (const d of [join(project, "src"), join(project, "node_modules"), state]) mkdirSync(d, { recursive: true });
    writeFileSync(join(project, "src", "update-all.ts"), "");
    writeFileSync(join(state, "update-all-result.json"), JSON.stringify({ message: "velho", finishedAt: 1 }));
    const runner = createUpdateAllRunner(project, state);
    await runner.start();
    assert.notEqual(runner.takeResult()?.message, "velho");
  } finally { rmSync(root, { recursive: true, force: true, maxRetries: 5 }); }
});
