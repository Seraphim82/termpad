/** Blocos de comando no app (public/blocks.js): leitura dos marcadores e guarda dos cards. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  blocksKey,
  blockSummary,
  blockTone,
  createBlockTracker,
  decodeCmd,
  displayCmd,
  emptyBlocksMessage,
  formatDuration,
  MAX_BLOCKS,
  MAX_CMD_CHARS,
  parseMark,
  textBetween,
  // @ts-ignore: módulo JS do navegador.
} from "../public/blocks.js";

const K = "0123456789abcdef0123456789abcdef";
const OTHER = "fedcba9876543210fedcba9876543210";

test("blocksKey: só 32 hex minúsculos", () => {
  assert.equal(blocksKey(K), K);
  for (const bad of [undefined, null, 1, "", K.toUpperCase(), K + "0", K.slice(1), { k: K }]) assert.equal(blocksKey(bad), null);
});

test("parseMark: A/B/C/D com a chave certa", () => {
  assert.deepEqual(parseMark(`A;k=${K}`, K), { kind: "A" });
  assert.deepEqual(parseMark(`B;k=${K}`, K), { kind: "B" });
  assert.deepEqual(parseMark(`C;k=${K};cmd=ls -la`, K), { kind: "C", cmd: "ls -la" });
  assert.deepEqual(parseMark(`C;k=${K}`, K), { kind: "C", cmd: "" });
  assert.deepEqual(parseMark(`D;0;k=${K};ms=12`, K), { kind: "D", code: 0, ms: 12 });
  assert.deepEqual(parseMark(`D;130;k=${K};ms=4000`, K), { kind: "D", code: 130, ms: 4000 });
});

test("parseMark: marcador falso é ignorado (sem chave, chave errada, repetida, app sem chave)", () => {
  for (const data of [
    "A", "D;0", "C;cmd=rm -rf /", `A;k=${OTHER}`, `C;k=${OTHER};cmd=x`, `D;0;k=${K.slice(0, 31)}`,
    `C;k=${OTHER};k=${K};cmd=x`, `C;k=${K};k=${K};cmd=x`, `A;k=${K} `, `A;K=${K}`,
    `Z;k=${K}`, "", `;k=${K}`, `A;k=${K};semigual`, `A;k=${K};=x`,
  ]) assert.equal(parseMark(data, K), null, JSON.stringify(data));
  assert.equal(parseMark(`A;k=${K}`, null), null);
  assert.equal(parseMark(`C;k=${K};cmd=${"x".repeat(MAX_CMD_CHARS * 4)}`, K), null);
});

test("parseMark: código e duração estranhos viram null (o card não inventa)", () => {
  assert.deepEqual(parseMark(`D;k=${K}`, K), { kind: "D", code: null, ms: null });
  assert.deepEqual(parseMark(`D;256;k=${K};ms=-1`, K), { kind: "D", code: null, ms: null });
  assert.deepEqual(parseMark(`D;abc;k=${K};ms=1.5`, K), { kind: "D", code: null, ms: null });
  assert.deepEqual(parseMark(`D;-1;k=${K};ms=99999999999`, K), { kind: "D", code: null, ms: null });
});

test("decodeCmd/displayCmd: volta o texto e controle nunca aparece cru", () => {
  assert.equal(decodeCmd("echo a%3Bb 100%25 %1B[31m é%9B%0A"), "echo a;b 100% \x1b[31m é\x9b\n");
  assert.equal(decodeCmd("100% e %zz"), "100% e %zz");
  assert.equal(decodeCmd("x".repeat(MAX_CMD_CHARS + 10)).length, MAX_CMD_CHARS);
  const shown = displayCmd(decodeCmd("printf %1B]52%3Bc%3BZm9v%07 %1B[2J\tfim%0D%0A"));
  assert.doesNotMatch(shown, /[\u0000-\u001f\u007f-\u009f]/);
  assert.equal(shown, "printf \uFFFD]52;c;Zm9v\uFFFD \uFFFD[2J fim");
});

/** Executa uma sequência de marcadores; ref = "nome@linha" para conferir o que vai para o lixo. */
function feed(t: ReturnType<typeof createBlockTracker>, steps: Array<[string, string?, boolean?]>) {
  const discarded: unknown[] = [];
  for (const [data, ref, alt] of steps) {
    const mark = parseMark(data, K);
    assert.ok(mark, data);
    discarded.push(...t.handle(mark, { alt: alt ?? false, ref: ref ?? null }).discard);
  }
  return discarded;
}

