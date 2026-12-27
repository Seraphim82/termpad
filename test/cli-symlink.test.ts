import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
test("comando funciona com pasta ancestral simbólica, inclusive pelo atalho relativo", () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "termpad-link-")));
  try {
    symlinkSync(root, join(dir, "home"));
    mkdirSync(join(dir, "bin"));
    symlinkSync("../home/termpad", join(dir, "bin", "termpad"));
    const env = { HOME: dir, PATH: `${dirname(process.execPath)}:/usr/bin:/bin`, TERMPAD_TAILSCALE_CLI: join(dir, "inexistente") };
    for (const launcher of [join(root, "termpad"), join(dir, "home", "termpad"), join(dir, "bin", "termpad")]) {
      for (const command of ["help", "version", "desconhecido"]) {
        const r = spawnSync(launcher, [command], { cwd: dir, env, encoding: "utf8" });
        assert.equal(r.status, command === "desconhecido" ? 1 : 0, r.stderr);
        assert.match(r.stdout + r.stderr, command === "version" ? /^termpad \d+\.\d+\.\d+\n$/ : /Comandos do termpad:/, launcher);
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
