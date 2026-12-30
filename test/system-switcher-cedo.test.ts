/**
 * O app do iPad manda o estado dos sistemas assim que a página abre, às vezes antes de systems.js
 * (módulo) rodar. Esse primeiro estado não pode se perder: sem ele os três botões não aparecem.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
// @ts-ignore browser JS
import { bindSystems } from "../public/systems.js";

const boot = readFileSync(new URL("../public/boot-check.js", import.meta.url), "utf8");
const state = (inUse: boolean) => ({ saved: true, online: true, inUse });

function page(webkit?: unknown) {
  const window: any = { addEventListener() {}, webkit };
  runInNewContext(boot, { window, document: { getElementById: () => null } });
  const buttons = ["mac", "linux", "windows"].map((system) => ({
    dataset: { system }, attrs: {} as Record<string, string>,
    classList: { toggle() {} },
    setAttribute(name: string, value: string) { this.attrs[name] = value; },
    addEventListener() {},
  }));
  const bar = { hidden: true, querySelectorAll: () => buttons };
  const doc = { querySelector: (s: string) => (s === "#systems" ? bar : { classList: { add() {} } }) };
  return { window, buttons, bar, bind: () => bindSystems(doc, window) };
}
const app = { messageHandlers: { termpadSystemRequest: { postMessage() {} } } };

test("estado que chega antes do módulo aparece assim que ele roda, e vale o mais novo", () => {
  const p = page(app);
  p.window.termpadSystems.update({ mac: state(true), linux: state(false) });
  p.window.termpadSystems.update({ mac: state(false), linux: state(true) });
  assert.equal(p.bar.hidden, true);
  p.bind();
  assert.equal(p.bar.hidden, false);
  assert.equal(p.buttons[0].attrs["aria-pressed"], "false");
  assert.equal(p.buttons[1].attrs["aria-pressed"], "true");
});

test("sem estado adiantado a barra espera o app; fora do app nada é criado", () => {
  const p = page(app);
  p.bind();
  assert.equal(p.bar.hidden, true);
  p.window.termpadSystems.update({ mac: state(true) });
  assert.equal(p.bar.hidden, false);
  assert.equal(page().window.termpadSystems, undefined);
});

test("quem guarda o estado roda antes do módulo", () => {
  const html = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
  const early = html.indexOf('<script src="/boot-check.js');
  assert.ok(early > 0 && early < html.indexOf('src="/systems.js'));
});
