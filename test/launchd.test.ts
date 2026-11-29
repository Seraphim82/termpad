import { test } from "node:test";
import assert from "node:assert/strict";
import { buildPlistXml, escapeXml, plistPathForHome, SERVICE_LABEL } from "../src/launchd.ts";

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
