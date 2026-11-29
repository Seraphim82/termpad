import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  buildPlistXml,
  collectServiceEnv,
  escapeXml,
  plistHasFixedToken,
  plistPathForHome,
  rotateLogIfOversized,
  SERVICE_LABEL,
} from "../src/launchd.ts";

test("escapeXml protege caracteres especiais", () => {
  assert.equal(escapeXml(`a&b <c> "d" 'e'`), "a&amp;b &lt;c&gt; &quot;d&quot; &apos;e&apos;");
});

test("plistPathForHome aponta para ~/Library/LaunchAgents", () => {
  assert.equal(
    plistPathForHome("/Users/dev"),
    `/Users/dev/Library/LaunchAgents/${SERVICE_LABEL}.plist`,
  );
});

test("buildPlistXml gera LaunchAgent completo com RunAtLoad, KeepAlive e logs", () => {
  const xml = buildPlistXml({
    nodePath: "/opt/homebrew/bin/node",
    entryPath: "/Users/dev/termpad/src/main.ts",
    workingDir: "/Users/dev/termpad",
    homeDir: "/Users/dev",
    logDir: "/Users/dev/.termpad",
    env: { TERMPAD_PORT: "7681" },
  });
  assert.match(xml, /<key>Label<\/key>\s*<string>com\.termpad\.server<\/string>/);
  assert.match(xml, /<string>\/opt\/homebrew\/bin\/node<\/string>/);
  assert.match(xml, /<string>\/Users\/dev\/termpad\/src\/main\.ts<\/string>/);
  assert.match(xml, /<key>RunAtLoad<\/key>\s*<true\/>/);
  assert.match(xml, /<key>KeepAlive<\/key>\s*<true\/>/);
  assert.match(xml, /<key>TERMPAD_PORT<\/key>\s*<string>7681<\/string>/);
  assert.match(xml, /<string>\/Users\/dev\/\.termpad\/server\.log<\/string>/);
  assert.doesNotMatch(xml, /caffeinate/);
});

test("buildPlistXml com keepAwake envolve o node com caffeinate -s", () => {
  const xml = buildPlistXml({
    nodePath: "/opt/homebrew/bin/node",
    entryPath: "/Users/dev/termpad/src/main.ts",
    workingDir: "/Users/dev/termpad",
    homeDir: "/Users/dev",
    logDir: "/Users/dev/.termpad",
    keepAwake: true,
  });
  assert.match(
    xml,
    /<string>\/usr\/bin\/caffeinate<\/string>\s*<string>-s<\/string>\s*<string>\/opt\/homebrew\/bin\/node<\/string>/,
  );
});

test("collectServiceEnv fixa IP do Tailscale em TERMPAD_HOST quando não definido", () => {
  const auto = collectServiceEnv({}, ["192.168.1.50", "100.88.1.2"]);
  assert.equal(auto.TERMPAD_HOST, "100.88.1.2");

  const xml = buildPlistXml({
    nodePath: "/opt/homebrew/bin/node",
    entryPath: "/Users/dev/termpad/src/main.ts",
    workingDir: "/Users/dev/termpad",
    homeDir: "/Users/dev",
    logDir: "/Users/dev/.termpad",
    env: auto,
  });
  assert.match(xml, /<key>TERMPAD_HOST<\/key>\s*<string>100\.88\.1\.2<\/string>/);
  assert.equal(plistHasFixedToken(xml), false);

  const explicit = collectServiceEnv({ TERMPAD_HOST: "127.0.0.1", TERMPAD_TOKEN: "fixo" }, ["100.88.1.2"]);
  assert.equal(explicit.TERMPAD_HOST, "127.0.0.1");
  assert.equal(explicit.TERMPAD_TOKEN, "fixo");
  const xmlWithToken = buildPlistXml({
    nodePath: "/opt/homebrew/bin/node",
    entryPath: "/Users/dev/termpad/src/main.ts",
    workingDir: "/Users/dev/termpad",
    homeDir: "/Users/dev",
    logDir: "/Users/dev/.termpad",
    env: explicit,
  });
  assert.equal(plistHasFixedToken(xmlWithToken), true);

  const noTs = collectServiceEnv({}, ["192.168.1.50"]);
  assert.equal(noTs.TERMPAD_HOST, undefined);
});

test("rotateLogIfOversized copia para .1 e trunca o original mantendo o arquivo ativo", () => {
  const dir = mkdtempSync(join(tmpdir(), "termpad-log-"));
  try {
    const logPath = join(dir, "server.log");
    assert.equal(rotateLogIfOversized(logPath, 100), false);

    writeFileSync(logPath, "a".repeat(50));
    assert.equal(rotateLogIfOversized(logPath, 100), false);
    assert.equal(existsSync(`${logPath}.1`), false);

    const oldContent = "b".repeat(150);
    writeFileSync(logPath, oldContent);
    assert.equal(rotateLogIfOversized(logPath, 100), true);
    assert.equal(existsSync(logPath), true);
    assert.equal(statSync(logPath).size, 0);
    assert.equal(readFileSync(`${logPath}.1`, "utf8"), oldContent);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
