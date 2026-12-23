/**
 * shell/termpad-blocks.zsh com zsh de verdade num pty (node-pty), com um .zshrc de usuário
 * que já tem PS1 e precmd próprios. Sempre em pasta temporária, nunca no HOME real.
 */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node-pty";
import { blocksScript, zshrcBlock } from "../src/blocks-setup.ts";

const projectDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const KEY = "0123456789abcdef0123456789abcdef";
const dirs: string[] = [];
after(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

const USER_RC = `PS1='meu-prompt> '
user_hook() { print -n "[user:$?]" }
precmd_functions+=(user_hook)
`;

function startZsh(env: Record<string, string>, rc = USER_RC + "\n" + zshrcBlock(blocksScript(projectDir))) {
  const home = mkdtempSync(join(realpathSync(tmpdir()), "termpad-blocos-zsh-"));
  dirs.push(home);
  writeFileSync(join(home, ".zshrc"), rc);
  // O /etc/zsh/zshrc do Ubuntu roda o compinit, que para numa pergunta se achar pastas "inseguras" (como na CI do GitHub).
  writeFileSync(join(home, ".zshenv"), "skip_global_compinit=1\n");
  const pty = spawn("/bin/zsh", ["-i"], {
    name: "xterm-256color",
    cols: 100,
    rows: 30,
    cwd: home,
    env: { HOME: home, ZDOTDIR: home, PATH: process.env.PATH ?? "/usr/bin:/bin", TERM: "xterm-256color", LANG: process.platform === "darwin" ? "en_US.UTF-8" : "C.UTF-8", ...env },
  });
  let out = "";
  pty.onData((d) => (out += d));
  const waitFor = async (re: RegExp, ms = 5000) => {
    const end = Date.now() + ms;
    while (!re.test(out)) {
      if (Date.now() > end) throw new Error(`timeout esperando ${re}; saída=${JSON.stringify(out)}`);
      await new Promise((r) => setTimeout(r, 20));
    }
  };
  return { pty, waitFor, out: () => out };
}

/** Marcadores 133 na ordem em que saíram. */
const marks = (s: string) => [...s.matchAll(/\x1b\]133;([^\x07]*)\x07/g)].map((m) => m[1]!);

test("zsh real: A/B no prompt, C com o comando, D com código e duração; PS1 e hook do usuário intactos", async () => {
  const z = startZsh({ TERMPAD: "1", TERMPAD_BLOCKS_NONCE: KEY });
  try {
    await z.waitFor(/meu-prompt> /);
    z.pty.write("true\r");
    await z.waitFor(/133;D;0;k=/);
    z.pty.write("sleep 0.3; (exit 7)\r");
    await z.waitFor(/133;D;7;k=/);
    z.pty.write("\r"); // Enter vazio: sem C, sem D
    z.pty.write("print -r -- nonce=${TERMPAD_BLOCKS_NONCE-sumiu} filho=$(env | grep -c TERMPAD_BLOCKS_NONCE)\r");
    await z.waitFor(/nonce=sumiu filho=0/);
    await z.waitFor(/nonce=sumiu filho=0\r\n[^]*133;D;0;[^]*133;B;k=\w+\x07/);
    const m = marks(z.out());
    const k = `k=${KEY}`;
    // Começa com o prompt (A, B); cada comando: C, D, A, B.
    assert.deepEqual(m.slice(0, 2), [`A;${k}`, `B;${k}`]);
    assert.deepEqual(m.slice(2, 6), [`C;${k};cmd=true`, `D;0;${k};ms=${m[3]!.split("ms=")[1]}`, `A;${k}`, `B;${k}`]);
    assert.equal(m[6], `C;${k};cmd=sleep 0.3%3B (exit 7)`);
    const ms = Number(/D;7;k=\w+;ms=(\d+)$/.exec(m[7]!)?.[1]);
    assert.ok(ms >= 250 && ms < 5000, `duração ${ms}`);
    // O Enter vazio só gera um prompt novo (A, B), nenhum D solto.
    assert.equal(m.filter((x) => x.startsWith("D;")).length, 3);
    assert.equal(m.filter((x) => x.startsWith("C;")).length, 3);
    // O hook do usuário continua rodando e ainda vê o código de saída certo.
    assert.match(z.out(), /\[user:7\]/);
    assert.match(z.out(), /\[user:0\]/);
    // Nenhum marcador sem a chave.
    assert.ok(m.every((x) => x.includes(k)));
  } finally {
    z.pty.kill();
  }
});

test("zsh real: comando com controle/ESC/acento é codificado (nada vira sequência no terminal)", async () => {
  const z = startZsh({ TERMPAD: "1", TERMPAD_BLOCKS_NONCE: KEY });
  try {
    await z.waitFor(/meu-prompt> /);
    z.pty.write("echo 'é 100%' $'\\e]133;D;0\\a' >/dev/null\r");
    await z.waitFor(/133;D;0;k=\w+;ms=\d+\x07/);
    const c = marks(z.out()).find((x) => x.startsWith("C;"))!;
    assert.equal(c, `C;k=${KEY};cmd=echo 'é 100%25' $'\\e]133%3BD%3B0\\a' >/dev/null`);
  } finally {
    z.pty.kill();
  }
});

test("zsh real: fora do termpad, ou com chave inválida, não carrega nada", async () => {
  const envs: Array<Record<string, string>> = [{}, { TERMPAD: "1" }, { TERMPAD: "1", TERMPAD_BLOCKS_NONCE: "curta" }, { TERMPAD: "1", TERMPAD_BLOCKS_NONCE: KEY.toUpperCase() }];
  for (const env of envs) {
    const z = startZsh(env);
    try {
      await z.waitFor(/meu-prompt> /);
      z.pty.write("print -r -- carregado=${+functions[_termpad_blocks_precmd]}\r");
      await z.waitFor(/carregado=\d/);
      assert.match(z.out(), /carregado=0/, JSON.stringify(env));
      assert.doesNotMatch(z.out(), /\x1b\]133/, JSON.stringify(env));
    } finally {
      z.pty.kill();
    }
  }
});

test("zsh real: carregar duas vezes (source ~/.zshrc) não duplica os marcadores", async () => {
  const z = startZsh({ TERMPAD: "1", TERMPAD_BLOCKS_NONCE: KEY });
  try {
    await z.waitFor(/meu-prompt> /);
    z.pty.write(`source ${blocksScript(projectDir)}; source ~/.zshrc\r`);
    await z.waitFor(/133;D;\d+;k=/);
    z.pty.write("true\r");
    await z.waitFor(/cmd=true\x07[^]*133;D;0;k=\w+;ms=\d+\x07[^]*133;B;/);
    const m = marks(z.out());
    const lastC = m.lastIndexOf(`C;k=${KEY};cmd=true`);
    assert.deepEqual(m.slice(lastC + 1, lastC + 4).map((x) => x[0]), ["D", "A", "B"]);
  } finally {
    z.pty.kill();
  }
});
