import { test } from "node:test";
import assert from "node:assert/strict";
import { buildUpdatePlan } from "../src/update.ts";

test("buildUpdatePlan inclui reinício do launchd no macOS quando serviço está instalado", () => {
  const macWithSvc = buildUpdatePlan({
    isMac: true,
    hasServicePlist: true,
    nodePath: "/opt/homebrew/bin/node",
    projectDir: "/proj",
  });
  assert.equal(macWithSvc.length, 3);
  assert.deepEqual(macWithSvc[0]?.args, ["pull", "--ff-only"]);
  assert.deepEqual(macWithSvc[1]?.args, ["ci"]);
  assert.deepEqual(macWithSvc[2]?.args, ["/proj/src/service.ts", "install"]);

  const macNoSvc = buildUpdatePlan({ isMac: true, hasServicePlist: false, projectDir: "/proj" });
  assert.equal(macNoSvc.length, 2);

  const linux = buildUpdatePlan({ isMac: false, hasServicePlist: true, projectDir: "/proj" });
  assert.equal(linux.length, 2);
});

test("cada passo do update tem uma chave estável (usada nas mensagens de erro)", async () => {
  const plan = buildUpdatePlan({ isMac: true, hasServicePlist: true, nodePath: "/n", projectDir: "/p" });
  assert.deepEqual(plan.map((s) => s.key), ["pull", "ci", "service"]);
});

test("updateFailureHint explica o que fazer em vez de mostrar o erro técnico", async () => {
  const { updateFailureHint } = await import("../src/update.ts");
  const pull = updateFailureHint("pull");
  assert.match(pull, /git status/);
  assert.match(pull, /git stash/);
  assert.match(updateFailureHint("ci"), /npm ci/);
  assert.match(updateFailureHint("service"), /npm run setup/);
});

test("versionChangeHint lembra o ios:deploy só quando a versão muda", async () => {
  const { versionChangeHint } = await import("../src/update.ts");
  assert.equal(versionChangeHint("1.4.0", "1.4.0"), null);
  assert.equal(versionChangeHint(null, "1.4.0"), null);
  const msg = versionChangeHint("1.3.0", "1.4.0");
  assert.ok(msg);
  assert.match(msg!, /1\.3\.0.*1\.4\.0/);
  assert.match(msg!, /npm run ios:deploy/);
});

test("tailscaleOffHint avisa no fim só com serviço instalado e Tailscale desligado", async () => {
  const { tailscaleOffHint } = await import("../src/update.ts");
  assert.match(tailscaleOffHint(true, ["192.168.1.50"])!, /Tailscale está desligado/);
  assert.equal(tailscaleOffHint(true, ["100.88.1.2"]), null);
  assert.equal(tailscaleOffHint(false, ["192.168.1.50"]), null);
});
