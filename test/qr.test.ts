import { test } from "node:test";
import assert from "node:assert/strict";
import { buildTermpadUrl, pickPrimaryAddress, renderTerminalQr } from "../src/qr.ts";

test("pickPrimaryAddress prefere Tailscale (100.x) quando disponível", () => {
  assert.equal(pickPrimaryAddress(["192.168.1.10", "100.88.1.2"]), "100.88.1.2");
  assert.equal(pickPrimaryAddress(["192.168.1.10", "10.0.0.5"]), "192.168.1.10");
  assert.equal(pickPrimaryAddress([]), null);
});

test("buildTermpadUrl coloca o token no fragmento", () => {
  assert.equal(
    buildTermpadUrl("100.64.0.1", 7681, "abc123"),
    "http://100.64.0.1:7681/#t=abc123",
  );
});

test("renderTerminalQr gera matriz Unicode escaneável", async () => {
  const qr = await renderTerminalQr("http://192.168.1.10:7681/#t=token123");
  assert.ok(qr.split("\n").length >= 10);
  assert.match(qr, /[█▀▄]/);
});
