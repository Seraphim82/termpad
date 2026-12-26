/** Serviço no Linux (item 10): unit do systemd e comandos, sem tocar no systemd real. */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildUnit, missingUnitNodeWarning, quoteExecArg, quoteUnitValue, readUnitStatus, type Run, startUnit,
  unitEnv, unitHasFixedToken, unitNodePath, unitPathForHome, userBusEnv,
} from "../src/systemd.ts";
import { buildUpdatePlan, updateFailureHint } from "../src/update.ts";
import { buildUninstallPlan } from "../src/uninstall.ts";
import { defaultShell } from "../src/config.ts";
import { shellEnv } from "../src/pty.ts";

const base = { nodePath: "/opt/node/bin/node", entryPath: "/home/u/termpad/src/main.ts", workingDir: "/home/u/termpad", homeDir: "/home/u", logDir: "/home/u/.termpad" };

test("unit: caminho do usuário, reinício automático, logs privados e ambiente do serviço", () => {
  assert.equal(unitPathForHome("/home/u"), "/home/u/.config/systemd/user/termpad.service");
  const u = buildUnit({ ...base, env: { TERMPAD_HOST: "100.64.0.10" } });
  for (const line of [
    'ExecStart="/opt/node/bin/node" "/home/u/termpad/src/main.ts"', "WorkingDirectory=/home/u/termpad", "Restart=always",
    "StartLimitIntervalSec=0", "OOMPolicy=continue", "UMask=0077", "WantedBy=default.target", 'Environment="TERMPAD_DAEMON=1"',
    'Environment="TERMPAD_HOST=100.64.0.10"', "StandardOutput=append:/home/u/.termpad/server.log",
  ]) assert.ok(u.split("\n").includes(line), line);
  assert.match(u, /Environment="PATH=\/opt\/node\/bin:/, "a pasta do Node vem primeiro");
  assert.doesNotMatch(u, /^User=|sudo/m);
});

test("unit: espaço, aspas, %, $ e barra não viram sintaxe do systemd", () => {
  assert.equal(quoteUnitValue('a "b" 100% \\'), '"a \\"b\\" 100%% \\\\"');
  assert.equal(quoteExecArg("/x/$HOME/n"), '"/x/$$HOME/n"');
  const nodePath = '/home/u/meu $dir 50%/"n"/node';
  assert.equal(unitNodePath(buildUnit({ ...base, nodePath })), nodePath, "ida e volta");
});

test("unit: quebra de linha (diretiva injetada) e caminho relativo são recusados", () => {
  assert.throws(() => buildUnit({ ...base, env: { TERMPAD_CWD: "/x\nExecStartPre=/bin/mal" } }), /quebra de linha/);
  assert.throws(() => buildUnit({ ...base, workingDir: "/x\ny" }), /quebra de linha/);
  assert.throws(() => buildUnit({ ...base, nodePath: "node" }), /caminho completo/);
});

test("unit: token fixo e Node sumido são percebidos", () => {
  assert.equal(unitHasFixedToken(buildUnit(base)), false);
  assert.equal(unitHasFixedToken(buildUnit({ ...base, env: { TERMPAD_TOKEN: "x" } })), true);
  assert.equal(missingUnitNodeWarning(buildUnit(base), () => true), null);
  assert.match(missingUnitNodeWarning(buildUnit(base), () => false)!, /service:install/);
  assert.equal(missingUnitNodeWarning("lixo", () => false), null);
});

const fake = (fail: string[] = [], stdout = "") => {
  const calls: string[] = [];
  const run: Run = (file, args) => {
    const line = [file.split("/").at(-1), ...args].join(" ");
    calls.push(line);
    const bad = fail.some((f) => line.includes(f));
    return { ok: !bad, stdout, stderr: bad ? "falhou\n" : "" };
  };
  return { calls, run };
};

test("instalar: sempre --user, sem sudo, e o restart é o último (pode encerrar a própria aba)", () => {
  const { calls, run } = fake();
  assert.deepEqual(startUnit(run), { linger: true });
  assert.deepEqual(calls, [
    "systemctl --user daemon-reload", "systemctl --user enable termpad.service", "loginctl enable-linger", "systemctl --user restart termpad.service",
  ]);
});

test("instalar: sem permissão para o linger ainda inicia e avisa; falha do systemd vira erro", () => {
  const a = fake(["enable-linger"]);
  assert.deepEqual(startUnit(a.run), { linger: false });
  assert.match(a.calls.at(-1)!, /restart/);
  assert.throws(() => startUnit(fake(["daemon-reload"]).run), /falhou/);
  assert.throws(() => startUnit(fake(["restart"]).run), /falhou/);
});

test("status: lê o systemctl show; sem resposta = null", () => {
  assert.deepEqual(readUnitStatus(fake([], "MainPID=42\nLoadState=loaded\nActiveState=active\nSubState=running\n").run), { installed: true, active: "active", sub: "running", pid: 42 });
  assert.equal(readUnitStatus(fake([], "MainPID=0\nLoadState=not-found\nActiveState=inactive\nSubState=dead\n").run)!.installed, false);
  assert.equal(readUnitStatus(fake(["show"]).run), null);
});

test("userBusEnv completa o XDG_RUNTIME_DIR só quando falta e a pasta existe", () => {
  assert.equal(userBusEnv({}, 1001, () => true).XDG_RUNTIME_DIR, "/run/user/1001");
  assert.equal(userBusEnv({}, 1001, () => false).XDG_RUNTIME_DIR, undefined);
  assert.equal(userBusEnv({ XDG_RUNTIME_DIR: "/x" }, 1001, () => true).XDG_RUNTIME_DIR, "/x");
});

test("update e uninstall reconhecem o serviço do Linux", () => {
  const steps = buildUpdatePlan({ isMac: false, hasServicePlist: false, hasSystemdUnit: true, nodePath: "/n", projectDir: "/p" });
  assert.deepEqual(steps.map((s) => s.key), ["pull", "ci", "service"]);
  assert.match(steps[2]!.label, /systemd/);
  assert.match(updateFailureHint("ci", "linux"), /build-essential/);
  assert.doesNotMatch(updateFailureHint("ci", "darwin"), /build-essential/);
  const s = { hasServicePlist: false, tailscaleServeUrl: null, hooksInstalled: false, stateDirExists: true };
  assert.deepEqual(buildUninstallPlan({ ...s, isMac: false, hasSystemdUnit: true }), ["service", "state"]);
  assert.deepEqual(buildUninstallPlan({ ...s, isMac: true, hasSystemdUnit: true }), ["state"], "no Mac a unit não conta");
});

test("defaultShell: no Linux vem do cadastro do usuário; no Mac segue o zsh", () => {
  assert.equal(defaultShell("darwin", () => "/bin/bash"), "/bin/zsh");
  assert.equal(defaultShell("linux", () => "/usr/bin/fish"), "/usr/bin/fish");
  for (const bad of ["/usr/sbin/nologin", "/bin/false", "", null]) assert.equal(defaultShell("linux", () => bad), "/bin/bash", String(bad));
  assert.equal(defaultShell("linux", () => { throw new Error("sem cadastro"); }), "/bin/bash");
});

test("idioma das abas: sem LANG, o Linux usa o C.UTF-8 (o pt_BR pode não existir); o do usuário manda", () => {
  assert.equal(shellEnv({}, undefined, "linux").LANG, "C.UTF-8");
  assert.equal(shellEnv({}, undefined, "darwin").LANG, "pt_BR.UTF-8");
  assert.equal(shellEnv({ LANG: "pt_BR.UTF-8" }, undefined, "linux").LANG, "pt_BR.UTF-8");
});

test("unitEnv lê de volta o ambiente da unit (o endereço sobrevive a atualizar sem Tailscale)", () => {
  const env = { TERMPAD_HOST: "127.0.0.1", TERMPAD_PUBLIC_URL: "https://mini.tail9.ts.net", TERMPAD_CWD: '/a "b" 50% \\c' };
  const back = unitEnv(buildUnit({ ...base, env }));
  for (const [k, v] of Object.entries(env)) assert.equal(back[k], v, k);
  assert.deepEqual(unitEnv("lixo"), {});
});
