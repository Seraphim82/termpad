import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  buildPlistXml,
  collectServiceEnv,
  plistEnv,
  escapeXml,
  hardenLogPermissions,
  type LaunchctlResult,
  missingNodeWarning,
  plistHasFixedToken,
  plistNodePath,
  plistPathForHome,
  reloadLaunchdService,
  rotateLogIfOversized,
  SERVICE_LABEL,
  stableNodePath,
  unescapeXml,
} from "../src/launchd.ts";

test("escapeXml protege caracteres especiais", () => {
  assert.equal(escapeXml(`a&b <c> "d" 'e'`), "a&amp;b &lt;c&gt; &quot;d&quot; &apos;e&apos;");
});

test("plistPathForHome aponta para ~/Library/LaunchAgents", () => {
  assert.equal(
    plistPathForHome("/Users/dev"),
    `/Users/dev/Library/LaunchAgents/${SERVICE_LABEL}.plist`,
  );
});

test("buildPlistXml gera LaunchAgent completo com RunAtLoad, KeepAlive e logs", () => {
  const xml = buildPlistXml({
    nodePath: "/opt/homebrew/bin/node",
    entryPath: "/Users/dev/termpad/src/main.ts",
    workingDir: "/Users/dev/termpad",
    homeDir: "/Users/dev",
    logDir: "/Users/dev/.termpad",
    env: { TERMPAD_PORT: "7681" },
  });
  assert.match(xml, /<key>Label<\/key>\s*<string>com\.termpad\.server<\/string>/);
  assert.match(xml, /<string>\/opt\/homebrew\/bin\/node<\/string>/);
  assert.match(xml, /<string>\/Users\/dev\/termpad\/src\/main\.ts<\/string>/);
  assert.match(xml, /<key>RunAtLoad<\/key>\s*<true\/>/);
  assert.match(xml, /<key>KeepAlive<\/key>\s*<true\/>/);
  assert.match(xml, /<key>TERMPAD_PORT<\/key>\s*<string>7681<\/string>/);
  assert.match(xml, /<string>\/Users\/dev\/\.termpad\/server\.log<\/string>/);
  assert.doesNotMatch(xml, /caffeinate/);
});

test("buildPlistXml com keepAwake envolve o node com caffeinate -s", () => {
  const xml = buildPlistXml({
    nodePath: "/opt/homebrew/bin/node",
    entryPath: "/Users/dev/termpad/src/main.ts",
    workingDir: "/Users/dev/termpad",
    homeDir: "/Users/dev",
    logDir: "/Users/dev/.termpad",
    keepAwake: true,
  });
  assert.match(
    xml,
    /<string>\/usr\/bin\/caffeinate<\/string>\s*<string>-s<\/string>\s*<string>\/opt\/homebrew\/bin\/node<\/string>/,
  );
});

test("collectServiceEnv fixa IP do Tailscale em TERMPAD_HOST quando não definido", () => {
  const auto = collectServiceEnv({}, ["192.168.1.50", "100.88.1.2"]);
  assert.equal(auto.TERMPAD_HOST, "100.88.1.2");

  const xml = buildPlistXml({
    nodePath: "/opt/homebrew/bin/node",
    entryPath: "/Users/dev/termpad/src/main.ts",
    workingDir: "/Users/dev/termpad",
    homeDir: "/Users/dev",
    logDir: "/Users/dev/.termpad",
    env: auto,
  });
  assert.match(xml, /<key>TERMPAD_HOST<\/key>\s*<string>100\.88\.1\.2<\/string>/);
  assert.equal(plistHasFixedToken(xml), false);

  const explicit = collectServiceEnv({ TERMPAD_HOST: "127.0.0.1", TERMPAD_TOKEN: "fixo" }, ["100.88.1.2"]);
  assert.equal(explicit.TERMPAD_HOST, "127.0.0.1");
  assert.equal(explicit.TERMPAD_TOKEN, "fixo");
  const xmlWithToken = buildPlistXml({
    nodePath: "/opt/homebrew/bin/node",
    entryPath: "/Users/dev/termpad/src/main.ts",
    workingDir: "/Users/dev/termpad",
    homeDir: "/Users/dev",
    logDir: "/Users/dev/.termpad",
    env: explicit,
  });
  assert.equal(plistHasFixedToken(xmlWithToken), true);

  const noTs = collectServiceEnv({}, ["192.168.1.50"]);
  assert.equal(noTs.TERMPAD_HOST, undefined);
});

