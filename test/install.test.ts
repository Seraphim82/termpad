/**
 * Instalador de 1 linha (install.sh) e desinstalador (npm run uninstall:all).
 * O install.sh roda de verdade no bash, com comandos falsos (uname, id, git, node, npm, brew,
 * xcode-select) que só registram o que foram chamados a fazer: nada é baixado nem instalado.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildUninstallPlan, removeClaudeHooks, STEP_TEXT, termpadHttpsOwnership } from "../src/uninstall.ts";
import { installTermpadHooks, termpadHookCommandFor } from "../src/notify-setup.ts";
import { findTailscaleCli } from "../src/tailscale-serve.ts";
import { NO_REAL_TAILSCALE } from "./helpers.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const script = readFileSync(join(root, "install.sh"), "utf8");
const REPO = "https://github.com/Seraphim82/termpad.git";
const UTF8_LOCALE = process.platform === "darwin" ? "pt_BR.UTF-8" : "C.UTF-8";

interface Fake {
  os?: string;
  uid?: number;
  nodeVersion?: string | null;
  hasBrew?: boolean;
  hasGit?: boolean;
  remote?: string;
}

function runInstaller(fake: Fake, setup?: (home: string) => void, input: string = script) {
  const box = mkdtempSync(join(tmpdir(), "termpad-install-"));
  const bin = join(box, "bin");
  const home = join(box, "home");
  const log = join(box, "calls.log");
  mkdirSync(bin);
  mkdirSync(home);
  const stub = (name: string, body: string) => {
    writeFileSync(join(bin, name), `#!/bin/bash\necho "${name} $*" >> "${log}"\n${body}\n`);
    chmodSync(join(bin, name), 0o755);
  };
  stub("uname", `echo "${fake.os ?? "Darwin"}"`);
  stub("id", `echo "${fake.uid ?? 501}"`);
  stub("xcode-select", fake.hasGit === false ? "exit 2" : 'echo "/Library/Developer/CommandLineTools"');
  if (fake.hasGit !== false) {
    stub(
      "git",
      `case "$1" in
  --version) echo "git version 2.47.0" ;;
  clone) mkdir -p "\${@: -1}/.git" ;;
  -C) [ "$3" = remote ] && echo "${fake.remote ?? REPO}" ;;
esac
true`,
    );
  }
  if (fake.nodeVersion !== null) stub("node", `[ "$1" = -p ] && echo "${fake.nodeVersion ?? "24.1.0"}"; [ "$1" = -v ] && echo "v${fake.nodeVersion ?? "24.1.0"}"; true`);
  stub("npm", 'echo "npm em $(pwd)" >> "' + log + '"');
  if (fake.hasBrew) stub("brew", 'echo "export PATH=$PATH"');
  // ls / mkdir / cat de verdade continuam disponíveis
  setup?.(home);
  const r = spawnSync("/bin/bash", [], {
    input,
    encoding: "utf8",
    // Brew só o falso (a máquina de CI tem Homebrew de verdade em /opt/homebrew).
    // Idioma em UTF-8 como num Mac em português: o bash 3.2 do macOS (/bin/bash na CI) junta
    // letras acentuadas/“…” ao nome da variável ($dir… vira "dir?: unbound variable").
    env: {
      PATH: `${bin}:/usr/bin:/bin`,
      HOME: home,
      LANG: UTF8_LOCALE,
      LC_ALL: UTF8_LOCALE,
      TERMPAD_BREW_PATHS: join(box, "sem-brew"),
      ...(fake as { env?: object }).env,
    },
  });
  const calls = existsSync(log) ? readFileSync(log, "utf8") : "";
  rmSync(box, { recursive: true, force: true });
  return { code: r.status, out: r.stdout + r.stderr, calls, home };
}

test("instalador: estrutura segura (tudo em main, set -euo pipefail, sem sudo, versões travadas)", () => {
  assert.match(script, /^#!\/bin\/bash\n/);
  assert.match(script, /\nset -euo pipefail\n/);
  assert.equal(script.trimEnd().split("\n").at(-1), 'main "$@"', "só executa no fim: download cortado não roda pela metade");
  const code = script.split("\n").filter((l) => !/^\s*#/.test(l) && !/\bsay\b|\bfail\b/.test(l)).join("\n");
  assert.doesNotMatch(code, /\bsudo\b/, "nunca chama sudo");
  assert.doesNotMatch(code, /curl[^\n]*\|\s*(ba)?sh/, "não baixa e executa outros scripts");
  assert.match(script, /npm ci --no-audit --no-fund/, "npm ci: respeita o package-lock");
  assert.match(script, /TERMPAD_REPO="https:\/\/github\.com\/Seraphim82\/termpad\.git"/);
  const sh = spawnSync("/bin/bash", ["-n", join(root, "install.sh")]);
  assert.equal(sh.status, 0, "sintaxe do bash");
});

test("regressão: nenhuma variável colada em acento ou “…” (bash 3.2 do macOS em UTF-8 quebra)", () => {
  const bad = script.split("\n").map((l, i) => [i + 1, l] as const).filter(([, l]) => /\$[A-Za-z_][A-Za-z0-9_]*[^\x00-\x7F]/.test(l));
  assert.deepEqual(bad, [], "use ${nome} antes de caractere não ASCII");
});

test("instalador: download cortado no meio não executa nada", () => {
  const half = script.slice(0, Math.floor(script.length * 0.6));
  const r = runInstaller({}, undefined, half);
  assert.equal(r.calls, "", "nenhum comando foi chamado");
});

test("instalador: só macOS e nunca como root", () => {
  const linux = runInstaller({ os: "Linux" });
  assert.notEqual(linux.code, 0);
  assert.match(linux.out, /para macOS/);
  assert.doesNotMatch(linux.calls, /git clone|npm/);

  const asRoot = runInstaller({ uid: 0 });
  assert.notEqual(asRoot.code, 0);
  assert.match(asRoot.out, /Não rode como administrador/);
  assert.doesNotMatch(asRoot.calls, /git clone|npm/);
});

test("instalador: sem git abre o instalador da Apple e para", () => {
  const r = runInstaller({ hasGit: false });
  assert.notEqual(r.code, 0);
  assert.match(r.calls, /xcode-select --install/);
  assert.match(r.out, /cole o mesmo comando de novo/);
});

test("instalador: Node velho ou ausente — sem Homebrew explica; com Homebrew nunca instala sem permissão", () => {
  for (const nodeVersion of [null, "22.11.0", "23.5.9"]) {
    const r = runInstaller({ nodeVersion });
    assert.notEqual(r.code, 0, String(nodeVersion));
    assert.match(r.out, /brew\.sh/);
    assert.doesNotMatch(r.calls, /git clone/);
  }
  // sem teclado para responder (como aqui), a resposta é "não": brew install não roda
  const r = runInstaller({ nodeVersion: "20.0.0", hasBrew: true });
  assert.notEqual(r.code, 0);
  assert.doesNotMatch(r.calls, /brew install/);
  assert.match(r.out, /brew install node/);
});

test("instalador: caminho feliz baixa o repositório certo, roda npm ci na pasta e indica o setup", () => {
  const r = runInstaller({ nodeVersion: "23.6.0" });
  assert.equal(r.code, 0, r.out);
  assert.match(r.calls, new RegExp(`git clone --depth 1 ${REPO.replace(/\./g, "\\.")} .*/home/termpad\\n`));
  assert.match(r.calls, /npm ci --no-audit --no-fund/);
  assert.match(r.calls, /npm em .*\/home\/termpad\n/, "npm roda dentro da pasta do termpad");
  assert.match(r.out, /npm run setup/);
  assert.match(r.out, /✅ Node\.js: v23\.6\.0/);
});

test("instalador: pasta existente — atualiza o termpad, recusa outro projeto e pasta com arquivos", () => {
  const mk = (sub: string, git: boolean) => (home: string) => {
    mkdirSync(join(home, sub, git ? ".git" : "x"), { recursive: true });
  };
  const update = runInstaller({}, mk("termpad", true));
  assert.equal(update.code, 0, update.out);
  assert.match(update.calls, /git -C .*\/termpad pull --ff-only/);
  assert.doesNotMatch(update.calls, /git clone/);

  const other = runInstaller({ remote: "https://github.com/alguem/malicioso.git" }, mk("termpad", true));
  assert.notEqual(other.code, 0);
  assert.match(other.out, /já é outro projeto git/);
  assert.doesNotMatch(other.calls, /pull|npm/);

  const busy = runInstaller({}, mk("termpad", false));
  assert.notEqual(busy.code, 0);
  assert.match(busy.out, /não está vazia/);
  assert.doesNotMatch(busy.calls, /git clone|npm/);
});

test("instalador: TERMPAD_DIR precisa ser caminho completo", () => {
  const r = runInstaller({ env: { TERMPAD_DIR: "relativo/termpad" } } as Fake);
  assert.notEqual(r.code, 0);
  assert.match(r.out, /caminho completo/);
  const ok = runInstaller({ env: { TERMPAD_DIR: "/tmp/termpad-teste-instalador-nao-existe" } } as Fake);
  assert.match(ok.calls, /git clone --depth 1 .* \/tmp\/termpad-teste-instalador-nao-existe/);
  rmSync("/tmp/termpad-teste-instalador-nao-existe", { recursive: true, force: true });
});

// ---------------------------------------------------------------- desinstalar

test("desinstalar: o plano lista só o que existe", () => {
  assert.deepEqual(
    buildUninstallPlan({ isMac: true, hasServicePlist: true, tailscaleServeUrl: "https://m.ts.net", hooksInstalled: true, stateDirExists: true }),
    ["service", "tailscale", "hooks", "state"],
  );
  assert.deepEqual(
    buildUninstallPlan({ isMac: false, hasServicePlist: true, tailscaleServeUrl: null, hooksInstalled: false, stateDirExists: false }),
    [],
  );
  assert.match(STEP_TEXT.state, /perdem o acesso/);
});

test("desinstalar: tira só os hooks do termpad, preservando os outros, com backup", () => {
  const dir = mkdtempSync(join(tmpdir(), "termpad-uninst-"));
  try {
    const file = join(dir, "settings.json");
    writeFileSync(file, JSON.stringify({ model: "opus", hooks: { Stop: [{ hooks: [{ type: "command", command: "meu-stop" }] }] } }));
    installTermpadHooks(file, termpadHookCommandFor("/proj", "/usr/bin/node"));
    const r = removeClaudeHooks(file);
    assert.equal(r.changed, true);
    assert.ok(r.backup && existsSync(r.backup));
    const data = JSON.parse(readFileSync(file, "utf8"));
    assert.equal(data.model, "opus");
    assert.equal(JSON.stringify(data).includes("claude-hook.ts"), false);
    assert.match(JSON.stringify(data.hooks.Stop), /meu-stop/);
    assert.equal(removeClaudeHooks(file).changed, false, "rodar de novo não mexe");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

function runUninstall(args: string[]) {
  const home = mkdtempSync(join(tmpdir(), "termpad-uninst-home-"));
  mkdirSync(join(home, ".termpad"));
  writeFileSync(join(home, ".termpad", "token"), "segredo");
  mkdirSync(join(home, "termpad-uploads"));
  writeFileSync(join(home, "termpad-uploads", "foto.jpg"), "x");
  mkdirSync(join(home, ".claude"));
  const settings = join(home, ".claude", "settings.json");
  writeFileSync(settings, '{"model":"opus"}');
  installTermpadHooks(settings, termpadHookCommandFor(root, process.execPath));
  const r = spawnSync(process.execPath, [join(root, "src", "uninstall.ts"), ...args], {
    encoding: "utf8",
    env: { PATH: process.env.PATH ?? "", HOME: home, ...NO_REAL_TAILSCALE },
  });
  return { r, home, settings };
}

test("desinstalar (CLI): sem confirmação não apaga nada", () => {
  const { r, home, settings } = runUninstall([]);
  try {
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /Nada foi alterado/);
    assert.ok(existsSync(join(home, ".termpad", "token")));
    assert.match(readFileSync(settings, "utf8"), /claude-hook\.ts/);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("desinstalar (CLI): --yes apaga ~/.termpad e os hooks, mas nunca os arquivos enviados", () => {
  const { r, home, settings } = runUninstall(["--yes"]);
  try {
    assert.equal(r.status, 0, r.stderr);
    assert.equal(existsSync(join(home, ".termpad")), false);
    assert.doesNotMatch(readFileSync(settings, "utf8"), /claude-hook\.ts/);
    assert.match(readFileSync(settings, "utf8"), /opus/);
    assert.ok(existsSync(join(home, "termpad-uploads", "foto.jpg")), "arquivos do usuário ficam");
    assert.doesNotMatch(r.stdout + r.stderr, /segredo/, "nunca mostra o token");
    assert.match(r.stdout, /Remover App/);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("desinstalar: só desliga o HTTPS do Tailscale se a porta 443 for SÓ do termpad", () => {
  const status = (handlers: Record<string, string>, host = "mac.tail1234.ts.net:443") =>
    JSON.stringify({ Web: { [host]: { Handlers: Object.fromEntries(Object.entries(handlers).map(([k, v]) => [k, { Proxy: v }])) } } });
  assert.equal(termpadHttpsOwnership(status({ "/": "http://127.0.0.1:7681" }), 7681), "only");
  assert.equal(termpadHttpsOwnership(status({ "/": "http://127.0.0.1:7681/" }), 7681), "only");
  assert.equal(termpadHttpsOwnership(status({ "/": "http://127.0.0.1:7681", "/grafana": "http://127.0.0.1:3000" }), 7681), "shared", "outro serviço seu na 443: não desliga");
  assert.equal(termpadHttpsOwnership(status({ "/": "http://127.0.0.1:3000" }), 7681), "none");
  assert.equal(termpadHttpsOwnership(status({ "/": "http://127.0.0.1:7681" }, "mac.tail1234.ts.net:8443"), 7681), "none", "outra porta não conta");
  for (const bad of ["", "lixo", "null", "{}", '{"Web":5}']) assert.equal(termpadHttpsOwnership(bad, 7681), "none", bad);
});

test("desinstalar: ~/.termpad como link simbólico apaga só o link, nunca o destino", () => {
  const dir = mkdtempSync(join(tmpdir(), "termpad-link-"));
  try {
    const target = join(dir, "importante");
    mkdirSync(target);
    writeFileSync(join(target, "nao-apagar.txt"), "x");
    const home = join(dir, "home");
    mkdirSync(home);
    symlinkSync(target, join(home, ".termpad"));
    const r = spawnSync(process.execPath, [join(root, "src", "uninstall.ts"), "--yes"], {
      encoding: "utf8",
      env: { PATH: process.env.PATH ?? "", HOME: home, ...NO_REAL_TAILSCALE },
    });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(existsSync(join(home, ".termpad")), false, "link removido");
    assert.ok(existsSync(join(target, "nao-apagar.txt")), "destino do link intacto");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------- nunca o Tailscale real nos testes

test("findTailscaleCli: TERMPAD_TAILSCALE_CLI troca a busca e nunca cai no Tailscale real", () => {
  const dir = mkdtempSync(join(tmpdir(), "termpad-ts-"));
  try {
    const fake = join(dir, "tailscale");
    writeFileSync(fake, "#!/bin/sh\n");
    chmodSync(fake, 0o755);
    assert.equal(findTailscaleCli([], { TERMPAD_TAILSCALE_CLI: fake }), fake);
    assert.equal(findTailscaleCli([fake], { TERMPAD_TAILSCALE_CLI: join(dir, "nao-existe") }), null, "não volta para os caminhos reais");
    assert.equal(findTailscaleCli([fake], { TERMPAD_TAILSCALE_CLI: "  " }), fake, "vazio = busca normal");
    assert.equal(findTailscaleCli([fake], {}), fake);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("desinstalar (CLI): o 'serve --https=443 off' vai para o Tailscale indicado, não para o do Mac", () => {
  const dir = mkdtempSync(join(tmpdir(), "termpad-ts-fake-"));
  try {
    const log = join(dir, "chamadas.log");
    const fake = join(dir, "tailscale");
    const status = JSON.stringify({ Web: { "mac.tail1234.ts.net:443": { Handlers: { "/": { Proxy: "http://127.0.0.1:7681" } } } } });
    writeFileSync(fake, `#!/bin/sh\necho "$*" >> '${log}'\nif [ "$1 $2" = "serve status" ]; then echo '${status}'; fi\n`);
    chmodSync(fake, 0o755);
    const home = join(dir, "home");
    mkdirSync(join(home, ".termpad"), { recursive: true });
    const r = spawnSync(process.execPath, [join(root, "src", "uninstall.ts"), "--yes"], {
      encoding: "utf8",
      env: { PATH: process.env.PATH ?? "", HOME: home, TERMPAD_TAILSCALE_CLI: fake },
    });
    assert.equal(r.status, 0, r.stderr);
    if (process.platform === "darwin") {
      const calls = readFileSync(log, "utf8").trim().split("\n");
      assert.deepEqual(calls, ["serve status --json", "serve --https=443 off"]);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("todo teste que roda o desinstalador isola o Tailscale (NO_REAL_TAILSCALE ou um falso)", async () => {
  const { readdirSync } = await import("node:fs");
  const dir = join(root, "test");
  let found = 0;
  for (const f of readdirSync(dir).filter((n) => n.endsWith(".ts"))) {
    const src = readFileSync(join(dir, f), "utf8");
    const re = /spawnSync\(process\.execPath, \[join\(root, "src", "uninstall\.ts"\)[\s\S]{0,200}?env: \{([^}]*)\}/g;
    for (const m of src.matchAll(re)) {
      assert.match(m[1]!, /NO_REAL_TAILSCALE|TERMPAD_TAILSCALE_CLI/, `${f}: desinstalador sem isolar o Tailscale`);
      found++;
    }
  }
  assert.ok(found >= 4, `a varredura precisa achar os testes do desinstalador (achou ${found})`);
});
