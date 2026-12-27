/** Terminal real do responder; só comandos falsos, sem instalação no Mac. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const path = (p: string) => fileURLToPath(new URL(`../${p}`, import.meta.url));

const marker = "marcador-privado-do-teste";
const qr = 'print("Aponte a câmera do iPad para este QR Code:"); print(("█" * 12 + "\\n") * 8)';
function respond(code: string, env: NodeJS.ProcessEnv = {}) {
  return spawnSync("python3", [path("instalador/responder.py"), "python3", "-c", code], {
    encoding: "utf8", timeout: 10_000,
    env: { ...process.env, SAIDA_SEGURA: "1", EXIGIR_QR: "0", RESPONDER_TIMEOUT: "5", ...env },
  });
}

test("responder seguro: QR aparece, é confirmado e nenhum bloco/link/token/código sai", () => {
  const r = respond(`print(${JSON.stringify(marker)}); print("http://localhost/#t=${marker}"); print("#p=${marker}"); ${qr}`, { EXIGIR_QR: "1", SAIDA_SEGURA: "0" });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /QR observado/);
  assert.doesNotMatch(r.stdout + r.stderr, new RegExp(`${marker}|[█▀▄]|#p=|#t=`));
});

test("responder seguro: exige matriz além do título, preserva falhas e não revela erro privado", () => {
  for (const code of [
    'print("Aponte a câmera do iPad para este QR Code:")',
    'print(("█" * 12 + "\\n") * 8)',
    `${qr}; raise RuntimeError(${JSON.stringify(marker)})`,
  ]) {
    const r = respond(code, { EXIGIR_QR: "1" });
    assert.equal(r.status, 1);
    assert.doesNotMatch(r.stdout + r.stderr, new RegExp(`${marker}|[█▀▄]`));
  }
  const r = respond(`print(${JSON.stringify(marker)}); raise SystemExit(7)`);
  assert.equal(r.status, 1);
  assert.doesNotMatch(r.stdout + r.stderr, new RegExp(marker));
});

test("responder seguro: responde pelo /dev/tty e recusa comando que ultrapassa o prazo", () => {
  const r = respond('import os; print("Continuar? [S/n]:", flush=True); fd=os.open("/dev/tty", os.O_RDONLY); answer=os.read(fd, 100); raise SystemExit(0 if answer.strip() == b"s" else 1)', { RESPOSTA: "s" });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, "");
  const late = respond(`import time; print(${JSON.stringify(marker)}, flush=True); time.sleep(10)`, { RESPONDER_TIMEOUT: "1" });
  assert.equal(late.status, 1);
  assert.match(late.stdout, /não terminou/);
  assert.doesNotMatch(late.stdout + late.stderr, new RegExp(marker));
});

test("responder: modo antigo continua mostrando texto comum e omitindo o QR", () => {
  const r = respond(`print("texto comum"); ${qr}; print("#p=${marker}")`, { SAIDA_SEGURA: "0" });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /texto comum/);
  assert.doesNotMatch(r.stdout, new RegExp(`${marker}|[█▀▄]`));
});

test("responder: prazo fora dos limites é recusado antes de executar o comando", () => {
  for (const timeout of ["0", "-1", "1801", "invalido"]) {
    const r = respond(`print(${JSON.stringify(marker)})`, { RESPONDER_TIMEOUT: timeout });
    assert.equal(r.status, 1);
    assert.equal(r.stdout, "");
    assert.doesNotMatch(r.stderr, new RegExp(marker));
  }
});
