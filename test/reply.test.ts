/** Item 2, fase D: responder na aba a agentes sem integração — regra pura (public/reply.js) e garantias da tela. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
// @ts-ignore: módulo JS do navegador, testado direto no Node.
import { REPLY_KEYS, REPLY_LINES, REPLY_SETTLE_MS, replyBlock, replyKey, replyNote, replySnippet } from "../public/reply.js";
// @ts-ignore: módulo JS do navegador, testado direto no Node.
import { PALETTE_ACTIONS } from "../public/palette.js";
import { ROUTES } from "../src/static.ts";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const app = read("public/app.js");
const html = read("public/index.html");
const section = app.slice(app.indexOf("// === Responder na aba (item 2, fase D) ==="), app.indexOf("// === fim do responder na aba ==="));

/** Tela falsa: "+" no começo = continuação da linha anterior. */
const screen = (lines: string[], baseY = 0) => ({
  baseY,
  getLine: (y: number) => {
    const l = lines[y];
    if (l === undefined) return undefined;
    const isWrapped = l.startsWith("+");
    return { isWrapped, translateToString: () => (isWrapped ? l.slice(1) : l) };
  },
});
const ok = { connected: true, approval: false, shown: "Aplicar? (Y)es/(N)o", current: "Aplicar? (Y)es/(N)o", quietSince: 0, now: REPLY_SETTLE_MS };

test("trecho: fim da tela atual, junta linha quebrada e ignora o vazio de baixo", () => {
  assert.equal(replySnippet(screen(["", "Editar src/muito", "+longo.ts?", "(Y)es/(N)o [Yes]: ", "", ""]), 6), "Editar src/muitolongo.ts?\n(Y)es/(N)o [Yes]:");
  // Histórico rolado fica de fora: só a tela de agora.
  assert.equal(replySnippet(screen(["pergunta velha? y/n", "nova? y/n"], 1), 1), "nova? y/n");
  const many = Array.from({ length: 40 }, (_, i) => `linha ${i}`);
  const got = replySnippet(screen(many), 40).split("\n");
  assert.equal(got.length, REPLY_LINES);
  assert.equal(got.at(-1), "linha 39");
  assert.equal(replySnippet(screen(["", ""]), 2), "");
});

test("trecho: caractere que inverte ou esconde texto aparece, não engana", () => {
  assert.equal(replySnippet(screen(["apagar \u202egpj.exe\u200b?"]), 1), "apagar ⟨U+202E⟩gpj.exe⟨U+200B⟩?");
  assert.equal(replySnippet(screen(["ação ✓ 日本"]), 1), "ação ✓ 日本");
});

test("só teclas da lista, uma por toque; o Enter vai sempre sozinho", () => {
  assert.deepEqual(Object.keys(REPLY_KEYS).sort(), ["1", "2", "3", "down", "enter", "esc", "n", "up", "y"]);
  for (const [name, key] of Object.entries(REPLY_KEYS) as [string, string][]) {
    assert.equal(key.includes("\r") || key.includes("\n"), name === "enter", name);
    assert.ok(key.length === 1 || /^\x1b\[[AB]$/.test(key), name);
  }
  assert.equal(replyKey("y"), "y");
  assert.equal(replyKey("enter"), "\r");
  for (const bad of ["a", "yes", "y\r", "", "toString", "__proto__", undefined, null, 1]) assert.equal(replyKey(bad), null, String(bad));
  const inHtml = [...html.matchAll(/data-reply="([^"]+)"/g)].map((m) => m[1]).sort();
  assert.deepEqual(inHtml, Object.keys(REPLY_KEYS).sort(), "todo botão tem tecla e vice-versa");
});

test("trava: sem conexão, com cartão, tela vazia, trocada ou ainda mudando, nada vai", () => {
  assert.equal(replyBlock(ok), "");
  assert.equal(replyBlock({ ...ok, connected: false }), "offline");
  assert.equal(replyBlock({ ...ok, approval: true }), "approval");
  assert.equal(replyBlock({ ...ok, shown: "", current: " \n" }), "empty");
  assert.equal(replyBlock({ ...ok, current: "Apagar tudo? (Y)es/(N)o" }), "changed");
  assert.equal(replyBlock({ ...ok, now: REPLY_SETTLE_MS - 1 }), "moving");
  for (const b of ["", "offline", "approval", "empty", "changed", "moving"]) assert.ok(replyNote(b).length > 10, b);
});

test("tela: confere de novo no toque, um só envio, preso à aba do painel, sem innerHTML", () => {
  assert.ok(section.length > 1000);
  assert.ok(!section.includes("innerHTML"));
  assert.equal(section.match(/\bsend\(/g)?.length, 1, "um só envio ao terminal");
  assert.match(section, /tab !== activeTab \|\| tab\.closing \|\| replyCheck\(tab\)\.block !== ""\) return renderReply\(\);[\s\S]{0,80}send\(tab, \{ t: "i", d: key \}\);\s*replyState\.quietSince = Date\.now\(\);/);
  assert.match(section, /tab !== activeTab \|\| tab\.closing \|\| !tabs\.includes\(tab\)\) return closeReply\(\);/);
  assert.equal(app.match(/pressReply\(/g)?.length, 2, "só o toque nos botões responde");
});

test("botão 💬, paleta, rota com versão e espaço para o cartão de aprovação", () => {
  assert.match(html, /<button data-key="reply"[^>]*>💬<\/button>/);
  assert.ok(PALETTE_ACTIONS.some((a: any) => a.id === "action:reply"));
  assert.match(app, /case "action:reply": openReply\(\); break;/);
  assert.equal(ROUTES["/reply.js"]?.template, true, "o import de blocks.js leva a versão");
  assert.match(read("public/style.css"), /body\.approval-open :is\([^)]*#reply/);
});
