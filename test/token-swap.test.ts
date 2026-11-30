/**
 * Regressão: ao escanear um QR com token novo, o app nativo troca só o #t= da URL.
 * O WKWebView não recarrega a página (navegação de âncora) e o cliente seguia com o
 * token antigo — só voltava a conectar depois de apagar o servidor salvo.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
// @ts-ignore: módulo JS do navegador.
import { hashTokenChange } from "../public/keys.js";

test("hashTokenChange detecta token novo no #t= e ignora o resto", () => {
  assert.equal(hashTokenChange("#t=novo123", "velho456"), "novo123");
  assert.equal(hashTokenChange("#t=novo123", null), "novo123");
  assert.equal(hashTokenChange("#t=igual", "igual"), null, "mesmo token não recarrega");
  assert.equal(hashTokenChange("", "velho"), null, "hash vazio (depois de limpar o #t=) não troca");
  assert.equal(hashTokenChange("#outra=coisa", "velho"), null);
  assert.equal(hashTokenChange("#t=", "velho"), null, "token vazio é ignorado");
  assert.equal(hashTokenChange("#t=%20%20", "velho"), null, "só espaços é ignorado");
});

test("app.js troca o token ao mudar o #t= sem recarregar a página (hashchange)", () => {
  const app = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
  const i = app.indexOf('addEventListener("hashchange"');
  assert.ok(i > 0, "precisa ouvir hashchange");
  const handler = app.slice(i, i + 700);
  assert.match(handler, /hashTokenChange\(location\.hash, token\)/);
  assert.match(handler, /store\.set\(STORE\.token/, "salva o token novo");
  assert.match(handler, /history\.replaceState/, "tira o token da barra de endereço");
  assert.match(handler, /location\.reload\(\)/, "recarrega para reconectar todas as abas com o token novo");
});
