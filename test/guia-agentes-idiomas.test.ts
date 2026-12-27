/** Guia dos agentes no Linux em PT e EN: mesmos títulos, mesmos blocos de comando e links certos. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolveCommand } from "../src/cli.ts";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const count = (s: string, re: RegExp) => [...s.matchAll(re)].length;
const blocks = (s: string) => [...s.matchAll(/^ *```bash\n([^]*?)^ *```/gm)].map((m) => m[1]);

test("AGENTES-NO-LINUX: PT e EN têm o mesmo número de títulos, mesmos blocos de comando e links entre si", () => {
  const pt = read("docs/AGENTES-NO-LINUX.md");
  const en = read("docs/AGENTES-NO-LINUX.en.md");
  assert.equal(count(en, /^#+ /gm), count(pt, /^#+ /gm));
  assert.ok(blocks(pt).length >= 8, "blocos de comando esperados no guia");
  assert.deepEqual(blocks(en), blocks(pt));
  assert.ok(pt.includes("(./AGENTES-NO-LINUX.en.md)") && en.includes("(./AGENTES-NO-LINUX.md)"), "um leva ao outro");
});

test("AGENTES-NO-LINUX: comandos ~/termpad/termpad existem no CLI e notas em inglês apontam para a versão EN", () => {
  const scripts = JSON.parse(read("package.json")).scripts as Record<string, string>;
  for (const path of ["docs/AGENTES-NO-LINUX.md", "docs/AGENTES-NO-LINUX.en.md"]) {
    for (const [, cmd] of read(path).matchAll(/~\/termpad\/termpad ([a-z]+(?::[a-z]+)?)/g)) {
      assert.ok(resolveCommand(cmd!, scripts) !== null, `${path} cita comando inexistente: ${cmd}`);
    }
  }
  assert.ok(read("docs/NOTAS-2.5.0.md").includes("(./AGENTES-NO-LINUX.md)"));
  assert.ok(read("docs/NOTAS-2.5.0.en.md").includes("(./AGENTES-NO-LINUX.en.md)"));
  // Explica o que o agy avisa sozinho (OSC 7501) e o que depende do hook (PreToolUse / cartão de aprovação).
  assert.match(read("docs/AGENTES-NO-LINUX.md"), /OSC 7501.*PreToolUse/s);
  assert.match(read("docs/AGENTES-NO-LINUX.en.md"), /OSC 7501.*PreToolUse/s);
});
