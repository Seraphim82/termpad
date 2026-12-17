/** Blocos de comando: instalação no .zshrc (src/blocks-setup.ts), sempre em pasta temporária, nunca no HOME real. */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import {
  blocksInstalled,
  blocksScript,
  removeBlocksCli,
  setupBlocks,
  ZSH_MARKS,
  zshrcBlock,
  zshrcPath,
} from "../src/blocks-setup.ts";

const projectDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const dirs: string[] = [];
after(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

function tempHome(): string {
  const d = mkdtempSync(join(realpathSync(tmpdir()), "termpad-blocos-"));
  dirs.push(d);
  return d;
}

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
  const code = kind === "setup" ? await setupBlocks(opts) : await removeBlocksCli(opts);
  return { code, out: lines.join("\n"), asked };
}

test("bloco: só carrega dentro do termpad, com o caminho real e entre aspas", () => {
  const b = zshrcBlock("/Users/fulano/meu termpad/shell/termpad-blocks.zsh");
  assert.ok(b.startsWith(ZSH_MARKS.start + "\n"));
  assert.ok(b.endsWith(ZSH_MARKS.end + "\n"));
  assert.match(b, /if \[\[ -n \$TERMPAD && -r '\/Users\/fulano\/meu termpad\/shell\/termpad-blocks\.zsh' \]\]; then/);
  assert.match(b, /source '\/Users\/fulano\/meu termpad\/shell\/termpad-blocks\.zsh'/);
  // `[[ ]] && source` deixaria o .zshrc terminando com código 1 fora do termpad.
  assert.doesNotMatch(b, /\]\] &&/);
});

test("zshrcPath respeita ZDOTDIR", () => {
  assert.equal(zshrcPath({}, "/h"), "/h/.zshrc");
  assert.equal(zshrcPath({ ZDOTDIR: "/z" }, "/h"), "/z/.zshrc");
  assert.equal(zshrcPath({ ZDOTDIR: "  " }, "/h"), "/h/.zshrc");
});

test("setup acrescenta no fim sem mudar um byte do que já havia; reinstalar não duplica", async () => {
  const home = tempHome();
  const rc = join(home, ".zshrc");
  const original = "# meu zshrc\r\nexport PS1='%~ é ✓ '\nalias ll='ls -la'"; // CRLF, acento, sem \n no fim
  writeFileSync(rc, original);
  const r = await run("setup", home);
  assert.equal(r.code, 0);
  const after1 = read(rc);
  assert.ok(after1.startsWith(original + "\n\n"));
  assert.ok(after1.endsWith(zshrcBlock(blocksScript(projectDir))));
  assert.equal(backups(rc).length, 1);
  assert.equal(readFileSync(join(home, backups(rc)[0]!), "utf8"), original);

  const r2 = await run("setup", home);
  assert.equal(r2.code, 0);
  assert.match(r2.out, /já estão ligados/);
  assert.equal(read(rc), after1);
  assert.equal(backups(rc).length, 1); // nada gravado, nenhum backup novo
  assert.ok(blocksInstalled(rc));
});

test("remove devolve o arquivo exatamente como era", async () => {
  const home = tempHome();
  const rc = join(home, ".zshrc");
  const original = "export A=1\n# fim\n";
  writeFileSync(rc, original);
  await run("setup", home);
  const r = await run("remove", home);
  assert.equal(r.code, 0);
  assert.equal(read(rc), original);
  assert.equal(blocksInstalled(rc), false);
  const again = await run("remove", home);
  assert.match(again.out, /não estavam ligados/);
  assert.equal(read(rc), original);
});

test("sem .zshrc: cria (0600); remover deixa o arquivo vazio, sem apagar", async () => {
  const home = tempHome();
  const rc = join(home, ".zshrc");
  await run("setup", home);
  assert.equal(statSync(rc).mode & 0o777, 0o600);
  assert.equal(backups(rc).length, 0);
  await run("remove", home);
  assert.ok(existsSync(rc));
  assert.equal(read(rc), "");
});

test("ZDOTDIR: grava lá, nunca no ~/.zshrc", async () => {
  const home = tempHome();
  const zdot = join(home, "zdot");
  mkdirSync(zdot);
  writeFileSync(join(home, ".zshrc"), "intocado\n");
  await run("setup", home, { env: { ZDOTDIR: zdot } });
  assert.equal(read(join(home, ".zshrc")), "intocado\n");
  assert.ok(blocksInstalled(join(zdot, ".zshrc")));
});

