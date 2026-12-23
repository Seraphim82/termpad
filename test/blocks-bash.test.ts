/** shell/termpad-blocks.bash (item 10) com bash 5+ de verdade num pty, e a instalação no .bashrc. */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node-pty";
import { bashProfileLoadsRc, blocksInstalled, blocksScript, blocksShellFor, removeBlocksCli, setupBlocks, zshrcBlock } from "../src/blocks-setup.ts";

const projectDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const KEY = "0123456789abcdef0123456789abcdef";
const dirs: string[] = [];
after(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
const tempHome = () => {
  const d = mkdtempSync(join(realpathSync(tmpdir()), "termpad-blocos-bash-"));
  dirs.push(d);
  return d;
};
const major = Number(spawnSync("bash", ["-c", "echo ${BASH_VERSINFO[0]}"], { encoding: "utf8" }).stdout) || 0;
const skip = major >= 5 ? false : `precisa de bash 5+ (aqui: ${major})`;

const USER_RC = `PS1='meu-prompt> '
HISTCONTROL=ignoreboth
PROMPT_COMMAND='printf "[user:%s]" "$?"'
`;

function startBash(env: Record<string, string> = { TERMPAD: "1", TERMPAD_BLOCKS_NONCE: KEY }) {
  const home = tempHome();
  writeFileSync(join(home, ".bashrc"), USER_RC + zshrcBlock(blocksScript(projectDir, "bash")));
  const pty = spawn("bash", ["-i"], {
    name: "xterm-256color", cols: 200, rows: 30, cwd: home,
    env: { HOME: home, PATH: process.env.PATH ?? "/usr/bin:/bin", TERM: "xterm-256color", LANG: "C.UTF-8", ...env },
  });
  let out = "";
  pty.onData((d) => (out += d));
  const until = async (ok: () => boolean, what: string) => {
    const end = Date.now() + 8000;
    while (!ok()) {
      if (Date.now() > end) throw new Error(`timeout: ${what}; saída=${JSON.stringify(out)}`);
      await new Promise((r) => setTimeout(r, 20));
    }
  };
  const marks = () => [...out.matchAll(/\x1b\]133;([^\x07]*)\x07/g)].map((m) => m[1]!);
  const prompts = () => marks().filter((m) => m.startsWith("B;")).length;
  return {
    pty, marks, until, out: () => out,
    ready: () => until(() => prompts() >= 1, "primeiro prompt"),
    /** Digita e espera o prompt seguinte. */
    type: async (cmd: string) => {
      const n = prompts();
      pty.write(cmd + "\r");
      await until(() => prompts() > n, cmd);
    },
  };
}

test("bash real: A/B no prompt, C com comando, D com código e duração; PS1 e PROMPT_COMMAND do usuário intactos", { skip }, async () => {
  const b = startBash();
  try {
    await b.ready();
    await b.type("true");
    await b.type("sleep 0.3; (exit 7)");
    await b.type("");
    const k = `k=${KEY}`;
    const m = b.marks();
    assert.deepEqual(m.slice(0, 3), [`A;${k}`, `B;${k}`, `C;${k};cmd=true`]);
    assert.match(m[3]!, new RegExp(`^D;0;${k};ms=\\d+$`));
    assert.equal(m[6], `C;${k};cmd=sleep 0.3%3B (exit 7)`);
    const ms = Number(/^D;7;k=\w+;ms=(\d+)$/.exec(m[7]!)?.[1]);
    assert.ok(ms >= 250 && ms < 5000, `duração ${ms}`);
    assert.deepEqual(m.slice(8), [`A;${k}`, `B;${k}`, `A;${k}`, `B;${k}`], "Enter vazio não vira bloco");
    assert.match(b.out(), /\[user:7\]/, "o hook do usuário ainda vê o código de saída");
    assert.match(b.out(), /meu-prompt> /);
  } finally {
    b.pty.kill();
  }
});

test("bash real: a chave não vaza para programas nem para o PS1", { skip }, async () => {
  const b = startBash();
  try {
    await b.ready();
    await b.type('echo "filho=$(env | grep -c 0123456789abcdef) nonce=${TERMPAD_BLOCKS_NONCE-sumiu}"; echo "ps1=<$PS1>"');
    assert.match(b.out(), /filho=0 nonce=sumiu/);
    assert.equal(/ps1=<([^>]*> [^>]*)>\r\n/.exec(b.out())?.[1]?.includes(KEY), false);
  } finally {
    b.pty.kill();
  }
});

test("bash real: controle vira %XX; comando fora do histórico sai sem texto, nunca com o texto errado", { skip }, async () => {
  const b = startBash();
  try {
    await b.ready();
    await b.type("echo 'é 100%' $'\\e]133;D;0\\a' >/dev/null");
    await b.type(" echo oculto");
    await b.type("true");
    await b.type("true");
    const c = b.marks().filter((x) => x.startsWith("C;")).map((x) => x.split("cmd=")[1]);
    assert.deepEqual(c, ["echo 'é 100%25' $'\\e]133%3BD%3B0\\a' >/dev/null", "", "true", ""]);
  } finally {
    b.pty.kill();
  }
});

test("bash: fora do termpad ou com chave inválida não faz nada e não deixa erro", { skip }, () => {
  for (const env of [{}, { TERMPAD: "1" }, { TERMPAD: "1", TERMPAD_BLOCKS_NONCE: "curta" }]) {
    const home = tempHome();
    writeFileSync(join(home, ".bashrc"), zshrcBlock(blocksScript(projectDir, "bash")));
    const r = spawnSync("bash", ["-i", "-c", 'echo "codigo=$? ps0=<${PS0-}>"'], { encoding: "utf8", env: { HOME: home, PATH: process.env.PATH ?? "", ...env } });
    assert.match(r.stdout, /codigo=0 ps0=<>/);
  }
});

test("blocksShellFor: bash só no Linux (o do Mac é o 3.2)", () => {
  assert.equal(blocksShellFor("/bin/bash", "linux"), "bash");
  assert.equal(blocksShellFor("/usr/bin/zsh", "linux"), "zsh");
  assert.equal(blocksShellFor("/bin/bash", "darwin"), "zsh");
});

test("setup no .bashrc: texto do usuário intacto, aviso se o perfil não o carrega; remover tira do zsh e do bash", async () => {
  const home = tempHome();
  const rc = join(home, ".bashrc");
  const zshrc = join(home, ".zshrc");
  writeFileSync(rc, "alias x=y\n");
  const lines: string[] = [];
  const o = { env: {}, home, projectDir, yes: true, confirm: async () => false, log: (l: string) => void lines.push(l) };
  assert.equal(await setupBlocks({ ...o, shell: "bash" }), 0);
  assert.ok(readFileSync(rc, "utf8").startsWith("alias x=y\n"));
  assert.match(readFileSync(rc, "utf8"), /termpad-blocks\.bash/);
  assert.equal(existsSync(zshrc), false);
  assert.match(lines.join("\n"), /não carrega o ~\/\.bashrc/);
  writeFileSync(join(home, ".profile"), ". ~/.bashrc\n");
  assert.equal(bashProfileLoadsRc(home), true);

  assert.equal(await setupBlocks(o), 0);
  assert.equal(await removeBlocksCli(o), 0);
  assert.equal(readFileSync(rc, "utf8").trimEnd(), "alias x=y");
  assert.equal(blocksInstalled(rc) || blocksInstalled(zshrc), false);
});
