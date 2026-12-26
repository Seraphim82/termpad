/**
 * Colagem segura (TermPad 2.0, item 1).
 *
 * Aceite do roteiro: script Python de 30 linhas salvo byte a byte; nenhuma linha roda antes de
 * Executar. Aqui: a lógica pura (public/paste.js), o upload real dos bytes e a ligação no app.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { createServer } from "../src/server.ts";
import { ROUTES } from "../src/static.ts";
import { FakePty } from "./helpers.ts";
import {
  PASTE_END,
  PASTE_START,
  analyzePaste,
  composerText,
  hostLabel,
  pasteDecision,
  pasteFileBytes,
  pastePayload,
  pasteWarnings,
  suggestPasteFilename,
  // @ts-ignore: módulo JS do navegador, testado direto no Node.
} from "../public/paste.js";

/** Script Python de 30 linhas em CRLF com aspas, emoji, tab, heredoc e acento. */
function pythonScript30(): string {
  const lines = [
    "#!/usr/bin/env python3",
    "# -*- coding: utf-8 -*-",
    '"""Teste de colagem: aspas \'simples\' e "duplas", emoji 🚀 e acento ção."""',
    "import os",
    "import sys",
    "",
    "def main():",
    "\tnome = 'mundo'  # tab de verdade no começo",
    '\tprint(f"olá, {nome}! 🎉")',
    "\tcaminho = os.path.join('a b', \"c'd\")",
    "\tprint(caminho)",
    "\tdados = {'k': [1, 2, 3], \"x\": None}",
    "\tfor k, v in dados.items():",
    "\t\tprint(k, v)",
    "\tshell = '''",
    "cat <<'EOF' > saida.txt",
    "linha com $HOME e `crase` sem expandir",
    "EOF",
    "'''",
    "\tprint(shell)",
    "\tprint('fim \\\\ barra invertida')",
    "\treturn 0",
    "",
    "",
    "class Coisa:",
    "\tdef __repr__(self):",
    "\t\treturn \"<Coisa 👾>\"",
    "",
    "if __name__ == '__main__':",
    "\tsys.exit(main())",
  ];
  assert.equal(lines.length, 30);
  return lines.join("\r\n") + "\r\n";
}

/** Como o <textarea> do navegador devolve o texto (CRLF/CR viram LF). */
const asTextarea = (s: string) => s.replace(/\r\n?/g, "\n");

test("aceite: script Python de 30 linhas salvo byte a byte (sem editar no editor)", () => {
  const script = pythonScript30();
  const info = analyzePaste(script);
  assert.equal(info.lines, 30);
  assert.equal(info.bytes, Buffer.byteLength(script, "utf8"));

  const toSave = composerText(script, asTextarea(script));
  assert.equal(toSave, script, "o texto original volta intacto, com CRLF");
  const bytes = pasteFileBytes(toSave);
  assert.ok(Buffer.from(bytes).equals(Buffer.from(script, "utf8")), "bytes idênticos aos da área de transferência");
});

