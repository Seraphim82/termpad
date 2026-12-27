/**
 * Instalador do Mac (instalador/mac). O postinstall roda de verdade no bash, com HOME de mentira, `open` falso e um
 * pacote de mentira: nada é instalado nem aberto na conta de quem roda os testes.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { distributionXml } from "../src/pacote.ts";

const mac = fileURLToPath(new URL("../instalador/mac", import.meta.url));
const postinstall = join(mac, "scripts", "postinstall");
const xml = readFileSync(join(mac, "distribution.xml"), "utf8");
const put = (file: string, text: string, mode = 0o644) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
  chmodSync(file, mode);
};

interface Opts {
  arm?: boolean;
  uid?: number;
  cli?: boolean;
  nodeOk?: boolean;
  badSum?: boolean;
  before?: (home: string) => void;
}

function install(o: Opts, check: (r: { code: number | null; err: string; home: string; opened: string }) => void) {
  const box = mkdtempSync(join(tmpdir(), "termpad-pkg-test-"));
  try {
    const home = join(box, "casa com espaço");
    const bin = join(box, "bin");
    const log = join(box, "open.log");
    put(join(bin, "id"), `#!/bin/bash\necho ${o.uid ?? 501}\n`, 0o755);
    put(join(bin, "sysctl"), `#!/bin/bash\n${o.arm === false ? "exit 1" : "echo 1"}\n`, 0o755);
    put(join(bin, "open"), `#!/bin/bash\necho "$*" >> "${log}"\n`, 0o755);
    if (!existsSync("/usr/bin/shasum")) put(join(bin, "shasum"), '#!/bin/bash\nshift 2\nexec sha256sum "$@"\n', 0o755);
    const cache = join(home, "Library", "Caches", "termpad-instalador");
    mkdirSync(cache, { recursive: true });
    for (const arch of ["arm64", "x64"]) {
      const src = join(box, arch);
      put(join(src, "termpad", "pacote.json"), JSON.stringify({ arch }));
      put(join(src, "termpad", "runtime", "bin", "node"), `#!/bin/bash\n[ -f pacote.json ] || exit 1 # o require só acha o node-pty de dentro da pasta do pacote\nexit ${o.nodeOk === false ? 1 : 0}\n`, 0o755);
      const tar = join(cache, `termpad-darwin-${arch}.tar.gz`);
      execFileSync("tar", ["-czf", tar, "-C", src, "termpad"]);
      const sum = o.badSum ? "0".repeat(64) : createHash("sha256").update(readFileSync(tar)).digest("hex");
      writeFileSync(`${tar}.sha256`, `${sum}  termpad-darwin-${arch}.tar.gz\n`);
    }
    o.before?.(home);
    const r = spawnSync("/bin/bash", [postinstall], {
      encoding: "utf8",
      cwd: box, // o macOS roda o script de uma pasta qualquer, nunca do projeto
      env: { HOME: home, PATH: `${bin}:/usr/bin:/bin`, ...(o.cli ? { COMMAND_LINE_INSTALL: "1" } : {}) },
    });
    check({ code: r.status, err: r.stderr, home, opened: existsSync(log) ? readFileSync(log, "utf8") : "" });
    assert.deepEqual(readdirSync(home).filter((n) => n.startsWith(".termpad-instalando")), [], "não deixa pasta de obra para trás");
  } finally {
    rmSync(box, { recursive: true, force: true });
  }
}
const arch = (home: string) => (JSON.parse(readFileSync(join(home, "termpad", "pacote.json"), "utf8")) as { arch: string }).arch;

test("pkg: instala do zero o pacote do processador certo, limpa a sobra e abre as perguntas", () => {
  install({}, (r) => {
    assert.equal(r.code, 0, r.err);
    assert.equal(arch(r.home), "arm64");
    assert.ok(!existsSync(join(r.home, "Library", "Caches", "termpad-instalador")));
    assert.match(r.opened, /termpad\/instalador\/mac\/TermPad\.app/);
  });
  install({ arm: false }, (r) => assert.equal(arch(r.home), "x64"));
});

test("pkg: pela linha de comando (CI) não abre janela", () => {
  install({ cli: true }, (r) => {
    assert.equal(r.code, 0, r.err);
    assert.equal(r.opened, "");
  });
});

test("pkg: por cima de uma instalação por pacote, troca a pasta e guarda a assinatura do app do iPad", () => {
  install({
    before: (h) => {
      put(join(h, "termpad", "pacote.json"), '{"arch":"velho"}');
      put(join(h, "termpad", "sobra.ts"), "velho");
      put(join(h, "termpad", "ios", "Config", "Local.xcconfig"), "minha assinatura");
    },
  }, (r) => {
    assert.equal(r.code, 0, r.err);
    assert.equal(arch(r.home), "arm64");
    assert.ok(!existsSync(join(r.home, "termpad", "sobra.ts")));
    assert.equal(readFileSync(join(r.home, "termpad", "ios", "Config", "Local.xcconfig"), "utf8"), "minha assinatura");
  });
});

test("pkg: nunca mexe em cópia do GitHub, pasta de outra coisa ou atalho", () => {
  install({ before: (h) => { put(join(h, "termpad", ".git", "HEAD"), "x"); put(join(h, "termpad", "pacote.json"), "{}"); } }, (r) => {
    assert.equal(r.code, 1);
    assert.match(r.err, /GitHub/);
    assert.equal(readFileSync(join(r.home, "termpad", ".git", "HEAD"), "utf8"), "x");
  });
  install({ before: (h) => put(join(h, "termpad", "fotos.txt"), "minhas") }, (r) => {
    assert.equal(r.code, 1);
    assert.equal(readFileSync(join(r.home, "termpad", "fotos.txt"), "utf8"), "minhas");
  });
  install({ before: (h) => { put(join(h, "outro", "pacote.json"), "{}"); symlinkSync(join(h, "outro"), join(h, "termpad")); } }, (r) => {
    assert.equal(r.code, 1);
    assert.equal(readFileSync(join(r.home, "outro", "pacote.json"), "utf8"), "{}");
  });
});

test("pkg: arquivo adulterado, Node que não abre ou root: para e a instalação antiga fica igual", () => {
  const before = (h: string) => put(join(h, "termpad", "pacote.json"), '{"arch":"velho"}');
  for (const o of [{ badSum: true }, { nodeOk: false }, { uid: 0 }]) {
    install({ ...o, before }, (r) => {
      assert.equal(r.code, 1, JSON.stringify(o));
      assert.equal(arch(r.home), "velho");
      assert.equal(r.opened, "");
    });
  }
});

test("pkg: só na conta da pessoa, sem senha de administrador", () => {
  assert.match(xml, /enable_anywhere="false" enable_currentUserHome="true" enable_localSystem="false"/);
  assert.doesNotMatch(readFileSync(postinstall, "utf8"), /\bsudo\b|curl/);
  assert.ok(statSync(postinstall).mode & 0o100);
});

test("pkg: a conferência do começo barra Mac antigo, cópia do GitHub e pasta de outra coisa", () => {
  const code = /<!\[CDATA\[([\s\S]*?)\]\]>/.exec(xml)?.[1] ?? "";
  const strings = (lang: string) =>
    Object.fromEntries([...readFileSync(join(mac, "recursos", `${lang}.lproj`, "Localizable.strings"), "utf8").matchAll(/^"([^"]+)" = "([^"]+)";$/gm)].map((m) => [m[1]!, m[2]!]));
  const run = (files: string[], version = "27.4", lang = "pt") => {
    const texts = strings(lang);
    const my = { result: {} as { title?: string; message?: string; type?: string } };
    const num = (v: string) => v.split(".").map(Number);
    const system = {
      env: { HOME: "/Users/ana" },
      localizedString: (k: string) => texts[k],
      version: { ProductVersion: version },
      files: { fileExistsAtPath: (p: string) => files.includes(p) },
      compareVersions: (a: string, b: string) => num(a)[0]! - num(b)[0]! || (num(a)[1] ?? 0) - (num(b)[1] ?? 0),
    };
    const ok = vm.runInNewContext(`${code}\nconferir()`, { my, system }) as boolean;
    return { ok, ...my.result };
  };
  const t = "/Users/ana/termpad";
  assert.equal(run([]).ok, true);
  assert.equal(run([t, `${t}/pacote.json`]).ok, true);
  assert.match(run([t, `${t}/.git`]).message ?? "", /npm run update/);
  assert.match(run([t]).title ?? "", /já existe/);
  assert.match(run([], "13.4").message ?? "", /13\.5/);
  assert.equal(run([t]).type, "Fatal");
  assert.match(run([t], "27.4", "en").title ?? "", /already exists/);
  assert.match(run([], "13.4", "en").message ?? "", /13\.5/);
});

test("pkg: a versão entra no roteiro; versão estranha é recusada", () => {
  const out = distributionXml(xml, "1.6.0");
  assert.match(out, /version="1\.6\.0">termpad-arquivos\.pkg/);
  assert.doesNotMatch(out, /@VERSAO@/);
  assert.throws(() => distributionXml(xml, '1.0"/><x'), /Versão inesperada/);
});
