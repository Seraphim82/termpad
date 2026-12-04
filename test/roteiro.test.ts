/** O roteiro de teste para terceiros tem que bater com o app de verdade (botões, mensagens, caminho até a tela). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
// @ts-ignore: módulo JS do navegador, testado direto no Node.
import { parseAccessInput } from "../public/keys.js";

const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
const roteiro = read("../docs/ROTEIRO-DE-TESTE.md");
const app = read("../public/app.js");
const html = read("../public/index.html");

function row(id: string): string {
  const line = roteiro.split("\n").find((l) => l.startsWith(`| ${id} |`));
  assert.ok(line, `linha ${id} no roteiro`);
  return line;
}

test("S5 (limite de tentativas): caminho até a tela de acesso que existe no termpad web", () => {
  const s5 = row("S5");
  // Já conectado, o termpad web não mostra a tela de acesso: a aba privada do Safari começa sem acesso salvo.
  assert.match(s5, /aba privada/i);
  assert.match(s5, /espere 1 minuto/i, "o bloqueio vale para o iPad inteiro por 1 minuto");

  // O código de exemplo tem que ser tratado como código (vai para /api/pair, que tem limite), não como token.
  const code = /`([A-Za-z0-9_-]+)`/.exec(s5)?.[1] ?? "";
  assert.deepEqual(parseAccessInput(code), { kind: "code", code });

  // Botão citado = botão real do formulário de acesso.
  const button = /toque em \*\*([^*]+)\*\*/.exec(s5)?.[1] ?? "";
  assert.match(html, new RegExp(`<form id="login"[\\s\\S]*?<button type="submit">${button}</button>`));

  // Mensagens esperadas = mensagens reais do app.
  for (const msg of ["Código recusado: já foi usado ou passou dos 3 minutos", "Muitas tentativas erradas. Espere 1 minuto"]) {
    assert.ok(s5.includes(msg), `roteiro cita: ${msg}`);
    assert.ok(app.includes(msg), `app mostra: ${msg}`);
  }
});
