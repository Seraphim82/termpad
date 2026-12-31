/**
 * Protege comandos `~/termpad/termpad <cmd>`, botões do app nativo nos guias e as notas da 2.5.0.
 * Garante que nenhum guia cite subcomando inexistente no CLI do pacote ou botão antigo do app.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolveCommand } from "../src/cli.ts";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const scripts = JSON.parse(read("package.json")).scripts as Record<string, string>;
const BUILTIN_CLI = new Set(["help", "ajuda", "version", "link"]);

const GUIDES = [
  "README.md",
  "README.en.md",
  "INSTALL.md",
  "INSTALL.en.md",
  "INSTALL-LINUX.md",
  "INSTALL-LINUX.en.md",
  "docs/ROTEIRO-DE-TESTE.md",
  "docs/ROTEIRO-DE-TESTE.en.md",
];

test("todo comando ~/termpad/termpad <cmd> citado nos guias existe em src/cli.ts", () => {
  let total = 0;
  for (const path of GUIDES) {
    const text = read(path);
    for (const [, cmd] of text.matchAll(/~\/termpad\/termpad ([a-z]+(?::[a-z]+)?)/g)) {
      total++;
      const ok = BUILTIN_CLI.has(cmd!) || resolveCommand(cmd!, scripts) !== null;
      assert.ok(ok, `${path} cita comando inexistente no pacote: ~/termpad/termpad ${cmd}`);
    }
  }
  assert.ok(total >= 20, `esperava ao menos 20 citações de ~/termpad/termpad, achei ${total}`);
});

test("botão de escanear QR no app nativo bate entre ContentView.swift e os guias", () => {
  const swift = read("ios/Termpad/ContentView.swift");
  const label = /Label\("([^"]*QR Code[^"]*)", systemImage: "qrcode\.viewfinder"\)/.exec(swift)?.[1];
  assert.ok(label, "botão de QR não encontrado em ContentView.swift");
  for (const path of ["INSTALL.md", "INSTALL.en.md", "docs/ROTEIRO-DE-TESTE.md", "docs/ROTEIRO-DE-TESTE.en.md"]) {
    assert.ok(read(path).includes(`**${label}**`), `${path} deve citar o botão real do app: **${label}**`);
  }
});

test("notas da 2.5.0 existem em PT e EN, ligam uma na outra e têm os mesmos títulos", () => {
  const pt = read("docs/NOTAS-2.5.0.md");
  const en = read("docs/NOTAS-2.5.0.en.md");
  assert.ok(pt.includes("(./NOTAS-2.5.0.en.md)") && en.includes("(./NOTAS-2.5.0.md)"));
  assert.equal([...pt.matchAll(/^#+ /gm)].length, [...en.matchAll(/^#+ /gm)].length);
  const anchor = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, "").trim().replace(/\s/g, "-");
  for (const text of [pt, en]) {
    const titles = [...text.matchAll(/^#+ (.+)$/gm)].map((m) => anchor(m[1]!));
    for (const [, link] of text.matchAll(/\]\((#[^)]+)\)/g)) {
      assert.ok(titles.includes(link!.slice(1)), `âncora inexistente nas notas: ${link}`);
    }
  }
});

test("notas da 2.6.0 existem em PT e EN, com os mesmos títulos e itens", () => {
  const pt = read("docs/NOTAS-2.6.0.md");
  const en = read("docs/NOTAS-2.6.0.en.md");
  assert.ok(pt.includes("(./NOTAS-2.6.0.en.md)") && en.includes("(./NOTAS-2.6.0.md)"));
  for (const mark of [/^#+ /gm, /^- \*\*/gm, /^\d\. /gm]) assert.equal([...pt.matchAll(mark)].length, [...en.matchAll(mark)].length);
});

test("notas da 3.0.0 existem em PT e EN, com os mesmos títulos e itens, e apontam para guias que existem", () => {
  const pt = read("docs/NOTAS-3.0.0.md");
  const en = read("docs/NOTAS-3.0.0.en.md");
  assert.ok(pt.includes("(./NOTAS-3.0.0.en.md)") && en.includes("(./NOTAS-3.0.0.md)"));
  assert.ok(pt.includes("(../INSTALL-WINDOWS.md)") && en.includes("(../INSTALL-WINDOWS.en.md)"));
  assert.ok(read("INSTALL-WINDOWS.md") && read("INSTALL-WINDOWS.en.md"));
  for (const mark of [/^#+ /gm, /^- \*\*/gm, /^\d\. /gm]) assert.equal([...pt.matchAll(mark)].length, [...en.matchAll(mark)].length);
});

test("notas da 3.1.0 em PT e EN têm os mesmos títulos e itens", () => {
  const pt = read("docs/NOTAS-3.1.0.md");
  const en = read("docs/NOTAS-3.1.0.en.md");
  assert.ok(pt.includes("(./NOTAS-3.1.0.en.md)") && en.includes("(./NOTAS-3.1.0.md)"));
  assert.doesNotMatch(pt + en, /rascunho|draft/i);
  for (const mark of [/^#+ /gm, /^- /gm]) assert.equal([...pt.matchAll(mark)].length, [...en.matchAll(mark)].length);
});

test("notas da 3.2.0 em PT e EN têm os mesmos títulos e itens", () => {
  const pt = read("docs/NOTAS-3.2.0.md");
  const en = read("docs/NOTAS-3.2.0.en.md");
  assert.ok(pt.includes("(./NOTAS-3.2.0.en.md)") && en.includes("(./NOTAS-3.2.0.md)"));
  for (const mark of [/^#+ /gm, /^- /gm]) assert.equal([...pt.matchAll(mark)].length, [...en.matchAll(mark)].length);
});

test("versão igual no pacote, no app do iPad e nos guias em PDF, com notas próprias", () => {
  const { version } = JSON.parse(read("package.json")) as { version: string };
  const lock = JSON.parse(read("package-lock.json"));
  assert.deepEqual([lock.version, lock.packages[""].version], [version, version]);
  assert.match(read("ios/Termpad/Info.plist"), new RegExp(`<key>CFBundleShortVersionString</key>\\s*<string>${version.replaceAll(".", "\\.")}</string>`));
  assert.ok(read(`docs/NOTAS-${version}.md`) && read(`docs/NOTAS-${version}.en.md`));
  for (const name of ["guia-completo", "guia-completo.en", "manual-tecnico", "manual-tecnico.en"]) {
    const found = new Set([...read(`docs/src/${name}.html`).matchAll(/v(\d+\.\d+\.\d+)/g)].map((m) => m[1]));
    assert.deepEqual([...found], [version], name);
  }
});
