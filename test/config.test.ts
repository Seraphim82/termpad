import { test } from "node:test";
import assert from "node:assert/strict";
import { insecureBindWarning, loadConfig, parsePositiveInt } from "../src/config.ts";

test("padrões seguros com ambiente vazio (nunca expõe 0.0.0.0 por padrão)", () => {
  const c = loadConfig({ HOME: "/Users/x", SHELL: "/bin/zsh" }, { addresses: [] });
  assert.equal(c.port, 7681);
  assert.equal(c.host, "127.0.0.1");
  assert.equal(c.shell, "/bin/zsh");
  assert.equal(c.cwd, "/Users/x");
  assert.equal(c.token, undefined);
  assert.equal(c.tokenFile, "/Users/x/.termpad/token");
  assert.equal(c.sessionTtlMs, 24 * 60 * 60_000, "24 h: fechar o iPad à noite não mata o Claude");
});

test("loadConfig prefere IP do Tailscale quando disponível e emite aviso para 0.0.0.0 explícito", () => {
  const withTs = loadConfig({ HOME: "/h" }, { addresses: ["192.168.1.20", "100.88.10.2"] });
  assert.equal(withTs.host, "100.88.10.2");
  assert.equal(insecureBindWarning(withTs.host), null);
  assert.equal(insecureBindWarning("127.0.0.1"), null);

  const explicitLan = loadConfig({ HOME: "/h", TERMPAD_HOST: "0.0.0.0" }, { addresses: [] });
  assert.equal(explicitLan.host, "0.0.0.0");
  assert.match(insecureBindWarning(explicitLan.host) ?? "", /sem criptografia/i);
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