test("rastreador: um comando vira um bloco com código, duração e os marcadores do app", () => {
  const t = createBlockTracker();
  const discarded = feed(t, [[`A;k=${K}`, "p1"], [`B;k=${K}`, "b1"], [`C;k=${K};cmd=make test`, "o1"], [`D;2;k=${K};ms=1500`, "d1"], [`A;k=${K}`, "p2"]]);
  assert.equal(t.blocks.length, 1);
  const b = t.blocks[0];
  assert.deepEqual({ ...b }, { id: 1, cmd: "make test", status: "done", code: 2, ms: 1500, prompt: "p1", out: "o1", end: "d1" });
  assert.deepEqual(discarded, ["b1"]); // o B não é guardado; o p2 espera o próximo comando
});

test("rastreador: Enter vazio e Ctrl+C no prompt não criam bloco (D sem C)", () => {
  const t = createBlockTracker();
  const discarded = feed(t, [[`A;k=${K}`, "p1"], [`D;130;k=${K};ms=0`, "d0"], [`A;k=${K}`, "p2"], [`A;k=${K}`, "p3"]]);
  assert.equal(t.blocks.length, 0);
  assert.deepEqual(discarded, ["d0", "p1", "p2"]);
});

test("rastreador: tela alternativa (vim, Claude Code) ignora marcadores e devolve as refs", () => {
  const t = createBlockTracker();
  const discarded = feed(t, [[`C;k=${K};cmd=falso`, "o1", true], [`D;0;k=${K}`, "d1", true]]);
  assert.equal(t.blocks.length, 0);
  assert.deepEqual(discarded, ["o1", "d1"]);
});

test("rastreador: comando que nunca recebeu D fica 'sem código' quando vem outro prompt ou outro comando", () => {
  const t = createBlockTracker();
  feed(t, [[`C;k=${K};cmd=exec zsh`, "o1"], [`A;k=${K}`, "p2"], [`C;k=${K};cmd=a`, "o2"], [`C;k=${K};cmd=b`, "o3"]]);
  assert.deepEqual(t.blocks.map((b: { status: string }) => b.status), ["unknown", "unknown", "running"]);
  assert.equal(t.blocks[1].prompt, "p2");
  assert.equal(t.blocks[2].prompt, null); // C sem A antes (ex.: retomada no meio)
});

test("rastreador: guarda no máximo N blocos e devolve as refs dos que saem", () => {
  const t = createBlockTracker(2);
  const discarded = feed(t, [
    [`A;k=${K}`, "p1"], [`C;k=${K};cmd=1`, "o1"], [`D;0;k=${K}`, "d1"],
    [`A;k=${K}`, "p2"], [`C;k=${K};cmd=2`, "o2"], [`D;0;k=${K}`, "d2"],
    [`A;k=${K}`, "p3"], [`C;k=${K};cmd=3`, "o3"],
  ]);
  assert.deepEqual(t.blocks.map((b: { cmd: string }) => b.cmd), ["2", "3"]);
  assert.deepEqual(discarded, ["p1", "o1", "d1"]);
  assert.equal(MAX_BLOCKS, 500);
});

test("rastreador: reset devolve tudo (inclusive o prompt pendente) e recomeça", () => {
  const t = createBlockTracker();
  feed(t, [[`A;k=${K}`, "p1"], [`C;k=${K};cmd=x`, "o1"], [`D;0;k=${K}`, "d1"], [`A;k=${K}`, "p2"]]);
  assert.deepEqual(t.reset(), ["p1", "o1", "d1", "p2"]);
  assert.equal(t.blocks.length, 0);
  feed(t, [[`C;k=${K};cmd=y`, "o9"]]);
  assert.equal(t.blocks[0].prompt, null);
});

