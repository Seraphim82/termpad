/** README e guias existem em português e inglês, com os mesmos comandos e sem link quebrado. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

const url = (p: string) => new URL(`../${p}`, import.meta.url);
const read = (p: string) => readFileSync(url(p), "utf8");
const count = (s: string, re: RegExp) => [...s.matchAll(re)].length;
const blocks = (s: string) => [...s.matchAll(/^ *```bash\n([^]*?)^ *```/gm)].map((m) => m[1]);
const firstCells = (s: string) => [...s.matchAll(/^\| (`[^|]+`) \|/gm)].map((m) => m[1]);
/** Como o GitHub cria a âncora de um título. */
const anchor = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, "").trim().replace(/\s/g, "-");

for (const name of ["README", "INSTALL", "INSTALL-LINUX"]) {
  const pt = read(`${name}.md`), en = read(`${name}.en.md`);

  test(`${name}: os dois idiomas têm os mesmos títulos, comandos e tabelas`, () => {
    assert.equal(count(en, /^#+ /gm), count(pt, /^#+ /gm));
    assert.deepEqual(blocks(en), blocks(pt));
    assert.deepEqual(firstCells(en), firstCells(pt));
    assert.ok(pt.includes(`./${name}.en.md`) && en.includes(`./${name}.md`), "um leva ao outro");
  });

  test(`${name}: os links para arquivos e seções do projeto existem`, () => {
    for (const text of [pt, en]) {
      const titles = [...text.matchAll(/^#+ (.+)$/gm)].map((m) => anchor(m[1]!));
      for (const [, link] of text.matchAll(/\]\((\.\/[^)#]+|#[^)]+)\)/g)) {
        if (link!.startsWith("#")) assert.ok(titles.includes(link!.slice(1)), `seção ${link}`);
        else assert.ok(existsSync(url(link!)), `arquivo ${link}`);
      }
    }
  });
}
