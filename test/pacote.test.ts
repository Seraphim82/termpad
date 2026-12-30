/** Pacote pronto do instalador (src/pacote.ts): o que entra, o que fica de fora e a conferência do Node. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { belongsInPackage, belongsInTarget, checkSha256, glibcNeeded, glibcWarning, hostProblem, isAlvo, keepInNodePty, NODE_SHA256, NODE_VERSION, nodeArchive } from "../src/pacote.ts";

const root = fileURLToPath(new URL("..", import.meta.url));

test("pacote: leva o que o servidor usa e deixa de fora iPad, testes, documentos e arquivos pessoais", () => {
  for (const f of ["src/main.ts", "src/git-hooks/pre-commit", "public/index.html", "shell/termpad-blocks.zsh", "package.json", "package-lock.json", "LICENSE"]) {
    assert.ok(belongsInPackage(f), f);
  }
  for (const f of ["ios/Config/Local.xcconfig", "ios/Termpad/ContentView.swift", "test/auth.test.ts", "docs/ROADMAP-2.0.md", ".env", ".claude/settings.local.json", "srcfalso/x", "install.sh"]) {
    assert.ok(!belongsInPackage(f), f);
  }
});

test("pacote: toda pasta que o código abre a partir da raiz do projeto está incluída", () => {
  const tracked = execFileSync("git", ["ls-files"], { cwd: root, encoding: "utf8" }).split("\n");
  for (const folder of ["src/", "public/", "shell/", "projeto/"]) {
    const files = tracked.filter((f) => f.startsWith(folder));
    assert.ok(files.length > 0 && files.every(belongsInPackage), folder);
  }
});

test("pacote: Node oficial, por HTTPS, com versão que o termpad aceita e SHA-256 de cada alvo", () => {
  const [major, minor] = NODE_VERSION.split(".").map(Number) as [number, number];
  assert.ok(major > 23 || (major === 23 && minor >= 6));
  assert.equal(new Set(Object.values(NODE_SHA256)).size, 5);
  for (const alvo of Object.keys(NODE_SHA256)) {
    assert.ok(isAlvo(alvo));
    const n = nodeArchive(alvo);
    assert.equal(n.url, `https://nodejs.org/dist/v${NODE_VERSION}/node-v${NODE_VERSION}-${alvo === "win32-x64" ? "win-x64.zip" : alvo + ".tar.gz"}`);
    assert.match(n.sha256, /^[0-9a-f]{64}$/);
  }
});

test("pacote: download adulterado ou cortado é recusado", () => {
  const data = Buffer.from("node de verdade");
  const good = createHash("sha256").update(data).digest("hex");
  assert.doesNotThrow(() => checkSha256(data, good));
  assert.throws(() => checkSha256(Buffer.from("node de mentira"), good), /não confere/);
  assert.throws(() => checkSha256(data.subarray(0, 5), good), /não confere/);
  assert.throws(() => checkSha256(new Uint8Array(), good), /não confere/);
});

test("pacote: alvo desconhecido não passa", () => {
  for (const a of [undefined, "", "win32-arm64", "darwin", "toString", "__proto__"]) assert.equal(isAlvo(a), false, String(a));
});

test("pacote: do node-pty fica só o binário do alvo", () => {
  assert.ok(keepInNodePty("lib/index.js", "darwin-arm64"));
  assert.ok(keepInNodePty("prebuilds/darwin-arm64/spawn-helper", "darwin-arm64"));
  assert.ok(!keepInNodePty("prebuilds/darwin-x64/pty.node", "darwin-arm64"));
  assert.ok(!keepInNodePty("prebuilds/win32-x64/pty.node", "darwin-arm64"));
  assert.ok(keepInNodePty("build/Release/pty.node", "linux-x64"));
  assert.ok(!keepInNodePty("build/Release/obj.target/pty.o", "linux-x64"));
  assert.ok(!keepInNodePty("prebuilds/darwin-arm64/pty.node", "linux-x64"));
  assert.ok(!keepInNodePty("src/unix/pty.cc", "linux-x64"));
  assert.ok(!keepInNodePty("lib/index.js.map", "linux-x64"));
});

test("pacote: só monta onde dá certo (Linux compila no próprio processador)", () => {
  assert.equal(hostProblem("darwin-x64", "darwin", "arm64"), null);
  assert.equal(hostProblem("linux-x64", "linux", "x64"), null);
  assert.match(hostProblem("linux-arm64", "linux", "x64") ?? "", /arm64/);
  assert.match(hostProblem("linux-x64", "darwin", "x64") ?? "", /Linux/);
  assert.match(hostProblem("darwin-arm64", "linux", "arm64") ?? "", /Mac/);
});

test("pacote: avisa quando o binário do Linux só abriria em sistema novo", () => {
  const bin = (...v: string[]) => Buffer.from(`\0ELF\0${v.map((x) => `GLIBC_${x}`).join("\0")}\0GLIBCXX_3.4.30\0`);
  assert.equal(glibcNeeded(bin("2.4", "2.34", "2.9")), "2.34", "compara número, não texto");
  assert.equal(glibcNeeded(Buffer.from("nada")), null);
  assert.equal(glibcWarning(bin("2.34")), null);
  assert.equal(glibcWarning(bin("2.35")), null);
  assert.match(glibcWarning(bin("2.34", "2.42")) ?? "", /2\.42[^]*Ubuntu 22\.04/);
});

test("pacote: o app do iPad vai só no do Mac, e nunca com a assinatura pessoal", () => {
  assert.ok(belongsInTarget("ios/Termpad/ContentView.swift", "darwin-arm64"));
  assert.ok(belongsInTarget("ios/Config/Local.xcconfig.example", "darwin-x64"));
  assert.ok(!belongsInTarget("ios/Config/Local.xcconfig", "darwin-arm64"));
  assert.ok(!belongsInTarget("ios/Termpad/ContentView.swift", "linux-x64"));
  assert.ok(!belongsInTarget("test/auth.test.ts", "darwin-arm64"));
});

test("pacote: leva o comando termpad", () => {
  assert.ok(belongsInPackage("termpad"));
});
