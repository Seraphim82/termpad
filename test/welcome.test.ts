/** Boas-vindas no iPad: Tela de Início (Safari), entrada já conectada (ícone) e avisos. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
// @ts-ignore: módulo JS do navegador, testado direto no Node.
import { formatCountdown, isAppleTouchDevice, parseAccessInput, welcomeStep } from "../public/keys.js";

const IPAD_SAFARI =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148";

test("iPad/iPhone: o iPad finge ser Mac, o toque entrega; Mac de verdade não", () => {
  assert.equal(isAppleTouchDevice({ userAgent: IPAD_SAFARI, maxTouchPoints: 5 }), true);
  assert.equal(isAppleTouchDevice({ userAgent: IPAD_SAFARI, maxTouchPoints: 0 }), false, "Mac sem toque");
  assert.equal(isAppleTouchDevice({ userAgent: IPHONE, maxTouchPoints: 5 }), true);
  assert.equal(isAppleTouchDevice({ userAgent: "Mozilla/5.0 (Windows NT 10.0) Chrome/120", maxTouchPoints: 10 }), false);
});

const base = {
  connected: true,
  isNativeApp: false,
  standalone: false,
  appleTouch: true,
  pushMode: "install",
  pushOn: false,
  seenInstall: false,
  seenNotify: false,
};

test("boas-vindas: Safari do iPad conectado → guia da Tela de Início, uma vez só", () => {
  assert.equal(welcomeStep(base), "install");
  assert.equal(welcomeStep({ ...base, seenInstall: true }), null, "já visto");
  assert.equal(welcomeStep({ ...base, connected: false }), null, "sem acesso ainda: a tela de acesso vem antes");
  assert.equal(welcomeStep({ ...base, appleTouch: false }), null, "computador");
  assert.equal(welcomeStep({ ...base, pushMode: "unsupported" }), null, "sem HTTPS o ícone não receberia avisos");
});

test("boas-vindas: ícone da Tela de Início → oferece ligar avisos, só se ainda desligados", () => {
  const pwa = { ...base, standalone: true, pushMode: "webpush" };
  assert.equal(welcomeStep(pwa), "notify");
  assert.equal(welcomeStep({ ...pwa, pushOn: true }), null, "avisos já ligados");
  assert.equal(welcomeStep({ ...pwa, seenNotify: true }), null, "já visto");
  assert.equal(welcomeStep({ ...pwa, seenInstall: false, seenNotify: true }), null, "nunca manda instalar de novo dentro do ícone");
  assert.equal(welcomeStep({ ...pwa, pushMode: "unsupported" }), null);
  assert.equal(welcomeStep({ ...pwa, connected: false }), null);
});

test("boas-vindas: app nativo nunca mostra (tem a tela própria)", () => {
  assert.equal(welcomeStep({ ...base, isNativeApp: true, pushMode: "ntfy" }), null);
  assert.equal(welcomeStep({ ...base, isNativeApp: true, standalone: true, pushMode: "ntfy" }), null);
});

const CODE = "AbCdEfGhIjKlMnOpQr_-12";
const TOKEN = "x".repeat(32);

test("tela de acesso aceita código, link do QR, token e link antigo", () => {
  assert.deepEqual(parseAccessInput(CODE), { kind: "code", code: CODE });
  assert.deepEqual(parseAccessInput(`  ${CODE}\n`), { kind: "code", code: CODE }, "colado com espaços");
  assert.deepEqual(parseAccessInput(`https://mac.tail1234.ts.net/#p=${CODE}`), { kind: "code", code: CODE });
  assert.deepEqual(parseAccessInput(TOKEN), { kind: "token", token: TOKEN });
  assert.deepEqual(parseAccessInput(`https://mac.tail1234.ts.net/#t=${TOKEN}`), { kind: "token", token: TOKEN });
});

test("tela de acesso: vazio e lixo são recusados; link com #p= quebrado não vira token", () => {
  for (const bad of ["", "   ", "dois pedaços", "https://mac.ts.net/#p=curto", "https://mac.ts.net/", "https://mac.ts.net/#x=1"]) {
    assert.equal(parseAccessInput(bad), null, JSON.stringify(bad));
  }
  // @ts-ignore: entrada inesperada
  assert.equal(parseAccessInput(undefined), null);
  assert.deepEqual(parseAccessInput("A".repeat(23)), { kind: "token", token: "A".repeat(23) }, "23 caracteres não é código");
});

test("contagem regressiva m:ss, arredondando para cima e nunca negativa", () => {
  assert.equal(formatCountdown(180_000), "3:00");
  assert.equal(formatCountdown(179_001), "3:00");
  assert.equal(formatCountdown(179_000), "2:59");
  assert.equal(formatCountdown(9_000), "0:09");
  assert.equal(formatCountdown(1), "0:01");
  assert.equal(formatCountdown(0), "0:00");
  assert.equal(formatCountdown(-5_000), "0:00");
});

// ---- garantias no cliente (o fluxo roda no navegador; aqui checamos as regras no código) ----

const app = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");

test("o ícone recebe só o código de uso único: o token nunca vai para o endereço", () => {
  assert.match(app, /replaceState\(null, "", `\$\{location\.pathname\}\$\{location\.search\}#p=\$\{code\}`\)/);
  assert.doesNotMatch(app, /#t=\$\{/, "nenhum #t= montado com o token");
  assert.match(app, /apiFetch\("\/api\/pair\/new", \{ method: "POST" \}\)/, "código novo pede o token (rota autenticada)");
});

test("regressão: o #p= gravado no ícone não é gasto de novo a cada abertura, nem o separado pelo Safari", () => {
  const fn = /function shouldRedeemHashCode\(\) \{([\s\S]*?)\n\}/.exec(app)?.[1] ?? "";
  assert.match(fn, /if \(!token\) return true;/);
  assert.match(fn, /if \(standalone\) return false;/);
  assert.match(fn, /sessionStore\.get\(HANDOFF_KEY\) !== hashPairCode/);
  // sessionStore precisa existir antes do bootstrap (que roda já na carga do módulo).
  assert.ok(app.indexOf("const sessionStore") < app.indexOf("void (async () => {\n  if (shouldRedeemHashCode()"));
});

test("pedido de permissão de notificação continua direto no toque", () => {
  assert.match(app, /label: "Ativar avisos",\s*primary: true,\s*gesture: true/);
  assert.doesNotMatch(app.slice(app.indexOf("function showNotifyWelcome")), /innerHTML/);
});

test("regressão: depois de “Preparar ícone”, recarregar o Safari não repete as boas-vindas", () => {
  const fn = app.slice(app.indexOf("async function prepareHandoff"), app.indexOf("function showNotifyWelcome"));
  const saved = fn.indexOf("sessionStore.set(HANDOFF_KEY, code);");
  assert.ok(saved > 0);
  assert.ok(fn.indexOf('store.set(STORE.welcomeInstall, "1")') > saved, "marca como visto assim que o código é separado");
});
