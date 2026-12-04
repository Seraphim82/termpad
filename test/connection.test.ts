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

// @ts-ignore: módulo JS do navegador.
import { reconnectMessage, UNREACHABLE_HINT_MS } from "../public/connection.js";

test("reconectando: nos primeiros 30 s só a contagem (Wi-Fi piscou, serviço reiniciando)", () => {
  assert.equal(UNREACHABLE_HINT_MS, 30_000);
  assert.equal(reconnectMessage({ waitMs: 2000, offlineForMs: 0 }), "desconectado, reconectando em 2s… (toque para já)");
  assert.equal(reconnectMessage({ waitMs: 500, offlineForMs: 29_999 }), "desconectado, reconectando em 1s… (toque para já)");
  assert.doesNotMatch(reconnectMessage({ waitMs: 4000, offlineForMs: 10_000 }), /Tailscale/);
});

test("reconectando: depois de 30 s explica o que conferir (Tailscale no Mac e no iPad, sessão aberta)", () => {
  const m = reconnectMessage({ waitMs: 10_000, offlineForMs: 31_000 });
  assert.match(m, /Não consigo falar com o Mac há mais de 30 s/);
  assert.match(m, /Tailscale ligado no Mac e no iPad/);
  assert.match(m, /entre com a senha/);
  assert.match(m, /Tentando de novo em 10s \(toque para já\)/);
  assert.match(reconnectMessage({ waitMs: 10_000, offlineForMs: 5 * 60_000 + 1 }), /há 5 min/);
  assert.match(reconnectMessage({ waitMs: 10_000, offlineForMs: 60_000 }), /há 1 min/);
});

test("reconectando: entradas estranhas não quebram (NaN, negativo)", () => {
  assert.match(reconnectMessage({ waitMs: Number.NaN, offlineForMs: Number.NaN }), /reconectando em 1s/);
  assert.match(reconnectMessage({ waitMs: -5, offlineForMs: -1 }), /reconectando em 1s/);
});

test("app: marca quando perdeu o Mac, zera ao reconectar e usa a mensagem nova", () => {
  const app = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
  assert.match(app, /if \(!tab\.offlineSince\) tab\.offlineSince = Date\.now\(\);/);
  assert.match(app, /setTabStatus\(tab, reconnectMessage\(\{ waitMs: wait, offlineForMs: Date\.now\(\) - tab\.offlineSince \}\)\);/);
  assert.match(app, /tab\.attempt = 0;\n\s*tab\.offlineSince = 0;/, "conectou: volta a contar do zero");
  const css = readFileSync(new URL("../public/style.css", import.meta.url), "utf8");
  assert.match(css, /#status \{[^}]*max-width: min\(560px, calc\(100vw - 32px\)\)/, "mensagem longa não sai da tela");
});
