/**
 * Copiar e colar do terminal com mouse/trackpad no iPad (Safari e ícone da Tela de Início).
 *
 * Bugs cobertos:
 *  - Com Claude Code / Codex abertos (eles "pegam" o mouse), não havia como selecionar: o xterm trata
 *    o iPad como Mac e só força a seleção com Option+arrastar se `macOptionClickForcesSelection`.
 *  - "Editar › Copiar" e "Editar › Colar" da barra de menus do iPad nascem fora do xterm e se perdiam.
 *  - Selecionar com o mouse e soltar não copiava nada.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
// @ts-ignore: módulo JS do navegador, testado direto no Node.
import { createTerminalClipboard } from "../public/keys.js";

const termEl = { kind: "xterm-element" };
const helperTextarea = {
  tagName: "TEXTAREA",
  classList: { contains: (c: string) => c === "xterm-helper-textarea" },
};

function fakeTerm(sel = "") {
  const pasted: string[] = [];
  return {
    sel,
    pasted,
    hasSelection() {
      return this.sel.length > 0;
    },
    getSelection() {
      return this.sel;
    },
    paste(text: string) {
      pasted.push(text);
    },
    element: { contains: (n: unknown) => n === termEl || n === helperTextarea },
  };
}

function setup(term: ReturnType<typeof fakeTerm> | null, writeFails = false) {
  const written: string[] = [];
  const copied: string[] = [];
  const clip = createTerminalClipboard({
    getTerm: () => term,
    writeText: async (t: string) => {
      if (writeFails) throw new Error("NotAllowedError");
      written.push(t);
    },
    onCopied: (t: string) => copied.push(t),
  });
  return { clip, written, copied };
}

function clipEvent(target: unknown, data = "", defaultPrevented = false) {
  const store: Record<string, string> = { "text/plain": data };
  const ev = {
    target,
    defaultPrevented,
    clipboardData: {
      setData: (type: string, value: string) => {
        store[type] = value;
      },
      getData: (type: string) => store[type] ?? "",
    },
    preventDefault() {
      this.defaultPrevented = true;
    },
    store,
  };
  return ev;
}

// ---------- Option+arrastar ----------

test("o terminal liga macOptionClickForcesSelection (Option+arrastar seleciona com IA pegando o mouse)", () => {
  const src = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
  const ctor = src.slice(src.indexOf("new g.Terminal({"), src.indexOf("});", src.indexOf("new g.Terminal({")));
  assert.match(ctor, /macOptionClickForcesSelection:\s*true/);
});

test("app.js liga copy, paste, pointerdown (captura) e mouseup da janela", () => {
  const src = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
  assert.match(src, /document\.addEventListener\("copy",[^\n]*terminalClipboard\.copy/);
  assert.match(src, /document\.addEventListener\("paste",[^\n]*terminalClipboard\.paste/);
  assert.match(src, /document\.addEventListener\("pointerdown",[^\n]*terminalClipboard\.pointerDown\(ev\), true\)/);
  // Na janela (bolha), para rodar depois do mouseup do documento, onde o xterm fecha a seleção.
  assert.match(src, /window\.addEventListener\("mouseup",[^\n]*terminalClipboard\.mouseUp/);
  // O aviso atrasado do xterm (onSelectionChange) não pode mais decidir a cópia.
  assert.doesNotMatch(src, /terminalClipboard\.selectionChanged/);
});

// ---------- copiar ao soltar o mouse ----------

/** Arrasto com o botão esquerdo que começa dentro do terminal. */
const downInTerm = { button: 0, target: termEl };

test("selecionar e soltar o botão copia a seleção e avisa 'copiado'", async () => {
  const term = fakeTerm("");
  const { clip, written, copied } = setup(term);
  clip.pointerDown(downInTerm);
  term.sel = "npm run check"; // o xterm fecha a seleção no mouseup do documento
  assert.equal(await clip.mouseUp({ button: 0 }), true);
  assert.deepEqual(written, ["npm run check"]);
  assert.deepEqual(copied, ["npm run check"]);
});

test("regressão: não depende do onSelectionChange atrasado (seleção pronta só no mouseup)", async () => {
  // Antes: o aviso do xterm chegava um quadro depois do soltar; a cópia ficava para o clique seguinte.
  const term = fakeTerm("");
  const { clip, written } = setup(term);
  clip.pointerDown(downInTerm);
  term.sel = "ls -la";
  assert.equal(await clip.mouseUp({ button: 0 }), true);
  assert.deepEqual(written, ["ls -la"]);
});

test("regressão: seleção antiga não é copiada num clique depois (nem em outra aba)", async () => {
  let active = fakeTerm("texto do codex");
  const written: string[] = [];
  const clip = createTerminalClipboard({
    getTerm: () => active,
    writeText: async (t: string) => {
      written.push(t);
    },
  });
  clip.pointerDown(downInTerm);
  await clip.mouseUp({ button: 0 }); // copia o texto do codex
  // Clique fora do terminal (botão de aba, barra de cima): não arma.
  active = fakeTerm("texto do codex ainda selecionado");
  clip.pointerDown({ button: 0, target: { kind: "botão da aba" } });
  assert.equal(await clip.mouseUp({ button: 0 }), false);
  // mouseup solto sem pointerdown antes também não copia.
  assert.equal(await clip.mouseUp({ button: 0 }), false);
  assert.deepEqual(written, ["texto do codex"]);
});

