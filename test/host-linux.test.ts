/** Instalador, textos da tela e CI no Linux (item 10). O instalador roda com comandos falsos. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { applyHostName, hasHostTexts, ROUTES } from "../src/static.ts";
import { linuxHostLines, linuxTailscaleHint } from "../src/setup.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const script = readFileSync(join(root, "install-linux.sh"), "utf8");

function run(fake: { os?: string; uid?: number; node?: string | null; missing?: string[] } = {}, input = script) {
  const box = mkdtempSync(join(tmpdir(), "termpad-inst-linux-"));
  const bin = join(box, "bin");
  const log = join(box, "calls.log");
  mkdirSync(bin);
  mkdirSync(join(box, "home"));
  const stub = (name: string, body = "true") => {
    if (fake.missing?.includes(name)) return;
    writeFileSync(join(bin, name), `#!/bin/bash\necho "${name} $*" >> "${log}"\n${body}\n`);
    chmodSync(join(bin, name), 0o755);
  };
  stub("uname", `[ "$1" = -m ] && echo x86_64 || echo "${fake.os ?? "Linux"}"`);
  stub("id", `echo "${fake.uid ?? 1000}"`);
  stub("git", 'if [ "$1" = clone ]; then mkdir -p "${@: -1}/.git"; fi');
  for (const t of ["python3", "make", "g++", "npm", "curl", "sudo", "apt-get"]) stub(t);
  if (fake.node !== null) stub("node", `[ "$1" = -p ] && echo "${fake.node ?? "24.1.0"}"; [ "$1" = -v ] && echo "v${fake.node ?? "24.1.0"}"; true`);
  // PATH só com os falsos e o mínimo de verdade: a máquina do teste pode ter git, node etc.
  for (const t of ["ls", "mkdir", "dirname"]) {
    const real = ["/bin", "/usr/bin"].map((d) => join(d, t)).find((p) => existsSync(p))!;
    symlinkSync(real, join(bin, t));
  }
  symlinkSync("/bin/bash", join(bin, "bash"));
  // Sem terminal de controle (detached): a resposta a qualquer pergunta é "não".
  const opts = { input, encoding: "utf8" as const, detached: true, env: { PATH: bin, HOME: join(box, "home") } };
  const r = spawnSync("/bin/bash", [], opts); // `detached` falta nos tipos do Node, mas vale
  const calls = existsSync(log) ? readFileSync(log, "utf8") : "";
  rmSync(box, { recursive: true, force: true });
  return { code: r.status, out: r.stdout + r.stderr, calls };
}

test("install-linux.sh: tudo em main, nunca chama sudo, SHA-256 conferido, npm ci", () => {
  assert.match(script, /\nset -euo pipefail\n/);
  assert.equal(script.trimEnd().split("\n").at(-1), 'main "$@"');
  const code = script.split("\n").filter((l) => !/^\s*#/.test(l) && !/\bsay\b|\bfail\b/.test(l)).join("\n");
  assert.doesNotMatch(code, /\bsudo\b/);
  assert.match(script, /sha256sum -c - >\/dev\/null\) \|\| fail/, "SHA-256 errado para tudo");
  assert.match(script, /npm ci --no-audit --no-fund/);
  assert.equal(spawnSync("/bin/bash", ["-n", join(root, "install-linux.sh")]).status, 0);
  assert.equal(run({}, script.slice(0, Math.floor(script.length * 0.6))).calls, "", "download cortado não executa nada");
});

test("install-linux.sh: recusa Mac e root", () => {
  for (const [f, msg] of [[{ os: "Darwin" }, /install\.sh/], [{ uid: 0 }, /Não rode como root/]] as const) {
    const r = run(f);
    assert.notEqual(r.code, 0);
    assert.match(r.out, msg);
    assert.doesNotMatch(r.calls, /git clone|npm/);
  }
});

test("install-linux.sh: sem compilador ou git, mostra o comando e para, sem rodar sudo", () => {
  const r = run({ missing: ["g++", "git"] });
  assert.notEqual(r.code, 0);
  assert.match(r.out, /Faltam programas: git g\+\+/);
  assert.match(r.out, /sudo apt install git python3 build-essential/);
  assert.doesNotMatch(r.calls, /^(sudo|apt-get|npm|curl) /m);
});

test("install-linux.sh: Node velho ou ausente nunca é baixado sem um sim", () => {
  for (const node of [null, "22.22.1"]) {
    const r = run({ node });
    assert.notEqual(r.code, 0, String(node));
    assert.match(r.out, /nodejs\.org/);
    assert.doesNotMatch(r.calls, /^(curl|npm) |git clone/m);
  }
});

test("install-linux.sh: caminho feliz baixa o repositório certo e indica o setup", () => {
  const r = run();
  assert.equal(r.code, 0, r.out);
  assert.match(r.calls, /git clone --depth 1 https:\/\/github\.com\/Seraphim82\/termpad\.git .*\/home\/termpad/);
  assert.match(r.calls, /npm ci --no-audit --no-fund/);
  assert.match(r.out, /npm run setup/);
});

test("textos da tela: no Mac nada muda; no Linux 'Mac' vira 'servidor' e o iPad segue detectado", () => {
  const s = 'title="Conectando ao Mac…" "Mac desligado" /Macintosh/ macMaxSessions';
  assert.equal(applyHostName(s, "darwin"), s);
  assert.equal(applyHostName(s, "linux"), 'title="Conectando ao servidor…" "Servidor desligado" /Macintosh/ macMaxSessions');
  assert.equal(hasHostTexts(ROUTES["/keys.js"]!), true);
  assert.equal(hasHostTexts(ROUTES["/vendor/xterm.js"]!), false);
  assert.equal(hasHostTexts(ROUTES["/style.css"]!), false);
});

test("textos da tela: todo JavaScript continua válido depois da troca", () => {
  const dir = mkdtempSync(join(tmpdir(), "termpad-textos-"));
  try {
    writeFileSync(join(dir, "package.json"), '{"type":"module"}');
    for (const [url, f] of Object.entries(ROUTES)) {
      if (!hasHostTexts(f)) continue;
      const text = applyHostName(readFileSync(f.path, "utf8"), "linux");
      assert.doesNotMatch(text, /\bMac\b/, url);
      if (!url.endsWith(".js")) continue;
      const out = join(dir, url.slice(1));
      writeFileSync(out, text);
      assert.equal(spawnSync(process.execPath, ["--check", out]).status, 0, url);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("setup no Linux: shell, systemd e Docker são detectados; Tailscale só com instrução", () => {
  const all = linuxHostLines("/usr/bin/fish", () => true).join("\n");
  assert.match(all, /fish[^]*systemd ✅[^]*Docker:\s+encontrado/);
  assert.match(linuxHostLines("/bin/bash", () => false).join("\n"), /sem systemd[^]*npm start[^]*não encontrado/);
  assert.deepEqual(linuxTailscaleHint("connected"), []);
  assert.match(linuxTailscaleHint("installed_disconnected").join("\n"), /sudo tailscale up/);
  assert.match(linuxTailscaleHint("not_installed").join("\n"), /tailscale\.com\/download\/linux/);
});

test("a CI também roda os testes num Linux", () => {
  const ci = readFileSync(join(root, ".github/workflows/ci.yml"), "utf8");
  assert.match(ci, /runs-on: ubuntu-latest[^]*npm run check[^]*npm run e2e/);
});

test("mensagens do terminal que saem nos dois sistemas não chamam o Linux de Mac", () => {
  for (const name of ["agents-setup", "drives", "notify-setup", "qr"]) {
    const code = readFileSync(join(root, "src", `${name}.ts`), "utf8").replace(/\/\*[^]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
    assert.doesNotMatch(code, /["'`][^"'`\n]*\bMac\b[^"'`\n]*["'`]/, name);
  }
  assert.doesNotMatch(readFileSync(join(root, "src", "setup.ts"), "utf8"), /opts\.log\([^\n]*\bMac\b/, "setup: avisos do Claude Code e do Codex");
});

test("notify:test sem ntfy: explica que o teste do ícone é outro, sem parecer que os avisos falharam", () => {
  const home = mkdtempSync(join(tmpdir(), "termpad-notify-"));
  try {
    const r = spawnSync(process.execPath, [join(root, "src", "notify-setup.ts"), "test"], { encoding: "utf8", env: { PATH: process.env.PATH, HOME: home } });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /só para quem recebe avisos pelo app ntfy[^]*Tela de Início[^]*npm run notify:setup/);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
