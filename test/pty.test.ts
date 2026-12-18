/** Teste com o shell real do Mac (node-pty), para garantir que o nativo funciona. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createSpawner, shellEnv } from "../src/pty.ts";
import { loadConfig } from "../src/config.ts";

test("shellEnv esconde o token e define TERM", () => {
  const env = shellEnv({
    TERMPAD_TOKEN: "segredo", PATH: "/bin", LANG: "en_US.UTF-8",
    CLAUDECODE: "1", CLAUDE_CODE_CHILD_SESSION: "1", ANTHROPIC_API_KEY: "mantida",
    TERM_PROGRAM: "Apple_Terminal", TERM_SESSION_ID: "ABC",
  });
  assert.equal(env.TERMPAD_TOKEN, undefined);
  assert.equal(env.CLAUDECODE, undefined);
  assert.equal(env.CLAUDE_CODE_CHILD_SESSION, undefined);
  assert.equal(env.TERM_PROGRAM, undefined);
  assert.equal(env.TERM_SESSION_ID, undefined);
  assert.equal(env.ANTHROPIC_API_KEY, "mantida"); // configuração do usuário continua
  assert.equal(env.TERM, "xterm-256color");
  assert.equal(env.PATH, "/bin");
  assert.equal(env.LANG, "en_US.UTF-8");
});

test("blocos (item 7): a chave vai para o shell só no formato certo e nunca é herdada", () => {
  const key = "0123456789abcdef0123456789abcdef";
  assert.equal(shellEnv({}, { blocksNonce: key }).TERMPAD_BLOCKS_NONCE, key);
  // Herdada de um termpad aberto dentro de outro: some (cada sessão tem a sua).
  assert.equal(shellEnv({ TERMPAD_BLOCKS_NONCE: key }).TERMPAD_BLOCKS_NONCE, undefined);
  for (const bad of ["", "curta", key.toUpperCase(), `${key}0`, "0123456789abcdef0123456789abcdeg", `${key.slice(0, 31)}\n`]) {
    assert.equal(shellEnv({}, { blocksNonce: bad }).TERMPAD_BLOCKS_NONCE, undefined, JSON.stringify(bad));
  }
});

test("abre um shell real e executa um comando", async () => {
  const config = { ...loadConfig(), shell: "/bin/sh", shellArgs: [] };
  const pty = createSpawner(config)(80, 24, "00000000-0000-4000-8000-000000000000");
  let out = "";
  pty.onData((d) => (out += d));
  pty.write("echo termpad-$((20+22))\r");
  for (let i = 0; i < 200 && !out.includes("termpad-42"); i++) {
    await new Promise((r) => setTimeout(r, 10));
  }
  pty.kill();
  assert.match(out, /termpad-42/);
});

test("shellEnv liga o estado do agy pelo terminal (OSC 7501), só o estado, sem sobrescrever o que você definiu", () => {
  const env = shellEnv({});
  assert.equal(env.AGY_CLI_OSC7501, "on");
  assert.equal(env.AGY_CLI_OSC7501_MESSAGES, "brief");
  const mine = shellEnv({ AGY_CLI_OSC7501: "off", AGY_CLI_OSC7501_MESSAGES: "full" });
  assert.equal(mine.AGY_CLI_OSC7501, "off");
  assert.equal(mine.AGY_CLI_OSC7501_MESSAGES, "full");
});
