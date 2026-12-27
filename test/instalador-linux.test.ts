/**
 * Pacote pronto no install-linux.sh. A função roda de verdade no bash, com pacote de mentira e `curl` falso que copia
 * de uma pasta: nada é baixado nem instalado fora da pasta do teste. O caminho antigo (git) está em host-linux.test.ts.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const script = readFileSync(fileURLToPath(new URL("../install-linux.sh", import.meta.url)), "utf8");
const put = (file: string, text: string, mode = 0o644) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
  chmodSync(file, mode);
};

interface Opts {
  machine?: string;
  published?: boolean;
  badSum?: boolean;
  nodeOk?: boolean;
  before?: (dir: string) => void;
}

function pack(o: Opts, check: (r: { code: number | null; out: string; dir: string; urls: string }) => void) {
  const box = mkdtempSync(join(tmpdir(), "termpad-pacote-linux-"));
  try {
    const bin = join(box, "bin");
    const site = join(box, "site");
    const dir = join(box, "casa com espaço", "termpad");
    const log = join(box, "curl.log");
    mkdirSync(site);
    put(join(bin, "uname"), `#!/bin/bash\necho ${o.machine ?? "x86_64"}\n`, 0o755);
    put(join(bin, "curl"), `#!/bin/bash\necho "$4" >> "${log}"\ncp "${site}/$(basename "$4")" "$3" 2>/dev/null || exit 22\n`, 0o755);
    if (!existsSync("/usr/bin/sha256sum")) put(join(bin, "sha256sum"), '#!/bin/bash\nexec /usr/bin/shasum -a 256 "$@"\n', 0o755);
    if (o.published !== false) {
      for (const arch of ["x64", "arm64"]) {
        const src = join(box, arch);
        put(join(src, "termpad", "pacote.json"), JSON.stringify({ arch }));
        put(join(src, "termpad", "runtime", "bin", "node"), `#!/bin/bash\nexit ${o.nodeOk === false ? 1 : 0}\n`, 0o755);
        const name = `termpad-linux-${arch}.tar.gz`;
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

test("pacote do Linux: instala o do processador certo, vindo da última versão no GitHub", () => {
  for (const [machine, want] of [["x86_64", "x64"], ["aarch64", "arm64"]] as const) {
    pack({ machine }, (r) => {
      assert.match(r.out, /conferido[^]*Instalado em[^]*PRONTO/);
      assert.equal(arch(r.dir), want);
      assert.match(r.urls, new RegExp(`^https://github\\.com/Seraphim82/termpad/releases/latest/download/termpad-linux-${want}\\.tar\\.gz\n`));
    });
  }
});

test("pacote do Linux: instalar de novo troca a versão, sem sobras da antiga", () => {
  pack({ before: (d) => { old(d); put(join(d, "sobra.ts"), "x"); } }, (r) => {
    assert.match(r.out, /PRONTO/);
    assert.equal(arch(r.dir), "x64");
    assert.ok(!existsSync(join(r.dir, "sobra.ts")));
  });
});

test("pacote do Linux: sem pacote publicado, processador sem pacote ou sistema antigo, vai para a reserva", () => {
  for (const o of [{ published: false }, { nodeOk: false }]) {
    pack({ ...o, before: old }, (r) => {
      assert.match(r.out, /RESERVA/, JSON.stringify(o));
      assert.equal(arch(r.dir), "velho", "a instalação antiga fica igual");
    });
  }
  pack({ machine: "riscv64", before: old }, (r) => {
    assert.match(r.out, /RESERVA/);
    assert.equal(r.urls, "", "nem tenta baixar");
  });
});

test("pacote do Linux: arquivo adulterado para tudo, sem cair na reserva", () => {
  pack({ badSum: true, before: old }, (r) => {
    assert.equal(r.code, 1);
    assert.match(r.out, /não confere com o SHA-256/);
    assert.doesNotMatch(r.out, /RESERVA|PRONTO/);
    assert.equal(arch(r.dir), "velho");
  });
});
