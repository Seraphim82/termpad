/**
 * Pacote pronto no install.sh (Mac). A função roda de verdade no bash, com pacote de mentira e `curl` falso que copia
 * de uma pasta: nada é baixado nem instalado fora da pasta do teste. O caminho pelo git está em install.test.ts.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const script = readFileSync(fileURLToPath(new URL("../install.sh", import.meta.url)), "utf8");
const put = (file: string, text: string, mode = 0o644) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
  chmodSync(file, mode);
};

interface Opts {
  machine?: string;
  appleSilicon?: boolean;
  published?: boolean;
  badSum?: boolean;
  nodeOk?: boolean;
  before?: (dir: string) => void;
}

function pack(o: Opts, check: (r: { code: number | null; out: string; dir: string; urls: string }) => void) {
  const box = mkdtempSync(join(tmpdir(), "termpad-pacote-mac-"));
  try {
    const bin = join(box, "bin");
    const site = join(box, "site");
    const dir = join(box, "casa com espaço", "termpad");
    const log = join(box, "curl.log");
    mkdirSync(site);
    put(join(bin, "uname"), `#!/bin/bash\necho ${o.machine ?? "x86_64"}\n`, 0o755);
    put(join(bin, "curl"), `#!/bin/bash\necho "$4" >> "${log}"\ncp "${site}/$(basename "$4")" "$3" 2>/dev/null || exit 22\n`, 0o755);
    put(join(bin, "sysctl"), `#!/bin/bash\n[ "$*" = "-n hw.optional.arm64" ] && echo ${o.appleSilicon ? 1 : 0}\n`, 0o755);
    if (o.published !== false) {
      for (const arch of ["x64", "arm64"]) {
        const src = join(box, arch);
        put(join(src, "termpad", "pacote.json"), JSON.stringify({ arch }));
        put(join(src, "termpad", "runtime", "bin", "node"), `#!/bin/bash\nexit ${o.nodeOk === false ? 1 : 0}\n`, 0o755);
        const name = `termpad-darwin-${arch}.tar.gz`;
        execFileSync("tar", ["-czf", join(site, name), "-C", src, "termpad"]);
        const sum = o.badSum ? "0".repeat(64) : createHash("sha256").update(readFileSync(join(site, name))).digest("hex");
        writeFileSync(join(site, `${name}.sha256`), `${sum}  ${name}\n`);
      }
    }
    o.before?.(dir);
    const input = script.replace(/\nmain "\$@"\n$/, `\nif install_package "${dir}"; then echo PRONTO; else echo RESERVA; fi\n`);
    assert.notEqual(input, script);
    const r = spawnSync("/bin/bash", [], { input, encoding: "utf8", env: { PATH: `${bin}:/usr/bin:/bin`, HOME: box } });
    check({ code: r.status, out: r.stdout + r.stderr, dir, urls: existsSync(log) ? readFileSync(log, "utf8") : "" });
    assert.deepEqual(readdirSync(dirname(dir)).filter((n) => n.startsWith(".termpad-instalando")), [], "sem pasta de obra para trás");
  } finally {
    rmSync(box, { recursive: true, force: true });
  }
}
const arch = (dir: string) => (JSON.parse(readFileSync(join(dir, "pacote.json"), "utf8")) as { arch: string }).arch;
const old = (dir: string) => put(join(dir, "pacote.json"), '{"arch":"velho"}');

test("pacote do Mac: instala o do processador certo, vindo da última versão no GitHub", () => {
  const cases = [["arm64", true, "arm64"], ["x86_64", false, "x64"], ["x86_64", true, "arm64"]] as const; // o último é o Rosetta
  for (const [machine, appleSilicon, want] of cases) {
    pack({ machine, appleSilicon }, (r) => {
      assert.match(r.out, /conferido[^]*Instalado em[^]*PRONTO/);
      assert.equal(arch(r.dir), want);
      assert.match(r.urls, new RegExp(`^https://github\\.com/Seraphim82/termpad/releases/latest/download/termpad-darwin-${want}\\.tar\\.gz\n`));
    });
  }
});

test("pacote do Mac: instalar de novo troca a versão, sem sobras da antiga e com a assinatura do app do iPad", () => {
  pack({ before: (d) => { old(d); put(join(d, "sobra.ts"), "x"); put(join(d, "ios", "Config", "Local.xcconfig"), "MINHA"); } }, (r) => {
    assert.match(r.out, /PRONTO/);
    assert.equal(arch(r.dir), "x64");
    assert.ok(!existsSync(join(r.dir, "sobra.ts")));
    assert.equal(readFileSync(join(r.dir, "ios", "Config", "Local.xcconfig"), "utf8"), "MINHA", "a assinatura do app do iPad é da pessoa");
  });
});

test("pacote do Mac: a pasta de antes fica guardada, com os arquivos da pessoa, sem passar por cima de outra cópia", () => {
  pack({ before: (d) => { old(d); put(join(d, "meu.txt"), "MEU"); put(join(`${d}-anterior`, "x"), "outra"); } }, (r) => {
    assert.match(r.out, /ficou guardada em .*termpad-anterior-2/);
    assert.equal(readFileSync(join(`${r.dir}-anterior-2`, "meu.txt"), "utf8"), "MEU");
    assert.equal(readFileSync(join(`${r.dir}-anterior`, "x"), "utf8"), "outra");
  });
});

test("pacote do Mac: se a troca falhar, a versão anterior volta; se nem isso der, ela fica inteira e o caminho aparece", () => {
  for (const both of [false, true]) {
    pack({ before: (d) => {
      old(d);
      const stop = both ? '*/termpad) exit 1' : '*/.termpad-instalando.*/termpad) exit 1';
      const which = both ? '$2' : '$1';
      put(join(dirname(dirname(d)), "bin", "mv"), `#!/bin/bash\ncase "${which}" in ${stop} ;; esac\nexec /bin/mv "$@"\n`, 0o755);
    } }, (r) => {
      assert.equal(r.code, 1);
      assert.doesNotMatch(r.out, /PRONTO|RESERVA/);
      assert.equal(arch(both ? `${r.dir}-anterior` : r.dir), "velho");
      if (both) assert.match(r.out, /está inteira em .*termpad-anterior/);
    });
  }
});