test("rotateLogIfOversized copia para .1 e trunca o original mantendo o arquivo ativo", () => {
  const dir = mkdtempSync(join(tmpdir(), "termpad-log-"));
  try {
    const logPath = join(dir, "server.log");
    assert.equal(rotateLogIfOversized(logPath, 100), false);

    writeFileSync(logPath, "a".repeat(50));
    assert.equal(rotateLogIfOversized(logPath, 100), false);
    assert.equal(existsSync(`${logPath}.1`), false);

    const oldContent = "b".repeat(150);
    writeFileSync(logPath, oldContent);
    assert.equal(rotateLogIfOversized(logPath, 100), true);
    assert.equal(existsSync(logPath), true);
    assert.equal(statSync(logPath).size, 0);
    assert.equal(readFileSync(`${logPath}.1`, "utf8"), oldContent);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("buildPlistXml define Umask 077 para logs e arquivos do serviço nascerem privados", () => {
  const xml = buildPlistXml({
    nodePath: "/opt/homebrew/bin/node",
    entryPath: "/proj/src/main.ts",
    workingDir: "/proj",
    homeDir: "/Users/dev",
    logDir: "/Users/dev/.termpad",
  });
  // 63 decimal = 0o077 → arquivos 0600 e pastas 0700
  assert.match(xml, /<key>Umask<\/key>\s*<integer>63<\/integer>/);
});

test("hardenLogPermissions deixa server.log, .err.log e rotações com modo 0600", () => {
  const dir = mkdtempSync(join(tmpdir(), "termpad-logperm-"));
  try {
    const files = ["server.log", "server.err.log", "server.log.1", "server.err.log.1"].map((f) => join(dir, f));
    for (const f of files) {
      writeFileSync(f, "x");
      chmodSync(f, 0o644);
    }
    hardenLogPermissions(dir);
    for (const f of files) assert.equal(statSync(f).mode & 0o777, 0o600, f);

    // Não falha se os arquivos não existem e não cria arquivos novos.
    const empty = mkdtempSync(join(tmpdir(), "termpad-logperm-empty-"));
    try {
      hardenLogPermissions(empty);
      assert.equal(existsSync(join(empty, "server.log")), false);
    } finally {
      rmSync(empty, { recursive: true, force: true });
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("rotateLogIfOversized gera a cópia .1 já com modo 0600", () => {
  const dir = mkdtempSync(join(tmpdir(), "termpad-logrot-perm-"));
  try {
    const logPath = join(dir, "server.log");
    writeFileSync(logPath, "c".repeat(200));
    chmodSync(logPath, 0o644);
    assert.equal(rotateLogIfOversized(logPath, 100), true);
    assert.equal(statSync(`${logPath}.1`).mode & 0o777, 0o600);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/** launchctl falso: guarda as chamadas e responde de acordo com um roteiro. */
function fakeLaunchctl(script: {
  loadedPrints?: number;
  bootstrapFailures?: string[];
}) {
  const calls: string[] = [];
  let printsLeft = script.loadedPrints ?? 0;
  const failures = [...(script.bootstrapFailures ?? [])];
  const run = (args: string[]): LaunchctlResult => {
    calls.push(args[0]);
    if (args[0] === "print") {
      if (printsLeft > 0) {
        printsLeft--;
        return { ok: true, stderr: "" };
      }
      return { ok: false, stderr: "Could not find service" };
    }
    if (args[0] === "bootstrap") {
      const err = failures.shift();
      return err ? { ok: false, stderr: err } : { ok: true, stderr: "" };
    }
    return { ok: true, stderr: "" };
  };
  const sleeps: number[] = [];
  const sleep = async (ms: number) => {
    sleeps.push(ms);
  };
  return { run, calls, sleeps, sleep };
}

test("reloadLaunchdService espera o bootout terminar antes do bootstrap", async () => {
  const f = fakeLaunchctl({ loadedPrints: 3 });
  await reloadLaunchdService(f.run, "gui/501", "gui/501/com.termpad.server", "/p.plist", { sleep: f.sleep });
  assert.deepEqual(f.calls, ["bootout", "print", "print", "print", "print", "bootstrap"]);
  assert.equal(f.sleeps.length, 3);
});

test("reloadLaunchdService tenta de novo quando o bootstrap falha com 'Input/output error' (erro 5)", async () => {
  const f = fakeLaunchctl({
    bootstrapFailures: ["Bootstrap failed: 5: Input/output error", "Bootstrap failed: 5: Input/output error"],
  });
  await reloadLaunchdService(f.run, "gui/501", "gui/501/com.termpad.server", "/p.plist", { sleep: f.sleep });
  assert.equal(f.calls.filter((c) => c === "bootstrap").length, 3);
});

test("reloadLaunchdService desiste após as tentativas e mostra o erro do launchctl", async () => {
  const f = fakeLaunchctl({ bootstrapFailures: Array(10).fill("Bootstrap failed: 5: Input/output error") });
  await assert.rejects(
    reloadLaunchdService(f.run, "gui/501", "gui/501/com.termpad.server", "/p.plist", {
      sleep: f.sleep,
      bootstrapAttempts: 4,
    }),
    /Input\/output error/,
  );
  assert.equal(f.calls.filter((c) => c === "bootstrap").length, 4);
});

test("reloadLaunchdService não insiste em erro que não é transitório", async () => {
  const f = fakeLaunchctl({ bootstrapFailures: ["Bootstrap failed: 112: Could not find specified domain"] });
  await assert.rejects(
    reloadLaunchdService(f.run, "gui/501", "gui/501/com.termpad.server", "/p.plist", { sleep: f.sleep }),
    /Could not find specified domain/,
  );
  assert.equal(f.calls.filter((c) => c === "bootstrap").length, 1);
});

test("reloadLaunchdService não espera para sempre se o serviço nunca descarrega", async () => {
  const f = fakeLaunchctl({ loadedPrints: 1_000 });
  await reloadLaunchdService(f.run, "gui/501", "gui/501/com.termpad.server", "/p.plist", {
    sleep: f.sleep,
    unloadTimeoutMs: 1_000,
    pollMs: 100,
  });
  // Para de consultar após ~timeout/poll e ainda tenta o bootstrap (que tem retry próprio).
  assert.ok(f.calls.filter((c) => c === "print").length <= 11);
  assert.equal(f.calls.at(-1), "bootstrap");
});

test("collectServiceEnv mantém o HTTPS do tailscale serve quando ele já está ativo", () => {
  const url = "https://meu-mac.tail1234.ts.net";
  // service:install sozinho (sem HOST/PUBLIC_URL no ambiente) não pode derrubar o HTTPS.
  const env = collectServiceEnv({}, ["192.168.1.50", "100.88.1.2"], url);
  assert.equal(env.TERMPAD_HOST, "127.0.0.1");
  assert.equal(env.TERMPAD_PUBLIC_URL, url);

  // Escolha explícita de host (ex.: setup restringindo ao IP do Tailscale) é respeitada.
  const explicit = collectServiceEnv({ TERMPAD_HOST: "100.88.1.2" }, ["100.88.1.2"], url);
  assert.equal(explicit.TERMPAD_HOST, "100.88.1.2");
  assert.equal(explicit.TERMPAD_PUBLIC_URL, undefined);

  // PUBLIC_URL explícita vence a detectada.
  const own = collectServiceEnv({ TERMPAD_PUBLIC_URL: "https://outro.tail9.ts.net" }, ["100.88.1.2"], url);
  assert.equal(own.TERMPAD_PUBLIC_URL, "https://outro.tail9.ts.net");
  assert.equal(own.TERMPAD_HOST, "127.0.0.1");

  // Sem serve ativo, mantém o comportamento antigo (fixa o IP do Tailscale).
  assert.equal(collectServiceEnv({}, ["100.88.1.2"], null).TERMPAD_HOST, "100.88.1.2");
  assert.equal(collectServiceEnv({}, ["100.88.1.2"]).TERMPAD_PUBLIC_URL, undefined);

  // URL detectada que não é https://*.ts.net é ignorada.
  const bogus = collectServiceEnv({}, ["100.88.1.2"], "http://evil.com");
  assert.equal(bogus.TERMPAD_HOST, "100.88.1.2");
  assert.equal(bogus.TERMPAD_PUBLIC_URL, undefined);
});

// --- Node do serviço sobrevive a `brew upgrade` (o plist apontava para Cellar/node/<versão>) ---

const onlyExists = (...paths: string[]) => (p: string) => paths.includes(p);

test("stableNodePath troca a pasta versionada do Homebrew (Apple Silicon) pelo link fixo opt/node", () => {
  const cellar = "/opt/homebrew/Cellar/node/26.13.1_4/bin/node";
  assert.equal(
    stableNodePath(cellar, onlyExists("/opt/homebrew/opt/node/bin/node", "/opt/homebrew/bin/node")),
    "/opt/homebrew/opt/node/bin/node",
  );
  // Sem opt/, cai para <prefixo>/bin/node (fórmula "node").
  assert.equal(stableNodePath(cellar, onlyExists("/opt/homebrew/bin/node")), "/opt/homebrew/bin/node");
  // Sem nenhum link estável, mantém o caminho original (melhor que um caminho que não existe).
  assert.equal(stableNodePath(cellar, onlyExists()), cellar);
});

test("stableNodePath funciona no Homebrew de Mac Intel (/usr/local)", () => {
  assert.equal(
    stableNodePath("/usr/local/Cellar/node/24.1.0/bin/node", onlyExists("/usr/local/opt/node/bin/node")),
    "/usr/local/opt/node/bin/node",
  );
});

test("stableNodePath com node@NN usa opt/node@NN e nunca o bin/node de outra fórmula", () => {
  const cellar = "/opt/homebrew/Cellar/node@24/24.5.0/bin/node";
  assert.equal(
    stableNodePath(cellar, onlyExists("/opt/homebrew/opt/node@24/bin/node", "/opt/homebrew/bin/node")),
    "/opt/homebrew/opt/node@24/bin/node",
  );
  // bin/node poderia ser o Node mais novo (fórmula "node"): não troca para ele.
  assert.equal(stableNodePath(cellar, onlyExists("/opt/homebrew/bin/node")), cellar);
});

test("stableNodePath não mexe em Node fora do Homebrew (nvm, instalador oficial, já estável)", () => {
  const all = () => true;
  for (const p of [
    "/Users/dev/.nvm/versions/node/v24.1.0/bin/node",
    "/usr/local/bin/node",
    "/opt/homebrew/bin/node",
    "/opt/homebrew/opt/node/bin/node",
    "/opt/homebrew/Cellar/nodenv/1.0/bin/node",
  ]) {
    assert.equal(stableNodePath(p, all), p, p);
  }
});

test("plistNodePath lê o Node do plist com e sem caffeinate, inclusive com caracteres escapados", () => {
  const base = {
    entryPath: "/Users/dev/termpad/src/main.ts",
    workingDir: "/Users/dev/termpad",
    homeDir: "/Users/dev",
    logDir: "/Users/dev/.termpad",
  };
  const plain = buildPlistXml({ ...base, nodePath: "/opt/homebrew/opt/node/bin/node" });
  assert.equal(plistNodePath(plain), "/opt/homebrew/opt/node/bin/node");

  const awake = buildPlistXml({ ...base, nodePath: "/opt/homebrew/opt/node/bin/node", keepAwake: true });
  assert.equal(plistNodePath(awake), "/opt/homebrew/opt/node/bin/node");

  const odd = buildPlistXml({ ...base, nodePath: "/Users/a&b <c>/node", keepAwake: true });
  assert.equal(plistNodePath(odd), "/Users/a&b <c>/node");

  assert.equal(plistNodePath("<plist><dict></dict></plist>"), null);
  assert.equal(unescapeXml(escapeXml(`a&b <c> "d" 'e' &amp;`)), `a&b <c> "d" 'e' &amp;`);
});

test("missingNodeWarning avisa quando o Node do plist sumiu e fica quieto quando ele existe", () => {
  const xml = buildPlistXml({
    nodePath: "/opt/homebrew/Cellar/node/26.13.1_4/bin/node",
    entryPath: "/Users/dev/termpad/src/main.ts",
    workingDir: "/Users/dev/termpad",
    homeDir: "/Users/dev",
    logDir: "/Users/dev/.termpad",
    keepAwake: true,
    env: { TERMPAD_TOKEN: "segredo-nao-pode-aparecer" },
  });
  const warning = missingNodeWarning(xml, onlyExists());
  assert.ok(warning);
  assert.match(warning, /Cellar\/node\/26\.13\.1_4/);
  assert.match(warning, /npm run service:install/);
  assert.doesNotMatch(warning, /segredo-nao-pode-aparecer/, "o aviso nunca expõe o token do plist");

  assert.equal(missingNodeWarning(xml, onlyExists("/opt/homebrew/Cellar/node/26.13.1_4/bin/node")), null);
  assert.equal(missingNodeWarning("<plist/>", onlyExists()), null);
});

test("atualizar com o Tailscale desligado mantém o endereço que o iPad já usava", () => {
  const url = "https://meu-mac.tail9.ts.net";
  const prev = plistEnv(buildPlistXml({
    nodePath: "/n", entryPath: "/e", workingDir: "/w", homeDir: "/h", logDir: "/l",
    env: { TERMPAD_HOST: "127.0.0.1", TERMPAD_PUBLIC_URL: url, TERMPAD_CWD: "/a & b" },
  }));
  assert.equal(prev.TERMPAD_PUBLIC_URL, url);
  assert.equal(prev.TERMPAD_CWD, "/a & b", "desfaz o escape do XML");

  const off = ["192.168.1.50"];
  assert.deepEqual(collectServiceEnv({}, off, null, prev), { TERMPAD_HOST: "127.0.0.1", TERMPAD_PUBLIC_URL: url });
  assert.deepEqual(collectServiceEnv({}, off, null, { TERMPAD_HOST: "100.88.1.2" }), { TERMPAD_HOST: "100.88.1.2" });

  // Tailscale ligado: vale o que foi detectado agora, não o antigo.
  assert.deepEqual(collectServiceEnv({}, ["100.88.1.2"], null, prev), { TERMPAD_HOST: "100.88.1.2" });
  // Pedido explícito vence sempre.
  assert.equal(collectServiceEnv({ TERMPAD_HOST: "192.168.1.50" }, off, null, prev).TERMPAD_PUBLIC_URL, undefined);
  // Valores estranhos no plist não são reaproveitados.
  const strange: Record<string, string>[] = [{ TERMPAD_HOST: "0.0.0.0" }, { TERMPAD_HOST: "127.0.0.1", TERMPAD_PUBLIC_URL: "https://evil.com" }, {}];
  for (const bad of strange) {
    assert.deepEqual(collectServiceEnv({}, off, null, bad), {});
  }
  assert.deepEqual(plistEnv("lixo"), {});
});