test("formatDuration e blockSummary", () => {
  assert.equal(formatDuration(0), "0 ms");
  assert.equal(formatDuration(340), "340 ms");
  assert.equal(formatDuration(1234), "1,2 s");
  assert.equal(formatDuration(59_999), "59,9 s");
  assert.equal(formatDuration(125_000), "2 min 05 s");
  assert.equal(formatDuration(3_720_000), "1 h 02 min");
  assert.equal(formatDuration(null), "");
  assert.equal(formatDuration(-5), "");
  assert.equal(blockSummary({ status: "running", code: null, ms: null }), "rodando…");
  assert.equal(blockSummary({ status: "done", code: 0, ms: 1234 }), "✓ 0 · 1,2 s");
  assert.equal(blockSummary({ status: "done", code: 1, ms: 340 }), "✗ 1 · 340 ms");
  assert.equal(blockSummary({ status: "done", code: 1, ms: null }), "✗ 1");
  assert.equal(blockSummary({ status: "done", code: null, ms: 5 }), "terminou sem código de saída");
  assert.equal(blockSummary({ status: "unknown", code: null, ms: null }), "terminou sem código de saída");
  assert.equal(blockTone({ status: "done", code: 0 }), "ok");
  assert.equal(blockTone({ status: "done", code: 3 }), "fail");
  assert.equal(blockTone({ status: "running", code: null }), "running");
  assert.equal(blockTone({ status: "unknown", code: null }), "unknown");
});

test("textBetween: junta linhas quebradas pelo terminal e corta espaços do fim", () => {
  const rows = [
    { isWrapped: false, text: "$ ls   " },
    { isWrapped: false, text: "arquivo-com-nome-" },
    { isWrapped: true, text: "muito-longo.txt" },
    { isWrapped: false, text: "outro" },
    { isWrapped: false, text: "" },
    { isWrapped: false, text: "prompt> " },
  ];
  const buffer = { getLine: (y: number) => rows[y] && { isWrapped: rows[y]!.isWrapped, translateToString: () => rows[y]!.text } };
  assert.equal(textBetween(buffer, 1, 5), "arquivo-com-nome-muito-longo.txt\noutro");
  assert.equal(textBetween(buffer, 0, 1), "$ ls");
  assert.equal(textBetween(buffer, 3, 3), "");
  assert.equal(textBetween(buffer, 4, 99), "\nprompt>"); // para no fim da tela, sem erro
});

test("mensagem de painel vazio diz como ligar", () => {
  assert.match(emptyBlocksMessage(false), /npm run blocks:setup/);
  assert.doesNotMatch(emptyBlocksMessage(true), /blocks:setup/);
});