test("bloco antigo (caminho velho) é atualizado no lugar; texto depois dele fica", async () => {
  const home = tempHome();
  const rc = join(home, ".zshrc");
  writeFileSync(rc, `antes\n\n${zshrcBlock("/velho/shell/termpad-blocks.zsh")}depois\n`);
  await run("setup", home);
  assert.equal(read(rc), `antes\n\n${zshrcBlock(blocksScript(projectDir))}depois\n`);
});

test("perguntou e o usuário disse não: nada gravado", async () => {
  const home = tempHome();
  const rc = join(home, ".zshrc");
  writeFileSync(rc, "x\n");
  const r = await run("setup", home, { yes: false, answer: false });
  assert.equal(r.asked, 1);
  assert.match(r.out, /Nada foi alterado/);
  assert.equal(read(rc), "x\n");
  assert.equal(backups(rc).length, 0);
});

test("na dúvida nada é gravado: marcador quebrado, repetido, fora de UTF-8, link quebrado, pasta", async () => {
  const cases: Array<[string, (rc: string) => void, RegExp]> = [
    ["só o início", (rc) => writeFileSync(rc, `a\n${ZSH_MARKS.start}\nb\n`), /marcadores/],
    ["repetido", (rc) => writeFileSync(rc, `${zshrcBlock("/a")}${zshrcBlock("/b")}`), /marcadores/],
    ["fim antes do início", (rc) => writeFileSync(rc, `${ZSH_MARKS.end}\n${ZSH_MARKS.start}\n`), /marcadores/],
    ["Latin-1", (rc) => writeFileSync(rc, Buffer.from([0x65, 0x78, 0x70, 0xe9, 0x0a])), /UTF-8/],
    ["link quebrado", (rc) => symlinkSync(join(dirname(rc), "nao-existe"), rc), /link quebrado/],
    ["pasta", (rc) => mkdirSync(rc), /não é um arquivo/],
  ];
  for (const [name, make, msg] of cases) {
    const home = tempHome();
    const rc = join(home, ".zshrc");
    make(rc);
    const before = existsSync(rc) && statSync(rc).isFile() ? readFileSync(rc) : null;
    for (const kind of ["setup", "remove"] as const) {
      const r = await run(kind, home);
      assert.equal(r.code, 1, `${name}/${kind}: ${r.out}`);
      assert.match(r.out, msg, `${name}/${kind}`);
      if (before) assert.deepEqual(readFileSync(rc), before, `${name}/${kind}`);
      assert.equal(backups(rc).length, 0, `${name}/${kind}`);
    }
  }
});

test("script dos blocos não existe (pasta do termpad incompleta): recusa", async () => {
  const home = tempHome();
  const r = await run("setup", home, { projectDir: home });
  assert.equal(r.code, 1);
  assert.equal(existsSync(join(home, ".zshrc")), false);
});

test("o bloco instalado é zsh válido e não faz nada fora do termpad (código 0, sem saída)", async () => {
  const home = tempHome();
  await run("setup", home);
  const env = { HOME: home, ZDOTDIR: home, PATH: process.env.PATH ?? "/usr/bin:/bin" };
  const r = spawnSync("zsh", ["-i", "-c", "print -r -- rc=$? hooks=${+functions[_termpad_blocks_precmd]}"], { env, encoding: "utf8" });
  assert.equal(r.stdout.trim(), "rc=0 hooks=0");
  assert.doesNotMatch(r.stdout + r.stderr, /\x1b\]133/);
});

test("package.json tem blocks:setup e blocks:remove", () => {
  const pkg = JSON.parse(readFileSync(join(projectDir, "package.json"), "utf8"));
  assert.equal(pkg.scripts["blocks:setup"], "node src/blocks-setup.ts setup");
  assert.equal(pkg.scripts["blocks:remove"], "node src/blocks-setup.ts remove");
});

test("uninstall:all tira os blocos do .zshrc quando estão ligados", async () => {
  const { buildUninstallPlan, STEP_TEXT } = await import("../src/uninstall.ts");
  const base = { isMac: true, hasServicePlist: false, tailscaleServeUrl: null, hooksInstalled: false, stateDirExists: true };
  assert.deepEqual(buildUninstallPlan({ ...base, blocksInstalled: true }), ["blocks", "state"]);
  assert.deepEqual(buildUninstallPlan({ ...base, agentsInstalled: true, blocksInstalled: true }), ["agents", "blocks", "state"]);
  assert.deepEqual(buildUninstallPlan({ ...base, blocksInstalled: false }), ["state"]);
  assert.match(STEP_TEXT.blocks, /\.zshrc/);
  const src = readFileSync(join(projectDir, "src", "uninstall.ts"), "utf8");
  assert.match(src, /blocksInstalled: blocksInstalled\(zshrcPath\(process\.env, home\)\)/);
  assert.match(src, /step === "blocks"[\s\S]*?removeBlocksCli\(/);
});
