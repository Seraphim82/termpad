/**
 * Os PDFs de docs/ são gerados de docs/src/*.html (sh docs/build-pdfs.sh). Este teste impede
 * que a versão do projeto avance sem atualizar os documentos (aconteceu da v1.2.1 para a v1.3.0).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const version = JSON.parse(read("package.json")).version as string;

for (const name of ["guia-completo", "manual-tecnico"]) {
  test(`docs/src/${name}.html cita a versão atual (v${version}) e não cita versões antigas`, () => {
    const html = read(`docs/src/${name}.html`);
    assert.ok(html.includes(`v${version}`), `atualize docs/src/${name}.html para v${version}`);
    const others = [...html.matchAll(/v(\d+\.\d+\.\d+)/g)].map((m) => m[1]).filter((v) => v !== version);
    assert.deepEqual(others, []);
    assert.doesNotMatch(html, /<script/i, "documento estático, sem scripts");
  });

  // Durante `sh docs/build-pdfs.sh` os PDFs ainda vão ser gerados: o script roda a suíte só para
  // contar os testes e marca este caso como pulado (ele continua contando no total).
  test(`docs/termpad-${name}.pdf foi gerado para a v${version}`, { skip: process.env.TERMPAD_BUILDING_PDFS === "1" }, () => {
    const pdf = readFileSync(new URL(`../docs/termpad-${name}.pdf`, import.meta.url)).toString("latin1");
    // O Chrome grava o <title> como /Title <FEFF…> (UTF-16BE em hexadecimal).
    const hex = /\/Title\s*<FEFF([0-9A-Fa-f]+)>/.exec(pdf)?.[1];
    assert.ok(hex, "PDF sem /Title");
    const title = Buffer.from(hex!, "hex").swap16().toString("utf16le");
    assert.ok(title.includes(`v${version}`), `PDF desatualizado ("${title}"): rode sh docs/build-pdfs.sh`);
  });
}