test("cada arrasto copia uma vez só", async () => {
  const term = fakeTerm("abc");
  const { clip, written } = setup(term);
  clip.pointerDown(downInTerm);
  await clip.mouseUp({ button: 0 });
  assert.equal(await clip.mouseUp({ button: 0 }), false);
  assert.deepEqual(written, ["abc"]);
});

test("clique simples que limpa a seleção não copia texto vazio", async () => {
  const term = fakeTerm("");
  const { clip, written, copied } = setup(term);
  clip.pointerDown(downInTerm);
  assert.equal(await clip.mouseUp({ button: 0 }), false);
  assert.deepEqual(written, []);
  assert.deepEqual(copied, []);
});

test("botão direito/do meio não copia (deixa o menu de contexto em paz)", async () => {
  const term = fakeTerm("abc");
  const { clip, written } = setup(term);
  clip.pointerDown({ button: 2, target: termEl });
  assert.equal(await clip.mouseUp({ button: 2 }), false);
  assert.equal(await clip.mouseUp({ button: 0 }), false);
  clip.pointerDown(downInTerm);
  assert.equal(await clip.mouseUp({ button: 2 }), false);
  assert.deepEqual(written, []);
});

test("sem permissão de área de transferência: falha em silêncio, sem aviso falso", async () => {
  const term = fakeTerm("abc");
  const { clip, copied } = setup(term, true);
  clip.pointerDown(downInTerm);
  assert.equal(await clip.mouseUp({ button: 0 }), false);
  assert.deepEqual(copied, []);
});

test("sem aba ativa nada acontece", async () => {
  const { clip } = setup(null);
  clip.pointerDown(downInTerm);
  assert.equal(await clip.mouseUp({ button: 0 }), false);
  assert.equal(clip.copy(clipEvent({ tagName: "BODY" })), false);
  assert.equal(clip.paste(clipEvent({ tagName: "BODY" }, "x")), false);
});

// ---------- Editar › Copiar / Cmd+C ----------

test("Editar › Copiar fora do xterm copia a seleção do terminal", () => {
  const term = fakeTerm("linha selecionada");
  const { clip, copied } = setup(term);
  const ev = clipEvent({ tagName: "BODY" });
  assert.equal(clip.copy(ev), true);
  assert.equal(ev.store["text/plain"], "linha selecionada");
  assert.equal(ev.defaultPrevented, true);
  assert.deepEqual(copied, ["linha selecionada"]);
});

test("copy que o xterm já tratou não é tratado de novo", () => {
  const term = fakeTerm("abc");
  const { clip, copied } = setup(term);
  assert.equal(clip.copy(clipEvent(helperTextarea, "", true)), false);
  assert.deepEqual(copied, []);
});

test("copiar dentro de um campo nosso (busca, snippets) usa o padrão do Safari", () => {
  const term = fakeTerm("abc");
  const { clip } = setup(term);
  const ev = clipEvent({ tagName: "INPUT", classList: { contains: () => false } });
  assert.equal(clip.copy(ev), false);
  assert.equal(ev.defaultPrevented, false);
});

test("sem seleção no terminal, Copiar não mexe na área de transferência", () => {
  const term = fakeTerm("");
  const { clip } = setup(term);
  const ev = clipEvent({ tagName: "BODY" }, "conteúdo antigo");
  assert.equal(clip.copy(ev), false);
  assert.equal(ev.store["text/plain"], "conteúdo antigo");
  assert.equal(ev.defaultPrevented, false);
});

// ---------- Editar › Colar / Cmd+V ----------

test("Editar › Colar fora do xterm cola no terminal ativo", () => {
  const term = fakeTerm();
  const { clip } = setup(term);
  const ev = clipEvent({ tagName: "BODY" }, "git status");
  assert.equal(clip.paste(ev), true);
  assert.deepEqual(term.pasted, ["git status"]);
  assert.equal(ev.defaultPrevented, true);
});

test("colar dentro do xterm fica com o próprio xterm (não cola duas vezes)", () => {
  const term = fakeTerm();
  const { clip } = setup(term);
  assert.equal(clip.paste(clipEvent(helperTextarea, "x")), false);
  assert.equal(clip.paste(clipEvent(termEl, "x")), false);
  assert.equal(clip.paste(clipEvent({ tagName: "BODY" }, "x", true)), false);
  assert.deepEqual(term.pasted, []);
});

test("colar num campo nosso (renomear, snippets) não vai para o terminal", () => {
  const term = fakeTerm();
  const { clip } = setup(term);
  assert.equal(clip.paste(clipEvent({ tagName: "INPUT", classList: { contains: () => false } }, "x")), false);
  assert.equal(clip.paste(clipEvent({ tagName: "DIV", isContentEditable: true }, "x")), false);
  assert.deepEqual(term.pasted, []);
});

test("colar vazio (área de transferência com imagem) não envia nada", () => {
  const term = fakeTerm();
  const { clip } = setup(term);
  assert.equal(clip.paste(clipEvent({ tagName: "BODY" }, "")), false);
  assert.deepEqual(term.pasted, []);
});
