/** Pack de instruções para os agentes (src/agents-setup.ts): sempre em pasta temporária, nunca no HOME real. */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  AGY_FRONTMATTER,
  BLOCK_END,
  BLOCK_START,
  checkCommand,
  dropBlock,
  instructionsBlock,
  packInstalled,
  putBlock,
  removeAgents,
  setupAgents,
} from "../src/agents-setup.ts";
import { buildUninstallPlan, STEP_TEXT } from "../src/uninstall.ts";

const projectDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const dirs: string[] = [];
after(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

function tempDir(): string {
  const d = mkdtempSync(join(realpathSync(tmpdir()), "termpad-agentes-"));
  dirs.push(d);
  return d;
}

/** HOME falso com as pastas dos três agentes. */
function fakeHome(folders = [".claude", ".codex", ".gemini/config"]): string {
  const home = tempDir();
  for (const f of folders) mkdirSync(join(home, f), { recursive: true });
  return home;
}

const claude = (h: string) => join(h, ".claude", "rules", "termpad.md");
const codex = (h: string) => join(h, ".codex", "AGENTS.md");
const codexOverride = (h: string) => join(h, ".codex", "AGENTS.override.md");
const agy = (h: string) => join(h, ".gemini", "config", "rules", "termpad.md");
const read = (f: string) => readFileSync(f, "utf8");
const backups = (f: string) => readdirSync(dirname(f)).filter((n) => n.includes(".termpad-backup-"));

async function run(kind: "setup" | "remove", home: string, over: { yes?: boolean; answer?: boolean; env?: Record<string, string>; projectDir?: string } = {}) {
  const lines: string[] = [];
  let asked = 0;
  const opts = {
    env: over.env ?? {},
    home,
    projectDir: over.projectDir ?? projectDir,
    yes: over.yes ?? true,
    confirm: async () => (asked++, over.answer ?? false),
    log: (l: string) => void lines.push(l),
  };
  const code = kind === "setup" ? await setupAgents(opts) : await removeAgents(opts);
  return { code, out: lines.join("\n"), asked };
}

const block = instructionsBlock("node /x/git-check.ts");

test("texto: explica as 5 regras da checagem, traz o comando e não autoriza commit nem push", () => {
  const source = read(join(projectDir, "src", "git-check.ts"));
  const rules = [...(/export type Rule = ([^;]+);/.exec(source)?.[1] ?? "").matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  assert.equal(rules.length, 5);
  for (const r of rules) assert.ok(block.includes(`- \`${r}\`:`), `regra sem explicação: ${r}`);
  assert.ok(block.includes("\nnode /x/git-check.ts\n"));
  assert.match(block, /não autorizam preparar arquivos, fazer commit nem push/);
  assert.match(block, /Não contorne a regra/);
  assert.match(block, /sem commits: `git rm --cached`/, "git restore --staged falha sem HEAD");
  assert.ok(block.startsWith(BLOCK_START) && block.endsWith(`${BLOCK_END}\n`));
  assert.ok(Buffer.byteLength(block) < 4096, "texto curto: entra em toda conversa");
});

test("comando: caminho real da instalação, com espaço e apóstrofo protegidos", () => {
  assert.equal(checkCommand("/opt/termpad", "/usr/bin/node"), "/usr/bin/node /opt/termpad/src/git-check.ts");
  assert.equal(checkCommand("/Users/a b/d'agua", "/usr/bin/node"), "/usr/bin/node '/Users/a b/d'\\''agua/src/git-check.ts'");
});

test("comando instalado funciona de verdade no shell: passa e barra", async () => {
  const copy = join(tempDir(), "minha instalação");
  mkdirSync(copy);
  cpSync(join(projectDir, "src"), join(copy, "src"), { recursive: true });
  cpSync(join(projectDir, "package.json"), join(copy, "package.json"));
  const home = fakeHome([".claude"]);
  await run("setup", home, { projectDir: copy });
  const command = /```sh\n([^\n]+)\n```/.exec(read(claude(home)))?.[1] ?? "";
  assert.ok(command.includes("minha instalação"), command);

  const repo = tempDir();
  const env = { ...process.env, INIT_CWD: repo };
  execFileSync("git", ["init", "-q", repo]);
  writeFileSync(join(repo, "a.txt"), "ok\n");
  execFileSync("git", ["-C", repo, "add", "a.txt"]);
  const ok = spawnSync("sh", ["-c", command], { cwd: repo, env, encoding: "utf8" });
  assert.equal(ok.status, 0, ok.stderr);
  writeFileSync(join(repo, ".env"), "X=1\n");
  execFileSync("git", ["-C", repo, "add", "-f", ".env"]);
  const bad = spawnSync("sh", ["-c", command], { cwd: repo, env, encoding: "utf8" });
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /\[arquivo-protegido\] \.env/);
});

test("bloco: pôr e tirar devolve o texto original; atualizar troca só o bloco", () => {
  for (const original of ["# Meu\n", "# Meu\n\n", "a\r\nb\r\n", "\n"]) {
    assert.equal(dropBlock(putBlock(original, block)), original, JSON.stringify(original));
  }
  assert.equal(dropBlock(putBlock("sem quebra", block)), "sem quebra\n");
  const old = `antes\n\n${instructionsBlock("node /velho.ts")}depois\n`;
  assert.equal(putBlock(old, block), `antes\n\n${block}depois\n`);
  assert.equal(putBlock(putBlock("x\n", block), block), putBlock("x\n", block));
});

test("instala nos três agentes; repetir não muda nada nem cria backup", async () => {
  const home = fakeHome();
  const r = await run("setup", home);
  assert.equal(r.code, 0);
  const expected = instructionsBlock(checkCommand(projectDir));
  assert.equal(read(claude(home)), expected);
  assert.equal(read(codex(home)), expected);
  assert.equal(read(agy(home)), AGY_FRONTMATTER + expected);
  assert.match(AGY_FRONTMATTER, /^---\ntrigger: always_on\n/, "sem isto o agy descarta o arquivo");
  assert.equal(packInstalled({}, home), true);

  const again = await run("setup", home, { yes: false });
  assert.equal(again.asked, 0);
  assert.match(again.out, /já estão em dia/);
  for (const f of [claude(home), codex(home), agy(home)]) assert.deepEqual(backups(f), []);
});

test("sem confirmação nada é gravado nem removido", async () => {
  const home = fakeHome();
  const r = await run("setup", home, { yes: false, answer: false });
  assert.equal(r.asked, 1);
  assert.match(r.out, /Nada foi alterado/);
  for (const f of [claude(home), codex(home), agy(home)]) assert.equal(existsSync(f), false);

  await run("setup", home);
  await run("remove", home, { yes: false, answer: false });
  for (const f of [claude(home), codex(home), agy(home)]) assert.equal(existsSync(f), true);
});

test("Codex: o texto do usuário fica intacto, com backup e mesma permissão; remover devolve o original", async () => {
  const home = fakeHome([".codex"]);
  const mine = "# Minhas regras\n\nFale português: ção, 🚀\n";
  writeFileSync(codex(home), mine);
  chmodSync(codex(home), 0o640);
  await run("setup", home);
  assert.ok(read(codex(home)).startsWith(mine));
  assert.equal(statSync(codex(home)).mode & 0o777, 0o640);
  const [b] = backups(codex(home));
  assert.ok(b && !b.endsWith(".md"), "backup não pode ser lido como regra");
  assert.equal(read(join(home, ".codex", b)), mine);

  assert.equal((await run("remove", home)).code, 0);
  assert.equal(read(codex(home)), mine);
  assert.equal(packInstalled({}, home), false);
});

test("Codex: AGENTS.override.md com conteúdo recebe o bloco; vazio não; remover limpa os dois", async () => {
  const home = fakeHome([".codex"]);
  writeFileSync(codexOverride(home), "  \n");
  await run("setup", home);
  assert.equal(existsSync(codex(home)), true);
  assert.equal(read(codexOverride(home)), "  \n");

  writeFileSync(codexOverride(home), "temporário\n");
  await run("setup", home);
  assert.ok(read(codexOverride(home)).includes(BLOCK_START));
  await run("remove", home);
  assert.equal(read(codexOverride(home)), "temporário\n");
  assert.equal(existsSync(codex(home)), false, "criado só pelo termpad: não sobra arquivo vazio");
});

test("marcador quebrado ou repetido: recusa aquele arquivo, mas instala nos outros", async () => {
  for (const broken of [`meu\n${BLOCK_START}\nsem fim\n`, `${BLOCK_END}\n${BLOCK_START}\n`, `${block}${block}`]) {
    const home = fakeHome();
    writeFileSync(codex(home), broken);
    const r = await run("setup", home);
    assert.equal(r.code, 1);
    assert.match(r.out, /Codex: .*marcadores/);
    assert.equal(read(codex(home)), broken);
    assert.equal(existsSync(claude(home)), true);
    assert.equal((await run("remove", home)).code, 1);
    assert.equal(read(codex(home)), broken);
    assert.equal(existsSync(claude(home)), false);
  }
});

test("termpad.md de outra origem não é sobrescrito nem removido", async () => {
  const home = fakeHome([".claude"]);
  mkdirSync(dirname(claude(home)));
  writeFileSync(claude(home), "minhas notas\n");
  const r = await run("setup", home);
  assert.equal(r.code, 1);
  assert.match(r.out, /não foi criado pelo termpad/);
  await run("remove", home);
  assert.equal(read(claude(home)), "minhas notas\n");
});

test("arquivo fora de UTF-8 e link quebrado: recusa sem tocar", async () => {
  const home = fakeHome([".codex"]);
  const latin1 = Buffer.from("configura\xe7\xe3o\n", "latin1");
  writeFileSync(codex(home), latin1);
  assert.equal((await run("setup", home)).code, 1);
  assert.ok(readFileSync(codex(home)).equals(latin1));

  const other = fakeHome([".codex"]);
  symlinkSync(join(other, "nao-existe.md"), codex(other));
  assert.equal((await run("setup", other)).code, 1);
  assert.equal(existsSync(join(other, "nao-existe.md")), false);
});

test("link para dotfiles: grava no destino e mantém o link", async () => {
  const home = fakeHome([".codex"]);
  const dotfile = join(home, "dotfiles.md");
  writeFileSync(dotfile, "meu\n");
  symlinkSync(dotfile, codex(home));
  await run("setup", home);
  assert.ok(read(dotfile).includes(BLOCK_START));
  await run("remove", home);
  assert.equal(read(codex(home)), "meu\n");
  assert.equal(read(dotfile), "meu\n");
});

test("agy: cabeçalho perdido volta; texto que o usuário acrescentou sobrevive à remoção", async () => {
  const home = fakeHome([".gemini/antigravity-cli"]);
  await run("setup", home);
  const full = read(agy(home));
  writeFileSync(agy(home), full.slice(AGY_FRONTMATTER.length));
  await run("setup", home);
  assert.equal(read(agy(home)), full);

  writeFileSync(agy(home), `${full}minha linha\n`);
  await run("remove", home);
  assert.equal(read(agy(home)), `${AGY_FRONTMATTER}minha linha\n`);
});

test("agente ausente é ignorado; CLAUDE_CONFIG_DIR e CODEX_HOME são respeitados", async () => {
  const empty = fakeHome([]);
  const none = await run("setup", empty);
  assert.equal(none.code, 0);
  assert.match(none.out, /Nenhum agente/);
  assert.deepEqual(readdirSync(empty), []);

  const home = fakeHome(["c1", "c2"]);
  const env = { CLAUDE_CONFIG_DIR: join(home, "c1"), CODEX_HOME: join(home, "c2") };
  await run("setup", home, { env });
  assert.ok(existsSync(join(home, "c1", "rules", "termpad.md")));
  assert.ok(existsSync(join(home, "c2", "AGENTS.md")));
  assert.equal(existsSync(join(home, ".gemini")), false);
});

test("desinstalador: tira o pack só quando ele está instalado", () => {
  const base = { isMac: true, hasServicePlist: false, tailscaleServeUrl: null, hooksInstalled: false, stateDirExists: true };
  assert.deepEqual(buildUninstallPlan({ ...base, agentsInstalled: true }), ["agents", "state"]);
  assert.deepEqual(buildUninstallPlan({ ...base, agentsInstalled: false }), ["state"]);
  assert.match(STEP_TEXT.agents, /Claude Code, do Codex e do agy/);
});

test("README e package.json têm os dois comandos", () => {
  const scripts = JSON.parse(read(join(projectDir, "package.json"))).scripts;
  assert.equal(scripts["agents:setup"], "node src/agents-setup.ts setup");
  assert.equal(scripts["agents:remove"], "node src/agents-setup.ts remove");
  const readme = read(join(projectDir, "README.md"));
  for (const c of ["agents:setup", "agents:remove"]) assert.ok(readme.includes(`\`npm run ${c}\``), c);
});
