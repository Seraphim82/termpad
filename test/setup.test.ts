import { test } from "node:test";
import assert from "node:assert/strict";
import { evaluateSetupEnvironment } from "../src/setup.ts";

test("evaluateSetupEnvironment detecta Node >= 23.6 e estados do Tailscale", () => {
  const ok = evaluateSetupEnvironment({
    nodeVersion: "v24.1.0",
    platform: "darwin",
    addresses: ["192.168.1.50", "100.64.0.10"],
    tailscaleInstalled: true,
    hasBrew: true,
  });
  assert.equal(ok.nodeOk, true);
  assert.equal(ok.isMac, true);
  assert.equal(ok.tailscaleIp, "100.64.0.10");
  assert.equal(ok.tailscaleState, "connected");
  assert.equal(ok.hasBrew, true);
  assert.equal(ok.recommendedHost, "100.64.0.10");

  const disconnected = evaluateSetupEnvironment({
    nodeVersion: "v23.6.0",
    platform: "darwin",
    addresses: ["192.168.1.50"],
    tailscaleInstalled: true,
    hasBrew: true,
  });
  assert.equal(disconnected.nodeOk, true);
  assert.equal(disconnected.tailscaleIp, null);
  assert.equal(disconnected.tailscaleState, "installed_disconnected");
  assert.equal(disconnected.recommendedHost, "127.0.0.1");

  const notInstalled = evaluateSetupEnvironment({
    nodeVersion: "v24.0.0",
    platform: "darwin",
    addresses: ["192.168.1.50"],
    tailscaleInstalled: false,
    hasBrew: false,
  });
  assert.equal(notInstalled.tailscaleState, "not_installed");
  assert.equal(notInstalled.hasBrew, false);

  const old = evaluateSetupEnvironment({
    nodeVersion: "v22.14.0",
    platform: "linux",
    addresses: [],
  });
  assert.equal(old.nodeOk, false);
  assert.equal(old.isMac, false);
  assert.equal(old.tailscaleState, "not_installed");
});
