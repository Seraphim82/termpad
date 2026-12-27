/** Versão 2.5, item 2: o app do iPad ligado a um servidor Linux. A lógica do Swift está em swift-logic.test.ts. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { applyHostName } from "../src/static.ts";
// @ts-ignore: módulo JS do navegador, testado direto no Node.
import { redeployStartMessage } from "../public/redeploy.js";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const content = read("ios/Termpad/ContentView.swift");

test("app: o sistema vem do cabeçalho do servidor e fica guardado no perfil", () => {
  assert.match(content, /http\.value\(forHTTPHeaderField: "X-Termpad-Platform"\)/);
  assert.match(content, /vault\.setPlatform\(platform, for: profile\.id\)/);
  assert.match(read("src/server.ts"), /setHeader\("X-Termpad-Platform"/);
});

test("app ligado ao Linux: não pede reinstalação ao servidor, explica antes", () => {
  const fn = content.slice(content.indexOf("private func requestRedeploy()"), content.indexOf("private var appVersion"));
  const guard = fn.indexOf("guard profile.system == .mac else");
  assert.ok(guard > 0 && guard < fn.indexOf("URLSession.shared"), "a explicação vem antes do pedido");
  assert.match(content, /if activeSystem == \.mac \{\s*Button\("Reinstalar agora"\)/);
  assert.match(content, /if system == \.mac \{ await checkLastRedeployStatus\(profile: profile\) \}/);
});

test("página: o aviso de que só o Mac reinstala continua falando do Mac também no Linux", async () => {
  assert.equal(redeployStartMessage(503), "Este servidor não reinstala o app: isso só funciona no Mac com Xcode.");
  const linux = applyHostName(read("public/redeploy.js"), "linux");
  const mod = await import(`data:text/javascript,${encodeURIComponent(linux)}`);
  assert.equal(mod.redeployStartMessage(503), "Este servidor não reinstala o app: isso só funciona no Mac com Xcode.");
  assert.equal(mod.redeployStartMessage(202), "O servidor começou. Leva de 1 a 2 minutos…");
});
