/** Contêineres reutilizam o pacote Ubuntu; estes testes locais não simulam validação real das distros. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const path = (p: string) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const flow = readFileSync(path(".github/workflows/instalador.yml"), "utf8");
const script = readFileSync(path("instalador/testar-distros.sh"), "utf8");
const job = (name: string) => new RegExp(`^  ${name}:\\n([^]*?)(?=^  [a-z-]+:\\n|(?![^]))`, "m").exec(flow)?.[1] ?? "";

test("distros na CI: Fedora e Arch usam o artefato x64 já montado, sem reconstruir", () => {
  const distro = job("testar-linux-distros");
  assert.match(distro, /needs: montar-linux/);
  assert.match(distro, /imagem: \["fedora:latest", "archlinux:latest"\]/);
  assert.match(distro, /fail-fast: false/);
  assert.match(distro, /name: pacotes-ubuntu-22\.04\n/);
  assert.match(distro, /docker run --rm -v "\$PWD:\/trabalho:ro" "\$IMAGEM"/);
  assert.match(distro, /dnf install -y/);
  assert.match(distro, /pacman -Syu --noconfirm --needed/);
  assert.match(distro, /useradd --create-home --shell \/bin\/bash termpad-ci/);
  assert.match(distro, /runuser -u termpad-ci -- env HOME=\/home\/termpad-ci/);
  assert.match(distro, /bash \/trabalho\/instalador\/testar-distros.sh \/trabalho\/pacotes/);
  assert.doesNotMatch(distro, /setup-node|npm (ci|install)|src\/pacote.ts|--privileged/);
});

test("distros na CI: falha bloqueia o rascunho pela dependência transitiva, sem mudar o teste Ubuntu", () => {
  assert.match(job("rascunho"), /needs: \[testar-linux, testar-mac\]/);
  assert.match(job("testar-linux"), /needs: \[montar-linux, testar-linux-distros\]/);
  assert.match(job("testar-linux"), /bash instalador\/testar.sh pacotes/);
  assert.match(job("testar-linux-distros"), /serviço e iPad PENDENTES/);
  assert.match(script, /PENDENTE: serviço systemd e iPad; servidor iniciado e parado à mão/);
  assert.doesNotMatch(script, /systemctl|service:install/);
});

test("roteiro das distros: sintaxe válida e recusa fora da CI antes de acessar a conta", () => {
  execFileSync("/bin/bash", ["-n", path("instalador/testar-distros.sh")]);
  const r = spawnSync("/bin/bash", [path("instalador/testar-distros.sh"), "/nao-existe"], {
    encoding: "utf8", env: { ...process.env, GITHUB_ACTIONS: "false", HOME: "/nao-existe" },
  });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /só roda no GitHub Actions/);
  assert.equal(r.stdout, "");
});

test("roteiro das distros: recusa Mac e root antes de ler os pacotes", () => {
  const box = mkdtempSync(join(tmpdir(), "termpad-distros-guard-"));
  try {
    for (const [system, uid, expected] of [["Darwin", "501", /exige Linux/], ["Linux", "0", /Não rode como root/]] as const) {
      writeFileSync(join(box, "uname"), `#!/bin/bash\necho ${system}\n`, { mode: 0o755 });
      writeFileSync(join(box, "id"), `#!/bin/bash\necho ${uid}\n`, { mode: 0o755 });
      const r = spawnSync("/bin/bash", [path("instalador/testar-distros.sh"), "/nao-existe"], {
        encoding: "utf8", env: { ...process.env, GITHUB_ACTIONS: "true", HOME: "/nao-existe", PATH: `${box}:/usr/bin:/bin` },
      });
      assert.equal(r.status, 1);
      assert.match(r.stderr, expected);
      assert.equal(r.stdout, "");
    }
  } finally { rmSync(box, { recursive: true, force: true }); }
});

test("inventário da conta: ignora apenas o pacote preservado, detecta sobras e mudanças sem expor conteúdo", () => {
  const box = mkdtempSync(join(tmpdir(), "termpad-conta-"));
  const inventory = () => execFileSync("python3", [path("instalador/conta.py"), box], { encoding: "utf8" });
  try {
    writeFileSync(join(box, ".bashrc"), "configuração pessoal\n", { mode: 0o600 });
    symlinkSync("ausente", join(box, "link-quebrado"));
    const before = inventory();
    assert.doesNotMatch(before, /configuração pessoal/);
    assert.match(before, /link-quebrado/);
    mkdirSync(join(box, "termpad"));
    writeFileSync(join(box, "termpad", "pacote.json"), "{}");
    assert.equal(inventory(), before, "pasta do pacote preservada por contrato");
    writeFileSync(join(box, ".bashrc"), "mudou\n");
    assert.notEqual(inventory(), before, "detecta conteúdo alterado");
    writeFileSync(join(box, ".bashrc"), "configuração pessoal\n");
    assert.equal(inventory(), before);
    chmodSync(join(box, ".bashrc"), 0o644);
    assert.notEqual(inventory(), before, "detecta permissões alteradas");
    chmodSync(join(box, ".bashrc"), 0o600);
    mkdirSync(join(box, ".termpad-instalando.sobra"));
    assert.notEqual(inventory(), before, "detecta inclusive diretório vazio");
    rmSync(join(box, ".termpad-instalando.sobra"), { recursive: true });
    rmSync(join(box, "link-quebrado"));
    symlinkSync("outro-ausente", join(box, "link-quebrado"));
    assert.notEqual(inventory(), before, "detecta mudança no destino do link");
  } finally { rmSync(box, { recursive: true, force: true }); }
});

test("roteiro das distros: verifica soma negativa e positiva, HTTP protegido e conta depois de desinstalar", () => {
  assert.match(script, /printf '%064d  %s\\n' 0 "\$arquivo"/);
  assert.match(script, /if python3 "\$aqui\/responder.py" bash "\$aqui\/\.\.\/install-linux.sh"[^]*falha "aceitou SHA-256 adulterado"/);
  assert.match(script, /grep -q 'não confere com o SHA-256'/);
  assert.match(script, /cmp "\$obra\/antes.json" "\$obra\/recusado.json"/);
  assert.match(script, /cp "\$obra\/correto.sha256" "\$obra\/publicado\/\$arquivo.sha256"/);
  assert.match(script, /grep -q 'Arquivo conferido \(SHA-256\)'/);
  assert.match(script, /TERMPAD_DAEMON=1 "\$app\/runtime\/bin\/node" "\$app\/src\/main.ts"/);
  assert.match(script, /\$\(responde \/\)" = 200/);
  assert.match(script, /\$\(responde \/api\/version\)" = 401/);
  assert.match(script, /kill "\$servidor"[^]*RESPOSTA=s python3 "\$aqui\/responder.py" "\$app\/termpad" uninstall/);
  assert.match(script, /cmp "\$obra\/antes.json" "\$obra\/depois.json"/);
  assert.doesNotMatch(script, /cat .*\.log|tail .*\.log/);
});
