/** Regras da montagem do instalador no GitHub que não podem se perder numa edição. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const path = (p: string) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const flow = readFileSync(path(".github/workflows/instalador.yml"), "utf8");
const job = (name: string) => new RegExp(`^  ${name}:\\n([^]*?)(?=^  [a-z-]+:\\n|(?![^]))`, "m").exec(flow)?.[1] ?? "";

test("teste de instalação real: recusa rodar fora do GitHub, antes de tocar em qualquer coisa", () => {
  const { GITHUB_ACTIONS: _, ...env } = process.env;
  const r = spawnSync("/bin/bash", [path("instalador/testar.sh"), "/nao-existe"], { encoding: "utf8", env: { ...env, HOME: "/nao-existe" } });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /só roda no GitHub Actions/);
  assert.equal(r.stdout, "");
});

test("workflow: Linux montado no Ubuntu 22.04, versão só em rascunho e só num tag", () => {
  assert.match(job("montar-linux"), /os: \[ubuntu-22\.04, ubuntu-22\.04-arm\]/);
  const draft = job("rascunho");
  assert.match(draft, /if: startsWith\(github\.ref, 'refs\/tags\/v'\)/);
  assert.match(draft, /needs: \[testar-linux, testar-mac\]/);
  assert.match(draft, /gh release create "\$TAG" --draft /);
  assert.doesNotMatch(flow, /--draft=false|gh release edit/);
});

test("workflow: só o rascunho pode escrever no repositório", () => {
  assert.match(flow, /^permissions:\n  contents: read$/m);
  assert.equal([...flow.matchAll(/: write/g)].length, 1);
  assert.match(job("rascunho"), /contents: write/);
  assert.doesNotMatch(flow, /pull_request_target|secrets\./);
});
