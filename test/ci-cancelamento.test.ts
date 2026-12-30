/** Envio novo cancela só a checagem antiga do mesmo PR (roteiro 2.6, item 8). */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

for (const name of ["ci", "instalador"]) {
  test(`${name}.yml: só PR cancela execução anterior; main e tag nunca`, () => {
    const flow = readFileSync(new URL(`../.github/workflows/${name}.yml`, import.meta.url), "utf8");
    assert.match(flow, /^concurrency:\n  group: \$\{\{ github\.workflow \}\}-\$\{\{ github\.event\.pull_request\.number \|\| github\.run_id \}\}\n  cancel-in-progress: \$\{\{ github\.event_name == 'pull_request' \}\}$/m);
  });
}
