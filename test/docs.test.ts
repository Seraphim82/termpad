/**
 * Os PDFs de docs/ são gerados de docs/src/*.html (sh docs/build-pdfs.sh). Este teste impede
 * que a versão do projeto avance sem atualizar os documentos (aconteceu da v1.2.1 para a v1.3.0).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const DOCS = ["guia-completo", "manual-tecnico", "guia-completo.en", "manual-tecnico.en"];
const version = JSON.parse(read("package.json")).version as string;

for (const name of DOCS) {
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

// Link clicável para o instalador nos PDFs (clientes e devs): só endereços do próprio projeto no GitHub.
const INSTALL_LINK = "https://github.com/Seraphim82/termpad#in%C3%ADcio-r%C3%A1pido";
const INSTALL_LINK_EN = "https://github.com/Seraphim82/termpad/blob/main/README.en.md#quick-start";
const installLink = (name: string) => (name.endsWith(".en") ? INSTALL_LINK_EN : INSTALL_LINK);
const readme = read("README.md");

test("README tem a seção Início rápido com o comando de 1 linha (destino do link dos PDFs)", () => {
  assert.match(readme, /^## Início rápido$/m, "o link dos PDFs aponta para #início-rápido");
  assert.ok(readme.includes("curl -fsSL https://raw.githubusercontent.com/Seraphim82/termpad/main/install.sh | bash"));
});

for (const name of DOCS) {
  test(`docs/src/${name}.html tem link para o instalador e só links https do projeto`, () => {
    const html = read(`docs/src/${name}.html`);
    const hrefs = [...html.matchAll(/<a\s[^>]*href="([^"]*)"/g)].map((m) => m[1]);
    assert.ok(hrefs.includes(installLink(name)), "link para o Início rápido (instalador)");
    for (const h of hrefs) assert.match(h, /^https:\/\/github\.com\/Seraphim82\/termpad(?:[/#]|$)/, `link fora do projeto: ${h}`);
  });

  test(`docs/termpad-${name}.pdf tem o link clicável do instalador`, { skip: process.env.TERMPAD_BUILDING_PDFS === "1" }, () => {
    const pdf = readFileSync(new URL(`../docs/termpad-${name}.pdf`, import.meta.url)).toString("latin1");
    const uris = [...pdf.matchAll(/\/URI\s*\(([^)]*)\)/g)].map((m) => m[1]);
    assert.ok(uris.some((u) => u.startsWith(name.endsWith(".en") ? INSTALL_LINK_EN : "https://github.com/Seraphim82/termpad#in")), `PDF sem link do instalador (${uris.join(", ")})`);
  });
}

// O guia de clientes não pode prometer coisa só do app nativo como se valesse para o ícone (PWA).
test("guia-completo: Keychain, versão em Ajuda e renovação de 7 dias aparecem como recursos do app nativo", () => {
  const html = read("docs/src/guia-completo.html");
  const paras = [...html.matchAll(/<div class="card[^"]*">([\s\S]*?)<\/div>/g)].map((m) => m[1]);
  for (const p of paras) {
    const nativeOnly = /\bKeychain\b(?!s)|aparece em <b>Ajuda<\/b>|Reinstalar agora/.test(p);
    if (nativeOnly) assert.match(p, /app nativo|App Nativo/i, `recurso só do app nativo sem dizer isso: ${p.replace(/<[^>]+>/g, "").slice(0, 120)}`);
  }
  assert.doesNotMatch(html, /Tokens no iPad ficam criptografados no Keychain/);
  assert.match(html, /Modo 1 · Recomendado/, "o ícone da Tela de Início é o caminho principal");
});

test("PDFs em inglês: mesma estrutura, comandos e rotas dos em português", () => {
  assert.match(read("README.en.md"), /^## Quick start$/m, "destino do link dos PDFs em inglês");
  for (const name of ["guia-completo", "manual-tecnico"]) {
    const pt = read(`docs/src/${name}.html`), en = read(`docs/src/${name}.en.html`);
    assert.match(en, /<html lang="en">/);
    for (const re of [/<section /g, /<h2/g, /<h3/g, /<tr>/g, /<li>/g, /class="card/g]) assert.equal([...en.matchAll(re)].length, [...pt.matchAll(re)].length, `${name}: ${re}`);
    const cells = (s: string) => [...s.matchAll(/<tr><td>((?:<code>[^<]+<\/code>(?: · )?)+)<\/td>/g)].map((m) => m[1]);
    assert.deepEqual(cells(en), cells(pt), name);
  }
});

// Guia do Linux (item 10): o que ele manda colar precisa existir.
test("INSTALL-LINUX.md: comando do instalador igual ao README, scripts npm existentes e links entre os guias", () => {
  const guide = read("INSTALL-LINUX.md");
  const oneLiner = "curl -fsSL https://raw.githubusercontent.com/Seraphim82/termpad/main/install-linux.sh | bash";
  for (const text of [guide, readme, read("install-linux.sh")]) assert.ok(text.includes(oneLiner));
  const scripts = JSON.parse(read("package.json")).scripts as Record<string, string>;
  const cited = [...guide.matchAll(/npm run ([\w:-]+)/g)].map((m) => m[1]!);
  assert.ok(cited.length > 5);
  for (const name of cited) assert.ok(scripts[name], `npm run ${name} não existe`);
  assert.ok(readme.includes("(./INSTALL-LINUX.md)") && read("INSTALL.md").includes("(./INSTALL-LINUX.md)"));
  assert.ok(read("install-linux.sh").includes(".local/share}/termpad-node"), "pasta do Node citada no guia");
});
