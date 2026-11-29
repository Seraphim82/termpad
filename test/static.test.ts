import { test } from "node:test";
import assert from "node:assert/strict";
import { applyVersion, assetVersion, resolveRoute } from "../src/static.ts";

test("resolveRoute ignora a query de versão", () => {
  assert.equal(resolveRoute("/app.js?v=abc"), resolveRoute("/app.js"));
  assert.equal(resolveRoute("/nada.js?v=1"), undefined);
});

test("assetVersion é estável e curta", () => {
  const v = assetVersion();
  assert.match(v, /^[a-z0-9]+$/);
  assert.equal(assetVersion(), v);
});

test("applyVersion troca todas as ocorrências", () => {
  assert.equal(applyVersion("a?v=__VERSION__ b?v=__VERSION__", "x1"), "a?v=x1 b?v=x1");
});
