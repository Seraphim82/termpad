import { test } from "node:test";
import assert from "node:assert/strict";
import { loadConfig, parsePositiveInt } from "../src/config.ts";

test("padrões seguros com ambiente vazio", () => {
  const c = loadConfig({ HOME: "/Users/x", SHELL: "/bin/zsh" });
  assert.equal(c.port, 7681);
  assert.equal(c.host, "0.0.0.0");
  assert.equal(c.shell, "/bin/zsh");
  assert.equal(c.cwd, "/Users/x");
  assert.equal(c.token, undefined);
  assert.equal(c.tokenFile, "/Users/x/.termpad/token");
  assert.equal(c.sessionTtlMs, 60 * 60_000);
});

test("lê variáveis TERMPAD_*", () => {
  const c = loadConfig({
    HOME: "/h", TERMPAD_PORT: "9000", TERMPAD_HOST: "100.1.2.3",
    TERMPAD_SHELL: "/bin/bash", TERMPAD_CWD: "/tmp", TERMPAD_TOKEN: "abc",
    TERMPAD_SESSION_TTL_MIN: "5",
  });
  assert.deepEqual([c.port, c.host, c.shell, c.cwd, c.token, c.sessionTtlMs],
    [9000, "100.1.2.3", "/bin/bash", "/tmp", "abc", 300_000]);
});

test("token vazio conta como ausente", () => {
  assert.equal(loadConfig({ HOME: "/h", TERMPAD_TOKEN: "" }).token, undefined);
});

test("porta fora do intervalo é erro", () => {
  assert.throws(() => loadConfig({ HOME: "/h", TERMPAD_PORT: "70000" }), /TERMPAD_PORT/);
});

test("parsePositiveInt rejeita lixo", () => {
  for (const bad of [undefined, "", "abc", "-1", "0", "1.5"]) {
    assert.equal(parsePositiveInt(bad, 7), 7, String(bad));
  }
  assert.equal(parsePositiveInt(" 42 ", 7), 42);
});
