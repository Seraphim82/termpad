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

// ---------------------------------------------------------------- etapa 4: avisos no instalador
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ipadNextSteps, setupClaudeNotify } from "../src/setup.ts";

function sandbox() {
  const dir = mkdtempSync(join(tmpdir(), "termpad-setup-"));
  const claudeDir = join(dir, ".claude");
  const lines: string[] = [];
  const asked: string[] = [];
  return {
    dir,
    claudeDir,
    lines,
    asked,
    run: (answer: boolean) =>
      setupClaudeNotify({
        claudeDir,
        projectDir: "/proj/termpad",
        nodePath: "/opt/homebrew/bin/node",
        confirm: async (q) => (asked.push(q), answer),
        log: (l) => lines.push(l),
      }),
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}

test("instalador: sem Claude Code no Mac só explica, sem perguntar nem criar nada", async () => {
  const s = sandbox();
  try {
    assert.equal(await s.run(true), "no_claude");
    assert.equal(s.asked.length, 0);
    assert.match(s.lines.join("\n"), /npm run notify:setup/);
    assert.deepEqual(readdirSync(s.dir), [], "não cria ~/.claude");
  } finally {
    s.cleanup();
  }
});

test("instalador: pergunta, instala os 3 hooks com backup e preserva o resto", async () => {
  const s = sandbox();
  try {
    mkdirSync(s.claudeDir);
    const file = join(s.claudeDir, "settings.json");
    writeFileSync(file, JSON.stringify({ model: "opus", hooks: { PreToolUse: [{ hooks: [{ type: "command", command: "meu-hook" }] }] } }));
    assert.equal(await s.run(true), "installed");
    assert.equal(s.asked.length, 1);
    const data = JSON.parse(readFileSync(file, "utf8"));
    assert.equal(data.model, "opus");
    assert.equal(data.hooks.PreToolUse[0].hooks[0].command, "meu-hook");
    assert.match(JSON.stringify(data.hooks.Stop), /claude-hook\.ts/);
    assert.match(JSON.stringify(data.hooks.Notification), /claude-hook\.ts waiting/);
    assert.match(JSON.stringify(data.hooks.PermissionRequest), /claude-hook\.ts approve","timeout":100/);
    assert.ok(readdirSync(s.claudeDir).some((f) => f.startsWith("settings.json.") && f !== "settings.json"), "backup ao lado");

    // rodar o setup de novo: não pergunta de novo nem duplica
    s.asked.length = 0;
    assert.equal(await s.run(true), "already");
    assert.equal(s.asked.length, 0);
  } finally {
    s.cleanup();
  }
});

test("instalador: recusar não mexe em nada; settings.json quebrado não derruba o setup", async () => {
  const s = sandbox();
  try {
    mkdirSync(s.claudeDir);
    const file = join(s.claudeDir, "settings.json");
    writeFileSync(file, '{"model":"opus"}');
    assert.equal(await s.run(false), "declined");
    assert.equal(readFileSync(file, "utf8"), '{"model":"opus"}');
    assert.match(s.lines.join("\n"), /sino 🔕/);

    writeFileSync(file, "{ quebrado");
    assert.equal(await s.run(true), "error");
    assert.equal(readFileSync(file, "utf8"), "{ quebrado", "arquivo do usuário intacto");
    assert.match(s.lines.at(-1) ?? "", /Nada foi alterado/);
  } finally {
    s.cleanup();
  }
});

test("instalador: próximos passos no iPad falam do QR de 3 minutos, do ícone e do leitor no ícone", () => {
  const https = ipadNextSteps(true).join("\n");
  assert.match(https, /3 minutos/);
  assert.match(https, /npm run qr/);
  assert.match(https, /Preparar ícone/);
  assert.match(https, /Ativar avisos/);
  assert.match(https, /Ler QR Code/);
  const http = ipadNextSteps(false).join("\n");
  assert.match(http, /HTTPS do Tailscale/);
  assert.doesNotMatch(http, /Preparar ícone/, "sem HTTPS o ícone não recebe avisos: não promete");
});