test("blocks.js nunca usa innerHTML, eval nem escreve no terminal", () => {
  const src = readFileSync(new URL("../public/blocks.js", import.meta.url), "utf8");
  assert.doesNotMatch(src, /innerHTML|eval\(|new Function|\.write\(|\.paste\(|clipboard/);
});

const readPublic = (f: string) => readFileSync(new URL(`../public/${f}`, import.meta.url), "utf8");

test("app: blocks.js na lista fechada; botão 📦; marcador só desenha (nunca envia, digita nem copia sozinho)", async () => {
  const { ROUTES } = await import("../src/static.ts");
  assert.match(ROUTES["/blocks.js"]!.type, /javascript/);
  const html = readPublic("index.html");
  assert.match(html, /<button data-key="blocks"[^>]*>📦<\/button>/);
  const app = readPublic("app.js");
  assert.match(app, /from "\.\/blocks\.js\?v=__VERSION__"/);
  assert.match(app, /if \(key === "blocks"\)/);
  // O OSC 133 só chama onBlockMark.
  assert.match(app, /term\.parser\.registerOscHandler\(133, \(\/\*\* @type \{string\} \*\/ data\) => \{\n    onBlockMark\(tab, data\);\n    return true;\n  \}\);/);
  assert.equal(app.match(/registerOscHandler\(/g)?.length, 1);
  // A chave vem do Mac no { t: "s" } e passa pela validação.
  assert.match(app, /tab\.blocksKey = blocksKey\(msg\.bk\);/);
  // Tela apagada = blocos zerados (o histórico recria), logo depois de apagar a tela.
  // (no { t: "s" }, antes de qualquer saída da conexão: o histórico chega depois)
  assert.match(app, /if \(start\.reset\) resetScreen\(tab\);[\s\S]{0,400}tab\.blocksKey = blocksKey\(msg\.bk\);\n\s*if \(start\.reset\) resetBlocks\(tab\);/);
  assert.match(app, /function resetBlocks\(tab\) \{\n\s*for \(const ref of tab\.blocks\.reset\(\)\) ref\.dispose\?\.\(\);\n\}/);

  const start = app.indexOf("// === Blocos de comando (item 7) ===");
  const end = app.indexOf("// === fim dos blocos de comando ===");
  assert.ok(start > 0 && end > start);
  const panel = app.slice(start, end);
  for (const [, id] of panel.matchAll(/getElementById\("([^"]+)"\)/g)) assert.match(html, new RegExp(`id="${id}"`), id);
  assert.doesNotMatch(panel, /innerHTML|outerHTML|insertAdjacentHTML|window\.open|location\.|eval\(/);
  assert.doesNotMatch(panel, /\bsend\(|sendInput|sendPasteBytes|\.paste\(|term\.write|\.input\(/);

  // Do marcador até a tela: onBlockMark e paintBlockMark não copiam nem abrem nada.
  const fnBody = (name: string) => {
    const i = panel.indexOf(`function ${name}(`);
    assert.ok(i >= 0, name);
    return panel.slice(i, panel.indexOf("\n}\n", i));
  };
  for (const name of ["onBlockMark", "paintBlockMark", "queueBlocksRender"]) {
    assert.doesNotMatch(fnBody(name), /clipboard|copyBlock\w*\(|scrollToLine|focus\(\)/, name);
  }
  // Copiar só existe atrás de um toque num botão.
  assert.equal(panel.match(/navigator\.clipboard\.writeText/g)?.length, 1);
  assert.match(panel, /blocksButton\("Copiar comando", \(\) => void copyBlockText\(b\.cmd, "comando"\)\)/);
  assert.match(panel, /blocksButton\("Copiar saída", \(\) => void copyBlockOutput\(tab, b\)\)/);
  // Tela alternativa: nenhum marcador do xterm é criado.
  assert.match(fnBody("onBlockMark"), /const alt = tab\.term\.buffer\.active\.type === "alternate";\n  const ref = alt \|\| mark\.kind === "B" \? null/);
});

test("css: faixa dos blocos não pega toque", () => {
  assert.match(readPublic("style.css"), /\.block-mark \{ pointer-events: none;/);
});

test("app: xterm com allowProposedApi (registerDecoration lança erro sem ele, e a faixa sumia calada)", () => {
  const app = readPublic("app.js");
  assert.match(app, /allowProposedApi: true,/);
  assert.doesNotMatch(app, /allowProposedApi: false/);
});

test("app: faixa muda de cor por classList, sem apagar a classe do xterm que a posiciona", () => {
  const app = readPublic("app.js");
  const start = app.indexOf("// === Blocos de comando (item 7) ===");
  const panel = app.slice(start, app.indexOf("// === fim dos blocos de comando ==="));
  assert.doesNotMatch(panel, /\bel\.className\s*=|deco\.el\.className\s*=/);
  assert.match(panel, /el\.classList\.add\("block-mark", `block-\$\{blockTone\(b\)\}`\)/);
});

test("copiar em http (endereço do Tailscale, padrão do termpad): usa o campo temporário, sem await antes", async () => {
  // @ts-ignore: módulo JS do navegador.
  const { copyMethod } = await import("../public/blocks.js");
  assert.equal(copyMethod({ secure: true, hasClipboardApi: true }), "api");
  assert.equal(copyMethod({ secure: false, hasClipboardApi: false }), "fallback");
  assert.equal(copyMethod({ secure: false, hasClipboardApi: true }), "fallback");
  assert.equal(copyMethod({ secure: true, hasClipboardApi: false }), "fallback");
  const app = readPublic("app.js");
  const i = app.indexOf("async function copyBlockText(");
  const body = app.slice(i, app.indexOf("\n}\n", i));
  // O plano B roda antes de qualquer await (senão o Safari já não considera o toque).
  assert.ok(body.indexOf("copyWithTextarea(text)") < body.indexOf("await"), "fallback antes do await");
  const j = app.indexOf("function copyWithTextarea(");
  const fb = app.slice(j, app.indexOf("\n}\n", j));
  assert.match(fb, /setAttribute\("readonly", ""\)/);
  assert.match(fb, /document\.execCommand\("copy"\)/);
  assert.match(fb, /ta\.remove\(\)/);
  assert.doesNotMatch(fb, /await|innerHTML/);
  // Copiar a saída monta o texto e chama a cópia na mesma volta do toque.
  const k = app.indexOf("async function copyBlockOutput(");
  const out = app.slice(k, app.indexOf("\n}\n", k));
  assert.equal(out.match(/await/g)?.length, 1);
  assert.match(out, /await copyBlockText\(textBetween\(buffer, start, end\), "saída"\);\s*$/);
});
