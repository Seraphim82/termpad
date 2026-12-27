import { test } from "node:test";
import assert from "node:assert/strict";
import type { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { collectServiceEnv, buildPlistXml, plistEnv } from "../src/launchd.ts";
import { buildUnit, unitEnv, unitPathForHome } from "../src/systemd.ts";
import { plistPathForHome } from "../src/launchd.ts";
import { applyUpdate, restartService, serverAnswers, serviceEnv, serviceFailure, serviceLogCursor, updateRestartEnv } from "../src/package-update.ts";
import { idioma, setIdioma } from "../src/idioma.ts";

const opts = { nodePath: "/app/runtime/bin/node", entryPath: "/app/src/main.ts", workingDir: "/app", homeDir: "/home/teste", logDir: "/home/teste/.termpad" };
for (const mac of [false, true]) test(`update preserva HTTPS desligado no ${mac ? "Mac" : "Linux"}`, async () => {
  const encode = (env: Record<string, string>) => mac ? buildPlistXml({ ...opts, env }) : buildUnit({ ...opts, env });
  const decode = mac ? plistEnv : unitEnv;
  const previous = { TERMPAD_HOST: "127.0.0.1", TERMPAD_PORT: "8765", TERMPAD_PUBLIC_URL: "https://teste.exemplo.ts.net" };
  let service = encode(previous);
  const addresses = ["100.64.0.10"];
  const run = ((_file: string, _args: string[], options: { env?: NodeJS.ProcessEnv }) => {
    // Mesmo caminho puro dos dois instaladores, sem HTTPS ativo. Nunca roda service.ts ou um gerenciador real.
    service = encode(collectServiceEnv(options.env ?? {}, addresses, null, decode(service)));
    return Buffer.alloc(0);
  }) as typeof execFileSync;
  await restartService("/app", { run, readEnv: () => decode(service), addresses: () => addresses, answers: async () => true });
  const after = decode(service);
  for (const [k, v] of Object.entries(previous)) assert.equal(after[k], v, k);
});

test("update não herda endereço da aba e na dúvida fica no loopback; install explícito continua detectando", () => {
  const ambient = { TERMPAD_HOST: "0.0.0.0", TERMPAD_PORT: "9999", TERMPAD_PUBLIC_URL: "https://outra.exemplo.ts.net", PATH: "/bin" };
  const uncertain: (Record<string, string> | null)[] = [null, {}, { TERMPAD_HOST: "" }, { TERMPAD_HOST: "0" }, { TERMPAD_HOST: "127.1" }];
  for (const previous of uncertain) {
    const env = updateRestartEnv(previous, ambient);
    assert.equal(env.TERMPAD_HOST, "127.0.0.1");
    assert.equal(env.TERMPAD_PORT, "7681");
    assert.equal(env.TERMPAD_PUBLIC_URL, undefined);
    assert.equal(env.PATH, "/bin");
  }
  for (const host of ["0.0.0.0", "::", "::1", "localhost", "100.64.0.10", "teste.exemplo.ts.net", "meu-host"]) {
    assert.equal(updateRestartEnv({ TERMPAD_HOST: host }, {}).TERMPAD_HOST, host);
  }
  assert.equal(collectServiceEnv({}, ["100.64.0.10"], null, { TERMPAD_HOST: "127.0.0.1" }).TERMPAD_HOST, "100.64.0.10");
});

test("confirma resposta somente no bind escolhido, incluindo IPv6; IP Tailscale ausente espera pela rede", async () => {
  const run = (() => Buffer.alloc(0)) as unknown as typeof execFileSync;
  for (const [host, probe] of [["0.0.0.0", "127.0.0.1"], ["::", "::1"], ["::1", "::1"], ["teste.exemplo.ts.net", "teste.exemplo.ts.net"]]) {
    let called = false;
    assert.equal(await restartService("/app", { previousEnv: { TERMPAD_HOST: host!, TERMPAD_PORT: "8765" }, run, addresses: () => [], answers: async (p, h) => { called = true; assert.equal(p, 8765); assert.deepEqual(h, [probe]); return true; } }), true);
    assert.equal(called, true);
  }
  assert.equal(await restartService("/app", { previousEnv: { TERMPAD_HOST: "100.64.0.10" }, run, addresses: () => [], answers: async () => assert.fail("não verifica um endereço Tailscale ausente") }), true);
  for (const host of ["127.0.0.1", "::1"]) {
    const server = createServer((_req, res) => res.end("ok"));
    try {
      await new Promise<void>((resolve) => server.listen(0, host, resolve));
      assert.equal(await serverAnswers((server.address() as AddressInfo).port, [host]), true);
    } finally { await new Promise<void>((resolve) => server.close(() => resolve())); }
  }
});

for (const mac of [false, true]) test(`snapshot e rollback preservam endereço no ${mac ? "Mac" : "Linux"}`, async () => {
  const dir = mkdtempSync(join(tmpdir(), "termpad-update-address-"));
  const app = join(dir, "app"); const work = join(dir, ".termpad-instalando.teste");
  const file = mac ? plistPathForHome(dir) : unitPathForHome(dir);
  const encode = (env: Record<string, string>) => mac ? buildPlistXml({ ...opts, entryPath: join(app, "src/main.ts"), env }) : buildUnit({ ...opts, entryPath: join(app, "src/main.ts"), env });
  const decode = mac ? plistEnv : unitEnv;
  const previous = { TERMPAD_HOST: "127.0.0.1", TERMPAD_PORT: "8765", TERMPAD_PUBLIC_URL: "https://teste.exemplo.ts.net" };
  try {
    mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, encode(previous));
    mkdirSync(app); writeFileSync(join(app, "version"), "old");
    mkdirSync(join(work, "termpad"), { recursive: true }); writeFileSync(join(work, "termpad", "version"), "new");
    const snapshot = serviceEnv(app, mac ? "darwin" : "linux", dir)!;
    assert.ok(snapshot); assert.equal(serviceEnv("/outra/pasta", mac ? "darwin" : "linux", dir), null);
    const versions: string[] = []; const checked: unknown[] = [];
    const run = ((_file: string, _args: string[], options: { env: NodeJS.ProcessEnv }) => {
      const next = collectServiceEnv(options.env, ["100.64.0.10"], null, decode(readFileSync(file, "utf8")));
      writeFileSync(file, encode(next));
      for (const [k, v] of Object.entries(previous)) assert.equal(next[k], v);
      versions.push(readFileSync(join(app, "version"), "utf8")); return Buffer.alloc(0);
    }) as typeof execFileSync;
    assert.equal(await applyUpdate(app, work, () => restartService(app, {
      previousEnv: snapshot, run, addresses: () => ["100.64.0.10"], home: dir,
      answers: async (port, hosts) => { checked.push([port, hosts]); return versions.length === 2; },
    }), () => {}), false);
    assert.deepEqual(versions, ["new", "old"]);
    assert.deepEqual(checked, [[8765, ["127.0.0.1"]], [8765, ["127.0.0.1"]]]);
    assert.equal(readFileSync(join(app, "version"), "utf8"), "old");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("falha conhecida na mensagem final PT/EN, sem repassar log ou erro da CLI; ignora erro velho", async () => {
  const lang = idioma();
  const dir = mkdtempSync(join(tmpdir(), "termpad-update-reason-"));
  mkdirSync(join(dir, ".termpad"));
  const log = join(dir, ".termpad", "server.err.log");
  try {
    writeFileSync(log, "Porta 8765 ocupada.\n");
    assert.equal(serviceFailure(serviceLogCursor(dir), 8765), null);
    for (const language of ["pt", "en"] as const) {
      setIdioma(language);
      const app = join(dir, language); const work = join(dir, `.termpad-instalando.${language}`);
      mkdirSync(app); mkdirSync(join(work, "termpad"), { recursive: true });
      let reason: string | null = null; const messages: string[] = [];
      const run = (() => { appendFileSync(log, "Porta 8765 ocupada. token=privado https://privado.invalid/#t=privado\n"); throw new Error("https://privado.invalid/#t=privado"); }) as unknown as typeof execFileSync;
      const ok = await applyUpdate(app, work, () => restartService(app, { previousEnv: { TERMPAD_HOST: "127.0.0.1", TERMPAD_PORT: "8765" }, run, home: dir, onFailure: (r) => { reason = r; } }), (s) => messages.push(s), () => reason);
      assert.equal(ok, false);
      assert.match(messages.at(-1)!, language === "pt" ? /Porta 8765 ocupada/ : /Port 8765 is already in use/);
      assert.doesNotMatch(messages.join("\n"), /privado|https:|token=/);
    }
    const cursor = serviceLogCursor(dir);
    appendFileSync(log, "falha sem causa identificada\n");
    assert.equal(serviceFailure(cursor, 8765), null);
  } finally { setIdioma(lang); rmSync(dir, { recursive: true, force: true }); }
});
