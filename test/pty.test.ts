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