test("instalador do Mac: sobre um pacote que abre, quem troca é o termpad update; quebrado, instala de novo", () => {
  const box = mkdtempSync(join(tmpdir(), "termpad-pacote-mac-"));
  try {
    const run = (dir: string) => {
      const input = script.replace(/\nmain "\$@"\n$/, `\nif update_package "${dir}"; then echo ATUALIZOU; else echo INSTALAR; fi\n`);
      const r = spawnSync("/bin/bash", [], { input, encoding: "utf8", env: { PATH: "/usr/bin:/bin", HOME: box } });
      return { code: r.status, out: r.stdout + r.stderr };
    };
    const make = (name: string, node: number, update: number) => {
      const dir = join(box, name);
      old(dir);
      put(join(dir, "runtime", "bin", "node"), `#!/bin/bash\nexit ${node}\n`, 0o755);
      put(join(dir, "termpad"), `#!/bin/bash\necho "chamou $1"\nexit ${update}\n`, 0o755);
      return dir;
    };
    assert.match(run(make("bom", 0, 0)).out, /chamou update\nATUALIZOU/);
    assert.match(run(make("quebrado", 1, 0)).out, /^INSTALAR/);
    const failed = run(make("falhou", 0, 1));
    assert.equal(failed.code, 1);
    assert.doesNotMatch(failed.out, /INSTALAR|ATUALIZOU/, "não instala por cima de uma atualização que falhou");
    assert.match(run(join(box, "nada")).out, /^INSTALAR/);
  } finally {
    rmSync(box, { recursive: true, force: true });
  }
});

test("pacote do Mac: sem pacote publicado, processador sem pacote ou sistema antigo, vai para a reserva", () => {
  for (const o of [{ published: false }, { nodeOk: false }]) {
    pack({ ...o, before: old }, (r) => {
      assert.match(r.out, /RESERVA/, JSON.stringify(o));
      assert.equal(arch(r.dir), "velho", "a instalação antiga fica igual");
    });
  }
  pack({ machine: "ppc", before: old }, (r) => {
    assert.match(r.out, /RESERVA/);
    assert.equal(r.urls, "", "nem tenta baixar");
  });
});

test("pacote do Mac: arquivo adulterado para tudo, sem cair na reserva", () => {
  pack({ badSum: true, before: old }, (r) => {
    assert.equal(r.code, 1);
    assert.match(r.out, /não confere com o SHA-256/);
    assert.doesNotMatch(r.out, /RESERVA|PRONTO/);
    assert.equal(arch(r.dir), "velho");
  });
});

test("instalador do Mac: o pacote vem antes do git e do Node, e nunca passa por cima de uma cópia do GitHub, atalho ou outra coisa", () => {
  const body = script.slice(script.indexOf("\nmain() {"));
  const at = (text: string) => { const i = body.indexOf(text); assert.ok(i > 0, text); return i; };
  assert.ok(at('if update_package "$dir"') < at('elif install_package "$dir"') && at('elif install_package "$dir"') < at("xcode-select -p"));
  assert.ok(at("ask_yes \"Baixar e instalar") < at('install_package "$dir"'), "pergunta antes");
  assert.match(body, /if update_package "\$dir"; then\n\s+if \[ -n "\$\{TERMPAD:-\}" \]; then return 0; fi[^\n]*\n\s+ready=1\n\s+elif install_package/, "numa aba, só a atualização dispensa a configuração; instalar em outra pasta não");
  assert.match(body, /if \[ ! -L "\$dir" \] && \[ ! -e "\$dir\/\.git" \] && \{ \[ -f "\$dir\/pacote\.json" \] \|\| \[ -z "\$\(ls -A "\$dir" 2>\/dev\/null\)" \]; \} && has_keyboard; then/);
});
