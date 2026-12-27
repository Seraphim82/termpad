/** Valida o contrato da CI e os auxiliares localmente; não executa instalar/desinstalar nem Docker. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const path = (p: string) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const read = (p: string) => readFileSync(path(p), "utf8");
const flow = read(".github/workflows/instalador.yml");
const published = read(".github/workflows/instalador-publicado.yml");
const job = (name: string) => new RegExp(`^  ${name}:\\n([^]*?)(?=^  [a-z-]+:\\n|(?![^]))`, "m").exec(flow)?.[1] ?? "";

test("publicado: só disparo manual/publicação, sem depender de artefato ou bloquear o rascunho", () => {
  assert.match(published, /workflow_dispatch:/);
  assert.match(published, /release:\n    types: \[published\]/);
  assert.doesNotMatch(published, /pull_request|^  push:|download-artifact|setup-node|secrets\.|contents: write/m);
  assert.match(published, /sudo useradd --create-home --shell \/bin\/bash termpad-publicado/);
  assert.match(published, /sudo runuser -u termpad-publicado -- env -i/);
  assert.match(published, /sudo loginctl enable-linger termpad-publicado/);
  assert.match(published, /if: always\(\)/);
  assert.doesNotMatch(flow, /instalador-publicado|testar-publicado/);
  const script = read("instalador/testar-publicado.sh");
  const command = 'curl -fsSL https://raw.githubusercontent.com/Seraphim82/termpad/main/install-linux.sh | bash';
  assert.ok(read("README.md").includes(command));
  assert.ok(script.includes(command), "comando idêntico ao README");
  assert.match(script, /EXIGIR_QR=1 python3 "\$aqui\/responder.py" bash -o pipefail -c/);
  assert.match(script, /unset TERMPAD_PACOTE_URL/);
  assert.match(script, /conferir_instalacao[^]*pairing.json[^]*conferir_desinstalacao/);
});

test("systemd: job isolado, systemd PID 1, cgroups e conta comum, sem alterar o job anterior", () => {
  const systemd = job("testar-linux-systemd");
  assert.match(systemd, /needs: montar-linux/);
  assert.match(systemd, /imagem: \["fedora:latest", "archlinux:latest"\]/);
  assert.match(systemd, /name: pacotes-ubuntu-22\.04/);
  assert.match(systemd, /docker run -d[^]*--privileged --cgroupns=host/);
  assert.match(systemd, /\/sys\/fs\/cgroup:\/sys\/fs\/cgroup:rw/);
  assert.match(systemd, /trap 'docker rm -f/);
  assert.match(systemd, /test "\$\(cat \/proc\/1\/comm\)" = systemd/);
  assert.match(systemd, /runuser -u termpad-systemd -- env -i/);
  assert.match(systemd, /bash \/trabalho\/instalador\/testar-systemd.sh \/trabalho\/pacotes/);
  assert.doesNotMatch(job("testar-linux-distros"), /--privileged|systemctl|testar-systemd/);
  const dockerfile = read("instalador/systemd.Dockerfile");
  assert.match(dockerfile, /dnf install -y systemd systemd-pam dbus-broker/);
  assert.match(dockerfile, /pacman -Syu --noconfirm --needed systemd dbus/);
  assert.match(dockerfile, /CMD \["\/usr\/lib\/systemd\/systemd"\]/);
  assert.match(read("instalador/testar-systemd.sh"), /conferir_instalacao\nconferir_reinicio\nconferir_desinstalacao/);
});

test("roteiros novos: só leitura da sintaxe no Mac; nenhum caminho manual para simular serviço", () => {
  for (const name of ["servico-ci.sh", "testar-publicado.sh", "testar-systemd.sh"]) {
    execFileSync("/bin/bash", ["-n", path(`instalador/${name}`)]);
  }
  const lib = read("instalador/servico-ci.sh");
  assert.match(lib, /cat \/proc\/1\/comm/);
  assert.match(lib, /GITHUB_ACTIONS/);
  assert.match(lib, /SAIDA_SEGURA=1/);
  assert.match(lib, /cmp -s "\$obra\/antes.json" "\$obra\/depois.json"/);
  assert.doesNotMatch(lib, /cat .*\.log|tail .*\.log|runtime\/bin\/node.*main.ts/);
});

// Exercita o verificador com systemctl falso, sem iniciar serviço ou roteiro de instalação.
function checkRestart(mode: string) {
  const box = mkdtempSync(join(tmpdir(), "termpad-reinicio-ci-"));
  try {
    writeFileSync(join(box, "state"), "antes");
    writeFileSync(join(box, "systemctl"), `#!/bin/bash
printf '%s\\n' "$*" >> "$BOX/comandos"
shift
case "$1" in
  kill) echo depois > "$BOX/state" ;;
  show)
    phase=$(cat "$BOX/state")
    if [ "$4" = MainPID ]; then
      if [ "$phase" = antes ] || [ "$MODE" = mesmo-pid ]; then echo 101; else echo 202; fi
    else
      if [ "$phase" = antes ] || [ "$MODE" = sem-contagem ]; then echo 0; else echo 1; fi
    fi ;;
  is-active) [ "$MODE" != inativo ] ;;
  *) exit 1 ;;
esac
`, { mode: 0o755 });
    const r = spawnSync("/bin/bash", ["-c", 'source "$LIB"; sleep() { :; }; responde() { if [ "$1" = / ]; then echo 200; else echo "$API"; fi; }; conferir_reinicio'], {
      encoding: "utf8", env: { ...process.env, PATH: `${box}:/usr/bin:/bin`, BOX: box, MODE: mode, LIB: path("instalador/servico-ci.sh"), API: mode === "api-aberta" ? "200" : "401" },
    });
    return { ...r, commands: readFileSync(join(box, "comandos"), "utf8") };
  } finally { rmSync(box, { recursive: true, force: true }); }
}

test("reinício: só aceita novo PID + NRestarts maior + HTTP protegido; não pede restart", () => {
  const r = checkRestart("ok");
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Reinício automático confirmado/);
  assert.match(r.commands, /kill --signal=SIGKILL --kill-whom=main termpad.service/);
  assert.doesNotMatch(r.commands, /\b(restart|start|stop)\b/);
  for (const mode of ["mesmo-pid", "sem-contagem", "inativo", "api-aberta"]) {
    const invalid = checkRestart(mode);
    assert.equal(invalid.status, 1, mode);
    assert.doesNotMatch(invalid.stdout, /Reinício automático confirmado/, mode);
  }
});