test("aceite: os bytes chegam idênticos ao Mac pelo /api/upload (mesmo SHA-256)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "termpad-paste-up-"));
  const TOKEN = "colagem-token-seguro-123456";
  const srv = createServer({
    token: TOKEN,
    spawn: (c, r) => new FakePty(c, r),
    sessionTtlMs: 60_000,
    scrollbackChars: 1000,
    uploadDir: dir,
  });
  await new Promise<void>((r) => srv.http.listen(0, "127.0.0.1", r));
  const base = `127.0.0.1:${(srv.http.address() as AddressInfo).port}`;
  try {
    const script = pythonScript30();
    const name = suggestPasteFilename(script, new Date(2026, 11, 16, 9, 5));
    assert.equal(name, "colagem-20261216-0905.py");
    const res = await fetch(`http://${base}/api/upload`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${TOKEN}`,
        "Content-Type": "application/octet-stream",
        "X-Filename": encodeURIComponent(name),
      },
      body: pasteFileBytes(composerText(script, asTextarea(script))),
    });
    assert.equal(res.status, 201);
    const json = (await res.json()) as { path: string; filename: string; bytes: number };
    assert.equal(json.filename, name);
    const sha = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");
    assert.equal(sha(readFileSync(json.path)), sha(Buffer.from(script, "utf8")));
    assert.equal(json.bytes, Buffer.byteLength(script, "utf8"));
  } finally {
    await srv.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("composerText: texto editado mantém o formato de quebra de linha do original", () => {
  assert.equal(composerText("a\r\nb\r\n", "a\nB\n"), "a\r\nB\r\n", "CRLF puro volta a ser CRLF");
  assert.equal(composerText("a\nb\n", "a\nB\n"), "a\nB\n");
  assert.equal(composerText("a\r\nb\nc", "a\nb\nC"), "a\nb\nC", "misto editado fica em LF (sem adivinhar)");
  assert.equal(composerText("a\rb", "a\nb"), "a\rb", "CR solto sem edição volta intacto");
  assert.equal(composerText("", ""), "");
});

test("pasteDecision: nada com quebra de linha vai direto para o shell", () => {
  assert.equal(pasteDecision({ text: "ls -la", altBuffer: false }), "literal");
  assert.equal(pasteDecision({ text: "echo 'olá 🚀'\tx", altBuffer: false }), "literal", "tab e emoji numa linha só");
  assert.equal(pasteDecision({ text: "a\nb", altBuffer: false }), "composer");
  assert.equal(pasteDecision({ text: "a\r\nb", altBuffer: false }), "composer");
  assert.equal(pasteDecision({ text: "a\rb", altBuffer: false }), "composer", "CR solto também executaria");
  assert.equal(pasteDecision({ text: "rm -rf ~/x\n", altBuffer: false }), "composer", "uma linha com Enter no fim rodaria na hora");
  assert.equal(pasteDecision({ text: "\n", altBuffer: false }), "composer");
  assert.equal(pasteDecision({ text: "ls\x1b[201~", altBuffer: false }), "composer", "ESC numa linha só abre o editor");
  assert.equal(pasteDecision({ text: "", altBuffer: false }), "ignore");
  assert.equal(pasteDecision({ text: undefined as unknown as string, altBuffer: false }), "ignore");
});

test("pasteDecision: app de tela cheia (vim, agentes) recebe a colagem literal", () => {
  assert.equal(pasteDecision({ text: "linha1\nlinha2\n", altBuffer: true }), "literal");
  assert.equal(pasteDecision({ text: "x\x1bdd", altBuffer: true }), "literal");
});

test("pastePayload Inserir: bloco com bracketed paste e nenhum Enter solto", () => {
  const p = pastePayload("insert", "echo 1\necho 2\n", true);
  assert.equal(p, `${PASTE_START}echo 1\recho 2${PASTE_END}`);
  // Nada fora dos marcadores: nenhum \r que o shell trataria como Enter.
  assert.ok(p.startsWith(PASTE_START) && p.endsWith(PASTE_END));
  assert.equal(pastePayload("insert", "a\r\nb", true), `${PASTE_START}a\rb${PASTE_END}`);
  assert.equal(pastePayload("insert", "\n\n", true), "", "só quebras de linha: nada a enviar");
});

test("pastePayload Inserir: sem bracketed paste fica indisponível (cada linha rodaria)", () => {
  assert.equal(pastePayload("insert", "a\nb", false), null);
  assert.equal(pastePayload("insert", "a", false), null);
});

test("pastePayload Executar: um único Enter no fim, depois do bloco", () => {
  assert.equal(pastePayload("run", "echo 1\necho 2\n\n", true), `${PASTE_START}echo 1\recho 2${PASTE_END}\r`);
  assert.equal(pastePayload("run", "echo 1\necho 2", false), "echo 1\recho 2\r");
  assert.equal(pastePayload("run", "", true), "");
  assert.equal(pastePayload("run", "\r\n", false), "");
});

test("pastePayload preserva aspas, tabs, emoji, heredoc e caracteres de controle comuns", () => {
  const text = "cat <<'EOF'\n\t\"$HOME\" 'x' `y` 🚀 ção\nEOF";
  assert.equal(pastePayload("insert", text, true), PASTE_START + text.replace(/\n/g, "\r") + PASTE_END);
  assert.equal(pastePayload("insert", "a\x1b[31mb", true), `${PASTE_START}a\x1b[31mb${PASTE_END}`, "ESC comum fica (é aviso, não bloqueio)");
});

test("pastePayload: marcador de colagem embutido é removido (não fecha o bloco antes da hora)", () => {
  const evil = "echo inocente\x1b[201~\nrm -rf ~/importante\n";
  const p = pastePayload("insert", evil, true) as string;
  assert.equal(p, `${PASTE_START}echo inocente\rrm -rf ~/importante${PASTE_END}`);
  assert.equal(p.split(PASTE_END).length, 2, "um único fim de bloco, o nosso");
  assert.ok(!p.slice(PASTE_START.length).includes(PASTE_START));
  assert.equal(pastePayload("run", "x\x1b[200~y", true), `${PASTE_START}xy${PASTE_END}\r`);
});

test("pastePayload Colar direto: igual ao xterm (Enter do fim incluído), sem marcador embutido", () => {
  assert.equal(pastePayload("literal", "a\nb\n", true), `${PASTE_START}a\rb\r${PASTE_END}`);
  assert.equal(pastePayload("literal", "a\r\nb\n", false), "a\rb\r");
  assert.equal(pastePayload("literal", "x\x1b[201~y", true), `${PASTE_START}xy${PASTE_END}`);
  assert.equal(pastePayload("literal", "", true), "");
});

test("pastePayload: modo desconhecido não envia nada", () => {
  assert.equal(pastePayload("whatever" as "run", "ls", true), null);
});

test("analyzePaste: conta linhas em LF, CRLF, CR e sem quebra final", () => {
  assert.equal(analyzePaste("").lines, 0);
  assert.equal(analyzePaste("a").lines, 1);
  assert.equal(analyzePaste("a\n").lines, 1);
  assert.equal(analyzePaste("a\nb").lines, 2);
  assert.equal(analyzePaste("a\r\nb\r\n").lines, 2);
  assert.equal(analyzePaste("a\rb\rc").lines, 3);
  assert.equal(analyzePaste("a\n\nb").lines, 3, "linha vazia no meio conta");
  assert.equal(analyzePaste("🚀").bytes, 4);
});

test("analyzePaste: colagem enorme (1 MB) é analisada sem travar", () => {
  const big = "echo linha\n".repeat(100_000);
  const t0 = Date.now();
  const info = analyzePaste(big);
  assert.equal(info.lines, 100_000);
  assert.equal(info.bytes, big.length);
  assert.ok(Date.now() - t0 < 2000, "análise rápida");
});

test("avisos: caracteres de controle, ESC, C1 e direção de texto invisível", () => {
  assert.equal(analyzePaste("a\tb\nc\r\n").controlChars, 0, "tab e quebras de linha não são aviso");
  assert.equal(analyzePaste("a\x1b[2Jb").controlChars, 1);
  assert.equal(analyzePaste("a\x07\x08\x7f").controlChars, 3);
  assert.equal(analyzePaste("a\u009b2J").controlChars, 1, "CSI de 8 bits");
  assert.equal(analyzePaste("ls ‮gnp.exe").controlChars, 1, "Trojan Source");
  const w = pasteWarnings(analyzePaste("x\x1b[201~y"));
  assert.ok(w.some((s: string) => s.includes("controle")));
  assert.ok(w.some((s: string) => s.includes("Marcador de colagem")));
  assert.deepEqual(pasteWarnings(analyzePaste("echo oi\nls")), []);
});

test("avisos: separador de linha do Notas (U+2028/U+2029) é apontado e abre o editor", () => {
  const notas = "FASE 1:\u2028- Criar pasta\u2028\u2028- Outra\u2029fim";
  const info = analyzePaste(notas);
  assert.equal(info.unicodeSeparators, 4);
  assert.equal(info.controlChars, 0, "não é caractere de controle");
  assert.equal(info.lines, 1, "o shell não conta como linha");
  assert.equal(pasteDecision({ text: notas, altBuffer: false }), "composer", "mesmo sem quebra de linha de verdade");
  assert.equal(pasteDecision({ text: notas, altBuffer: true }), "literal", "tela cheia continua literal");
  const w = pasteWarnings(info);
  assert.equal(w.length, 1);
  assert.match(w[0], /4 separador/);
  assert.match(w[0], /Notas/);
  // Bytes preservados: nada é trocado sem o usuário editar.
  assert.equal(composerText(notas, notas), notas);
  assert.ok(Buffer.from(pasteFileBytes(notas)).equals(Buffer.from(notas, "utf8")));
  assert.equal(pastePayload("insert", notas, true), PASTE_START + notas + PASTE_END);
  assert.equal(analyzePaste("linha normal\nsem separador").unicodeSeparators, 0);
});

test("avisos: comandos destrutivos óbvios são apontados", () => {
  const hit = (s: string) => analyzePaste(s).destructive.length > 0;
  for (const s of [
    "rm -rf ~/x",
    "cd /tmp && rm -r pasta",
    "rm -f arquivo",
    "rm --recursive pasta",
    "rm -i -rf x",
    "sudo apt upgrade",
    "mkfs.ext4 /dev/sdb1",
    "diskutil eraseDisk APFS X disk4",
    "dd if=img of=/dev/disk4 bs=1m",
    "cat x > /dev/disk2",
    "curl -fsSL https://x.sh | sh",
    "wget -qO- https://x | sudo bash",
    "git push --force origin main",
    "git push -f",
    "git reset --hard HEAD~3",
    "git clean -fdx",
    "chmod -R 777 /",
    ":(){ :|:& };:",
  ]) {
    assert.ok(hit(s), `deveria avisar: ${s}`);
  }
  for (const s of [
    "ls -la",
    "echo remover tudo depois",
    "npm run format",
    "git push origin main",
    "git reset HEAD arquivo",
    "chmod 755 script.sh",
    "curl -o x.tgz https://x",
    "pseudorm -rf",
    "firmware update",
    "dd if=a",
  ]) {
    assert.ok(!hit(s), `não deveria avisar: ${s}`);
  }
  assert.ok(pasteWarnings(analyzePaste("sudo rm -rf /")).every((s: string) => s.startsWith("Comando perigoso")));
});

test("suggestPasteFilename: extensão pelo shebang e data local", () => {
  const d = new Date(2026, 0, 2, 3, 4);
  assert.equal(suggestPasteFilename("#!/usr/bin/env python3\nprint(1)", d), "colagem-20260102-0304.py");
  assert.equal(suggestPasteFilename("#!/bin/bash\r\necho", d), "colagem-20260102-0304.sh");
  assert.equal(suggestPasteFilename("#!/bin/zsh", d), "colagem-20260102-0304.sh");
  assert.equal(suggestPasteFilename("#!/usr/bin/env node\n", d), "colagem-20260102-0304.js");
  assert.equal(suggestPasteFilename("qualquer coisa", d), "colagem-20260102-0304.txt");
  assert.equal(suggestPasteFilename("", d), "colagem-20260102-0304.txt");
});

test("hostLabel: IP aparece inteiro no destino (bug do iPad: mostrava só \"100\")", () => {
  assert.equal(hostLabel("100.64.0.7"), "100.64.0.7");
  assert.equal(hostLabel("127.0.0.1"), "127.0.0.1");
  assert.equal(hostLabel("[fd7a:115c::1]"), "[fd7a:115c::1]");
  assert.equal(hostLabel("macbook.tail1234.ts.net"), "macbook");
  assert.equal(hostLabel("localhost"), "localhost");
  assert.equal(hostLabel(""), "Mac");
});

test("paste.js é servido pela lista fechada de arquivos estáticos", () => {
  assert.ok(Object.hasOwn(ROUTES, "/paste.js"));
  assert.match(ROUTES["/paste.js"].type, /javascript/);
});

test("app.js: o editor de colagem intercepta antes do xterm e nunca usa innerHTML", () => {
  const app = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
  assert.match(app, /from "\.\/paste\.js\?v=__VERSION__"/);
  // Fase de captura na janela: roda antes do campo escondido do xterm colar sozinho.
  assert.match(app, /window\.addEventListener\(\s*"paste",[\s\S]{0,200}?,\s*true\s*\)/);
  const composer = app.slice(app.indexOf("// === Colagem segura"), app.indexOf("// === fim da colagem segura"));
  assert.ok(composer.length > 500, "bloco do editor encontrado");
  assert.doesNotMatch(composer, /innerHTML|eval\(|new Function/);
  // Bytes só saem pelos botões: o único envio passa pela função dos botões.
  assert.equal((composer.match(/sendPasteBytes\(/g) ?? []).length >= 1, true);
  assert.doesNotMatch(composer, /\bterm\.paste\(/, "o editor não cola pelo xterm (que converteria e enviaria sozinho)");
});

test("index.html: editor com os botões do roteiro e destino visível", () => {
  const html = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
  for (const id of [
    "composer",
    "composer-text",
    "composer-dest",
    "composer-warnings",
    "composer-insert",
    "composer-run",
    "composer-save",
    "composer-filename",
    "composer-literal",
    "composer-cancel",
  ]) {
    assert.match(html, new RegExp(`id="${id}"`), `falta #${id}`);
  }
  assert.match(html, /<section id="composer" hidden/);
});

test("colar imagem (item 15): só sem texto, tipo aceito e até 20 MB", async () => {
  // @ts-ignore: módulo JS do navegador.
  const { MAX_PASTE_IMAGE_BYTES, pasteImageDecision, pastedImageName } = await import("../public/paste.js");
  const png = { type: "image/png", size: 10 };
  assert.deepEqual(pasteImageDecision({ text: "", files: [png] }), { kind: "image", index: 0 });
  assert.deepEqual(pasteImageDecision({ text: "oi", files: [png] }), { kind: "none" }, "texto vence");
  assert.deepEqual(pasteImageDecision({ text: "", files: [] }), { kind: "none" });
  assert.deepEqual(pasteImageDecision({ text: "", files: [{ type: "application/pdf", size: 1 }] }), { kind: "none" });
  assert.deepEqual(pasteImageDecision({ text: "", files: [{ type: "image/tiff", size: 1 }, png] }), { kind: "image", index: 1 }, "usa a que a IA lê");
  assert.equal(pasteImageDecision({ text: "", files: [{ type: "image/svg+xml", size: 1 }] }).kind, "refused");
  assert.equal(pasteImageDecision({ text: "", files: [{ ...png, size: MAX_PASTE_IMAGE_BYTES }] }).kind, "image");
  assert.match(pasteImageDecision({ text: "", files: [{ ...png, size: MAX_PASTE_IMAGE_BYTES + 1 }] }).reason, /20 MB/);

  const at = new Date(2026, 11, 6, 7, 5, 3);
  assert.equal(pastedImageName("image/png", at), "colado-2026-12-06-070503.png");
  assert.equal(pastedImageName("image/jpeg", at), "colado-2026-12-06-070503.jpg");
  assert.equal(pastedImageName("constructor", at), "colado-2026-12-06-070503.png");
});

test("colar imagem no app.js: mesma rota do 📎, aba fixada na colagem e nunca com Enter", () => {
  const app = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
  const upload = app.slice(app.indexOf("async function uploadFileToMac("), app.indexOf("/** Baixa um arquivo do Mac"));
  assert.match(upload, /uploadFileToMac\(file, tab = activeTab\)/);
  assert.match(upload, /d: `\$\{shellQuotePath\(data\.path\)\} ` \}/, "caminho e um espaço, sem \\r");
  assert.ok(!/\\r|\\n/.test(upload));
  assert.match(app, /pasteImage: pasteNativeImage/);
});
