/**
 * `npm run verify` é o "make check" completo do projeto e a CI roda exatamente ele,
 * incluindo o build do app iOS (antes a CI não compilava o app).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";

const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { scripts: Record<string, string> };
const ci = readFileSync(new URL("../.github/workflows/ci.yml", import.meta.url), "utf8");

test("npm run verify encadeia check, e2e, Swift em 3 fusos e build do iOS", () => {
  const verify = pkg.scripts.verify ?? "";
  for (const step of ["npm run check", "npm run e2e", "npm run test:swift-tz", "npm run ios:build"]) {
    assert.ok(verify.includes(step), `verify precisa de: ${step}`);
  }
  for (const tz of ["UTC", "Asia/Tokyo", "America/Sao_Paulo"]) {
    assert.ok((pkg.scripts["test:swift-tz"] ?? "").includes(`TZ=${tz}`), tz);
  }
  assert.match(pkg.scripts["ios:build"] ?? "", /xcodebuild .*-sdk iphonesimulator.*CODE_SIGNING_ALLOWED=NO.*build/);
});

test("a CI roda npm ci + npm run verify (o mesmo comando que o dono roda no Mac)", () => {
  assert.match(ci, /runs-on: macos-latest/);
  assert.match(ci, /- run: npm ci/);
  assert.match(ci, /- run: npm run verify/);
});

test("a checagem de sintaxe cobre todos os .js de public/, inclusive os novos", () => {
  assert.match(pkg.scripts.check ?? "", /npm run check:js/);
  // Um arquivo por vez: `node --check a.js b.js` só confere o primeiro.
  assert.match(pkg.scripts["check:js"] ?? "", /^for f in public\/\*\.js; do node --check "\$f" \|\| exit 1; done$/);
  const nested = (readdirSync(new URL("../public", import.meta.url), { recursive: true }) as string[])
    .filter((f) => f.endsWith(".js") && f.includes("/"));
  assert.deepEqual(nested, [], "arquivo .js em subpasta ficaria fora da checagem");
});
