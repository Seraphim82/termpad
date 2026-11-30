/**
 * public/boot-check.js avisa quando o cliente não carrega (ex.: `git pull` sem reiniciar o
 * serviço, módulo novo fora da lista de rotas). Executa o script de verdade num DOM falso.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const src = readFileSync(new URL("../public/boot-check.js", import.meta.url), "utf8");

function load() {
  const listeners: { type: string; fn: (e: unknown) => void; capture: unknown }[] = [];
  const status = { textContent: "", hidden: true };
  const timers: unknown[] = [];
  const win = {
    addEventListener: (type: string, fn: (e: unknown) => void, capture: unknown) => listeners.push({ type, fn, capture }),
    setTimeout: (...a: unknown[]) => timers.push(a),
  };
  const ctx = { window: win, globalThis: win, document: { getElementById: (id: string) => (id === "status" ? status : null) }, setTimeout: win.setTimeout };
  runInNewContext(src, ctx);
  const fire = (target: unknown) => listeners.filter((l) => l.type === "error").forEach((l) => l.fn({ target }));
  return { listeners, status, timers, fire };
}

test("boot-check avisa quando o <script type=module> do app falha ao carregar", () => {
  const b = load();
  const errorListener = b.listeners.find((l) => l.type === "error");
  assert.ok(errorListener, "ouve erros de carregamento");
  assert.equal(errorListener!.capture, true, "fase de captura: erro de <script> não borbulha");
  b.fire({ tagName: "SCRIPT", type: "module", src: "http://mac/app.js?v=1" });
  assert.equal(b.status.hidden, false);
  assert.match(b.status.textContent, /npm run update/);
});

test("boot-check ignora outros erros e não usa timer (sem alarme falso em rede lenta)", () => {
  const b = load();
  b.fire({ tagName: "IMG", src: "x.png" });
  b.fire({ tagName: "SCRIPT", type: "", src: "/vendor/xterm.js" });
  assert.equal(b.status.hidden, true);
  assert.equal(b.status.textContent, "");
  assert.equal(b.timers.length, 0, "nada de setTimeout");
  assert.doesNotMatch(src, /setTimeout|innerHTML/);
});
