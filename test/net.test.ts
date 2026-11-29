import { test } from "node:test";
import assert from "node:assert/strict";
import { findTailscaleIp, isTailscaleIp } from "../src/net.ts";

test("isTailscaleIp aceita apenas a faixa CGNAT 100.64.0.0/10", () => {
  assert.equal(isTailscaleIp("100.64.0.0"), true);
  assert.equal(isTailscaleIp("100.64.0.1"), true);
  assert.equal(isTailscaleIp("100.100.100.100"), true);
  assert.equal(isTailscaleIp("100.127.255.255"), true);

  // Fora da faixa /10 (IPs públicos 100.x não são Tailscale)
  assert.equal(isTailscaleIp("100.0.0.1"), false);
  assert.equal(isTailscaleIp("100.1.2.3"), false);
  assert.equal(isTailscaleIp("100.63.255.255"), false);
  assert.equal(isTailscaleIp("100.128.0.0"), false);
  assert.equal(isTailscaleIp("100.255.255.255"), false);

  // Outras faixas e entradas malformadas
  assert.equal(isTailscaleIp("192.168.1.10"), false);
  assert.equal(isTailscaleIp("127.0.0.1"), false);
  assert.equal(isTailscaleIp("100.64.0.256"), false);
  assert.equal(isTailscaleIp("100.064.0.1"), false);
  assert.equal(isTailscaleIp("100.64.0"), false);
  assert.equal(isTailscaleIp("100.64.0.1.2"), false);
  assert.equal(isTailscaleIp(""), false);
});

test("findTailscaleIp ignora 100.1.2.3 e seleciona o IP real do Tailscale", () => {
  assert.equal(findTailscaleIp(["192.168.1.10", "100.1.2.3", "100.88.1.2"]), "100.88.1.2");
  assert.equal(findTailscaleIp(["192.168.1.10", "100.1.2.3"]), null);
});
