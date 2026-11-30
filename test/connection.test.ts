import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { resolveRoute } from "../src/static.ts";
// @ts-ignore: módulo JS do navegador.
import { describeConnection } from "../public/connection.js";

// WebSocket.readyState: 0 CONNECTING, 1 OPEN, 2 CLOSING, 3 CLOSED
test("describeConnection: socket aberto = Mac online (luz verde)", () => {
  const c = describeConnection({ readyState: 1, browserOnline: true });
  assert.equal(c.state, "online");
  assert.equal(c.text, "online");
  assert.match(c.title, /Mac conectado/);
});

test("describeConnection: abrindo conexão = conectando (luz amarela)", () => {
  const c = describeConnection({ readyState: 0, browserOnline: true });
  assert.equal(c.state, "connecting");
  assert.equal(c.text, "conectando");
});

test("describeConnection: socket fechado ou inexistente = Mac offline (luz vermelha)", () => {
  for (const readyState of [2, 3, null, undefined]) {
    const c = describeConnection({ readyState, browserOnline: true });
    assert.equal(c.state, "offline", String(readyState));
    assert.equal(c.text, "offline");
    assert.match(c.title, /Mac desligado|sem resposta/);
  }
});

test("describeConnection: iPad sem internet tem prioridade e explica a causa", () => {
  const c = describeConnection({ readyState: 1, browserOnline: false });
  assert.equal(c.state, "offline");
  assert.match(c.title, /iPad sem internet/);
});

test("describeConnection só devolve estados conhecidos (usados como classe CSS)", () => {
  const states = new Set(
    [0, 1, 2, 3, null].flatMap((r) => [true, false].map((o) => describeConnection({ readyState: r, browserOnline: o }).state)),
  );
  for (const s of states) assert.ok(["online", "connecting", "offline"].includes(s), s);
});

test("connection.js é servido pela lista fechada de estáticos e o indicador está no HTML ao lado da lupa", () => {
  const route = resolveRoute("/connection.js?v=x");
  assert.ok(route, "rota /connection.js");
  assert.ok(existsSync(route!.path));
  const html = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
  const conn = html.indexOf('id="conn"');
  const search = html.indexOf('id="search-btn"');
  assert.ok(conn > 0 && conn < search, "indicador logo antes da lupa");
  assert.match(html, /id="conn"[^>]*role="status"/);
  const app = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
  assert.match(app, /from "\.\/connection\.js\?v=__VERSION__"/);
  // A função que atualiza a luz precisa existir (node --check não pega referência indefinida).
  assert.match(app, /function syncConnIndicator\(\)/);
  assert.match(app, /connTextEl\.textContent = c\.text/);
  // Regra do projeto: nada de innerHTML com dados dinâmicos.
  assert.doesNotMatch(app, /conn\w*\.innerHTML/);
});
