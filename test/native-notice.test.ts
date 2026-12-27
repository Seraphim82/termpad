import { test } from "node:test";
import assert from "node:assert/strict";
// @ts-ignore: lógica do navegador executada diretamente no Node.
import { nativeNoticeStep } from "../public/keys.js";

const base = {
  isNativeApp: true, connected: true, configReady: true, seen: false,
  busy: false, visible: true, ntfy: { enabled: false, topic: null }, confirmedTopic: null,
};

test("escolha nativa: oferece mesmo com ntfy desligado ou ligado por outro aparelho", () => {
  assert.equal(nativeNoticeStep(base), "choose");
  assert.equal(nativeNoticeStep({ ...base, ntfy: { enabled: true, topic: "canal-ficticio" } }), "choose");
  assert.equal(nativeNoticeStep({ ...base, ntfy: { enabled: true, topic: "novo" }, confirmedTopic: "antigo" }), "choose");
});

test("escolha nativa: quem confirmou o canal atual não recebe painel ao atualizar", () => {
  assert.equal(nativeNoticeStep({ ...base, ntfy: { enabled: true, topic: "ficticio" }, confirmedTopic: "ficticio" }), null);
  assert.equal(nativeNoticeStep({ ...base, ntfy: { enabled: false, topic: "ficticio" }, confirmedTopic: "ficticio" }), "choose");
});

test("escolha nativa: espera acesso, configuração válida, tela livre e conexão real", () => {
  for (const change of [
    { connected: false }, { configReady: false }, { busy: true }, { visible: false },
    { seen: true }, { isNativeApp: false },
  ]) assert.equal(nativeNoticeStep({ ...base, ...change }), null, JSON.stringify(change));
});

test("escolha nativa: preferência pertence ao endereço e sobrevive a reconectar/reabrir", () => {
  const seen = new Map<string, boolean>();
  for (const server of ["mac.example", "linux.example", "mac.example"]) {
    const before = seen.has(server);
    assert.equal(nativeNoticeStep({ ...base, seen: before }), before ? null : "choose");
    seen.set(server, true);
    assert.equal(nativeNoticeStep({ ...base, seen: seen.has(server) }), null);
  }
});
