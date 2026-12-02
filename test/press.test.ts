/**
 * Botões de formulário no iPad com trackpad/mouse: o `click` se perdia (o campo perdia o foco no
 * pointerdown, a tela se reajustava e o pointerup caía fora do botão). `onPress` age no pointerdown.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
// @ts-ignore: módulo JS do navegador, testado direto no Node.
import { onPress } from "../public/keys.js";

function pointer(type: string, button = 0): Event {
  const ev = new Event(type, { cancelable: true });
  Object.defineProperty(ev, "button", { value: button });
  return ev;
}

/** click de ponteiro tem detail >= 1; o sintético do Enter/teclado/acessibilidade tem detail 0. */
function click(detail: number): Event {
  const ev = new Event("click", { cancelable: true });
  Object.defineProperty(ev, "detail", { value: detail });
  return ev;
}

test("onPress age já no pointerdown e cancela o padrão (mantém foco/teclado parados)", () => {
  const el = new EventTarget();
  let calls = 0;
  onPress(el, () => calls++);
  const down = pointer("pointerdown");
  el.dispatchEvent(down);
  assert.equal(calls, 1);
  assert.equal(down.defaultPrevented, true);
});

test("onPress funciona mesmo quando o click nunca chega (cenário do trackpad no iPad)", () => {
  const el = new EventTarget();
  let calls = 0;
  onPress(el, () => calls++);
  el.dispatchEvent(pointer("pointerdown")); // pointerup cai fora do botão: nenhum click é entregue
  assert.equal(calls, 1);
});

test("onPress não dispara duas vezes quando o click do ponteiro vem depois do pointerdown", () => {
  const el = new EventTarget();
  let calls = 0;
  onPress(el, () => calls++);
  el.dispatchEvent(pointer("pointerdown"));
  const c = click(1);
  el.dispatchEvent(c);
  assert.equal(calls, 1);
  assert.equal(c.defaultPrevented, true, "o formulário nunca envia sozinho");
});

test("onPress responde ao Enter/teclado (click com detail 0), inclusive logo depois de um clique", () => {
  const el = new EventTarget();
  let calls = 0;
  onPress(el, () => calls++);
  el.dispatchEvent(click(0)); // Enter no campo, sem nada antes
  assert.equal(calls, 1);
  el.dispatchEvent(pointer("pointerdown")); // clique do trackpad cujo click se perdeu
  assert.equal(calls, 2);
  el.dispatchEvent(click(0)); // Enter logo em seguida: não pode ser engolido
  assert.equal(calls, 3);
});

test("onPress: click de ponteiro sem pointerdown antes (navegador antigo) ainda executa", () => {
  const el = new EventTarget();
  let calls = 0;
  onPress(el, () => calls++);
  el.dispatchEvent(click(1));
  assert.equal(calls, 1);
  // Um pointerdown cujo click se perdeu não engole o próximo clique completo (que tem seu pointerdown).
  el.dispatchEvent(pointer("pointerdown"));
  el.dispatchEvent(pointer("pointerdown"));
  el.dispatchEvent(click(1));
  assert.equal(calls, 3);
});

test("onPress ignora botão secundário (clique direito / dois dedos no trackpad)", () => {
  const el = new EventTarget();
  let calls = 0;
  onPress(el, () => calls++);
  const right = pointer("pointerdown", 2);
  el.dispatchEvent(right);
  assert.equal(calls, 0);
  assert.equal(right.defaultPrevented, false);
});

test("app.js liga os botões de confirmar/cancelar dos formulários com onPress (regressão)", () => {
  const app = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
  for (const btn of [
    "downloadSubmitBtn",
    "downloadCancelBtn",
    "renameSubmitBtn",
    "renameCancelBtn",
    "loginSubmitBtn",
    "snippetSubmitBtn",
    "searchPrevBtn",
    "searchNextBtn",
    "searchCloseBtn",
  ]) {
    assert.match(app, new RegExp(`onPress\\(${btn},`), `${btn} deve usar onPress`);
    assert.doesNotMatch(app, new RegExp(`${btn}\\.addEventListener\\("click"`), `${btn} não pode depender só do click`);
  }
  const html = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
  for (const form of ["login", "rename", "download-modal", "snippet-form"]) {
    assert.match(html, new RegExp(`id="${form}"[\\s\\S]*?<button type="submit"`), `#${form} precisa do botão submit`);
  }
});
