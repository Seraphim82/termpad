/**
 * Arquivos e editor (TermPad 2.0, item 4): lógica pura do cliente (public/files.js) e a ligação no app.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ROUTES } from "../src/static.ts";
import {
  apiPath,
  detectEol,
  displayPath,
  filesErrorMessage,
  findFileRefs,
  formatSize,
  joinPath,
  lineAt,
  lineOffset,
  parentPath,
  saveWarningMessage,
  // @ts-ignore: módulo JS do navegador, testado direto no Node.
} from "../public/files.js";
// @ts-ignore: módulo JS do navegador, testado direto no Node.
import { composerText } from "../public/paste.js";

const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
const refs = (s: string) => findFileRefs(s).map((r: { path: string; line: number; col: number | null }) => [r.path, r.line, r.col]);

test("findFileRefs: reconhece erros de compilador, grep -n, stack traces e caminhos com ~ e /", () => {
  assert.deepEqual(refs("src/a.ts:12: error TS2322"), [["src/a.ts", 12, null]]);
  assert.deepEqual(refs("  ./x.py:3:5 boom"), [["./x.py", 3, 5]]);
  assert.deepEqual(refs("    at run (/Users/eu/p/app.js:10:3)"), [["/Users/eu/p/app.js", 10, 3]]);
  assert.deepEqual(refs("README.md:7:texto achado pelo grep"), [["README.md", 7, null]]);
  assert.deepEqual(refs("~/proj/q.rs:1"), [["~/proj/q.rs", 1, null]]);
  assert.deepEqual(refs("../lib/util.go:44:2: x"), [["../lib/util.go", 44, 2]]);
  assert.deepEqual(refs("a.ts:1 e b/c.ts:2"), [["a.ts", 1, null], ["b/c.ts", 2, null]]);
});

test("findFileRefs: posições batem com o texto (viram colunas do link no terminal)", () => {
  const line = "erro em (src/foo.test.ts:99:1) aqui";
  const [r] = findFileRefs(line);
  assert.equal(line.slice(r.start, r.end), "src/foo.test.ts:99:1");
  assert.equal(r.text, "src/foo.test.ts:99:1");
});

test("findFileRefs: hora, IP:porta, host:porta, versão, URL e linha 0 não viram link", () => {
  for (const s of [
    "12:30 hora",
    "10.0.0.1:8080",
    "localhost:3000",
    "v1.2.3:4",
    "1.2.3:4",
    "http://localhost:3000/x.js:4",
    "https://site.com/a/b.js:10",
    "a.ts:0",
    "sem nada aqui",
    "",
  ]) {
    assert.deepEqual(refs(s), [], s);
  }
});

test("detectEol: LF, CRLF, misturado (inclusive CR sozinho) e sem quebra", () => {
  assert.equal(detectEol("a\nb\n"), "lf");
  assert.equal(detectEol("a\r\nb\r\n"), "crlf");
  assert.equal(detectEol("a\r\nb\n"), "mixed");
  assert.equal(detectEol("a\rb"), "mixed");
  assert.equal(detectEol("abc"), "none");
});

test("ida e volta pelo editor: arquivo CRLF continua CRLF, sem mexer fica byte a byte, LF continua LF", () => {
  const crlf = "linha 1\r\nlinha 2\r\n";
  const shown = crlf.replace(/\r\n?/g, "\n"); // o que o textarea mostra
  assert.equal(composerText(crlf, shown), crlf);
  assert.equal(composerText(crlf, `${shown}linha 3\n`), "linha 1\r\nlinha 2\r\nlinha 3\r\n");
  assert.equal(composerText("a\nb", "a\nb\nc"), "a\nb\nc");
  const semFim = "sem quebra no fim 🚀\tcom tab";
  assert.equal(composerText(semFim, semFim), semFim);
});

test("lineOffset/lineAt: vão para a linha certa e voltam; linha além do fim vai para o fim", () => {
  const t = "um\ndois\ntrês\n";
  assert.equal(lineOffset(t, 1), 0);
  assert.equal(lineOffset(t, 2), 3);
  assert.equal(lineOffset(t, 3), 8);
  assert.equal(lineOffset(t, 99), t.length);
  assert.equal(lineAt(t, 0), 1);
  assert.equal(lineAt(t, 4), 2);
  assert.equal(lineAt(t, lineOffset(t, 3)), 3);
});

test("caminhos: pasta de cima, junção e exibição com ~ (a API sempre recebe ~/ e nunca relativo à aba)", () => {
  assert.equal(parentPath("a/b/c.txt"), "a/b");
  assert.equal(parentPath("a"), "");
  assert.equal(parentPath(""), "");
  assert.equal(joinPath("", "x"), "x");
  assert.equal(joinPath("a/b/", "x"), "a/b/x");
  assert.equal(displayPath(""), "~");
  assert.equal(displayPath("src/a.ts"), "~/src/a.ts");
  assert.equal(apiPath("src/a.ts"), "~/src/a.ts");
  assert.equal(apiPath(""), "~");
});

test("formatSize e mensagens: erro conhecido vira frase; desconhecido não ecoa texto do servidor", () => {
  assert.equal(formatSize(10), "10 B");
  assert.equal(formatSize(2048), "2 KB");
  assert.equal(formatSize(1536), "1.5 KB");
  assert.equal(formatSize(3 * 1024 * 1024), "3 MB");
  assert.match(filesErrorMessage(409, "changed"), /mudou por fora/);
  assert.match(filesErrorMessage(415, "not_text"), /binário/);
  assert.match(filesErrorMessage(403, "forbidden_path"), /protegido/);
  assert.match(filesErrorMessage(500, "backup_failed"), /nada foi gravado/);
  assert.equal(filesErrorMessage(500, "<img src=x onerror=alert(1)>"), "Falha (500). Nada foi gravado.");
  assert.equal(saveWarningMessage([]), "");
  assert.match(saveWarningMessage(["changed_after"]), /logo depois/);
  assert.match(saveWarningMessage(["concurrent_write", "changed_after"]), /backup/);
});

test("app: files.js servido pela lista fechada; botão na barra; link arquivo:linha registrado", () => {
  assert.ok(Object.hasOwn(ROUTES, "/files.js"));
  assert.match(ROUTES["/files.js"].type, /javascript/);
  const html = read("../public/index.html");
  const app = read("../public/app.js");
  assert.match(html, /<button data-key="files"[^>]*>/);
  assert.match(html, /<section id="files" hidden/);
  assert.match(app, /from "\.\/files\.js\?v=__VERSION__"/);
  assert.match(app, /term\.registerLinkProvider\(/);
  assert.match(app, /findFileRefs\(line\.translateToString\(true\)\)/);
  assert.match(app, /sessionId: tab\.sessionId/, "relativo usa a pasta da aba que mostrou o link");
});

test("app: editor nunca usa innerHTML nem confirm(); Sobrescrever pede dois toques e usa a versão do aviso", () => {
  const app = read("../public/app.js");
  const start = app.indexOf("// === Arquivos e editor (item 4) ===");
  const end = app.indexOf("// === fim de arquivos e editor ===");
  assert.ok(start > 0 && end > start);
  const block = app.slice(start, end);
  assert.doesNotMatch(block, /innerHTML|outerHTML|insertAdjacentHTML|confirm\(|alert\(|prompt\(/);
  assert.match(block, /classList\.contains\("armed"\)/);
  assert.match(block, /void saveFile\(v\)/);
  assert.match(block, /composerText\(f\.original, filesTextEl\.value\)/, "preserva CRLF ao salvar");
  assert.match(block, /mixed/, "quebras misturadas abrem só para leitura");
  // Atalhos globais de aba não disparam com o painel aberto.
  assert.match(app, /!composerEl\.hidden \|\| !filesEl\.hidden\) return;/);
});
