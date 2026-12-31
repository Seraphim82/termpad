/** Código de pareamento de uso único (3 minutos) no lugar do token no QR. */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createPairingCode, PAIRING_TTL_MS, pairingFileFor, redeemPairingCode } from "../src/pairing.ts";
import { stripTokenFragment, withPairingCode } from "../src/qr.ts";
import { createServer } from "../src/server.ts";
import { FakePty } from "./helpers.ts";
// @ts-ignore: módulo JS do navegador, testado direto no Node.
import { pairCodeFromHash } from "../public/keys.js";

const tmp = () => mkdtempSync(join(tmpdir(), "termpad-pair-"));

test("código: 128 bits, só o hash vai para o disco (0600), vale 3 minutos", () => {
  const dir = tmp();
  try {
    const file = join(dir, "pairing.json");
    const { code, expiresAt } = createPairingCode(file, 1_000);
    assert.match(code, /^[A-Za-z0-9_-]{22}$/);
    assert.equal(expiresAt, 1_000 + PAIRING_TTL_MS);
    assert.equal(PAIRING_TTL_MS, 3 * 60_000);
    assert.equal(statSync(file).mode & 0o777, 0o600);
    const disk = readFileSync(file, "utf8");
    assert.ok(!disk.includes(code), "o código em si nunca fica em disco");
    assert.equal(pairingFileFor("/h/.termpad/token"), "/h/.termpad/pairing.json");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("uso único: vale uma vez; errado não derruba o código certo; expira em 3 min", () => {
  const dir = tmp();
  try {
    const file = join(dir, "pairing.json");
    const { code } = createPairingCode(file, 0);
    assert.equal(redeemPairingCode(file, "x".repeat(22), 1), false, "código errado");
    assert.equal(redeemPairingCode(file, code, 2), true, "errado antes não consumiu o certo");
    assert.equal(redeemPairingCode(file, code, 3), false, "segunda vez não vale");
    assert.equal(existsSync(file), false);

    const late = createPairingCode(file, 0);
    assert.equal(redeemPairingCode(file, late.code, PAIRING_TTL_MS + 1), false, "depois de 3 min não vale");
    assert.equal(existsSync(file), false, "expirado é apagado");

    const first = createPairingCode(file, 0);
    const second = createPairingCode(file, 0);
    assert.equal(redeemPairingCode(file, first.code, 1), false, "gerar outro invalida o anterior");
    assert.equal(redeemPairingCode(file, second.code, 1), true);

    for (const bad of [undefined, null, 42, "", "curto", "a".repeat(23), "a".repeat(21) + "/", { code: "x" }]) {
      createPairingCode(file, 0);
      assert.equal(redeemPairingCode(file, bad, 1), false, JSON.stringify(bad));
    }
    writeFileSync(file, "lixo");
    assert.equal(redeemPairingCode(file, "a".repeat(22), 1), false, "arquivo corrompido não quebra");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("QR: troca #t=TOKEN por #p=CÓDIGO e nunca mostra nenhum dos dois em texto", () => {
  assert.equal(withPairingCode("https://mac.ts.net/#t=segredo", "C".repeat(22)), `https://mac.ts.net/#p=${"C".repeat(22)}`);
  assert.equal(stripTokenFragment("https://mac.ts.net/#p=abc"), "https://mac.ts.net/");
  assert.equal(stripTokenFragment("https://mac.ts.net/#t=abc"), "https://mac.ts.net/");
  assert.equal(pairCodeFromHash(`#p=${"A".repeat(22)}`), "A".repeat(22));
  assert.equal(pairCodeFromHash("#p=curto"), null);
  assert.equal(pairCodeFromHash("#t=token"), null);
});

// ---------------------------------------------------------------- rotas

const TOKEN = "token-de-teste-1234567890";
const NOTIFY_KEY = "chave-de-aviso-abcdefghijkl";
const dir = tmp();
const pairingFile = join(dir, "pairing.json");
const srv = createServer({
  token: TOKEN,
  notifyKey: NOTIFY_KEY,
  pairingFile,
  spawn: (c, r) => new FakePty(c, r),
  sessionTtlMs: 60_000,
  scrollbackChars: 1_000,
  maxAuthFailuresPerMin: 5,
});
await new Promise<void>((r) => srv.http.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${(srv.http.address() as AddressInfo).port}`;
after(async () => {
  await srv.close();
  rmSync(dir, { recursive: true, force: true });
});

const pair = (code: unknown, xff?: string) =>
  fetch(`${base}/api/pair`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(xff ? { "X-Forwarded-For": xff } : {}) },
    body: JSON.stringify({ code }),
  });

test("POST /api/pair troca o código pelo token uma única vez", async () => {
  const { code } = createPairingCode(pairingFile);
  const ok = await pair(code);
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), { token: TOKEN });
  assert.equal((await pair(code)).status, 401, "o mesmo QR não serve de novo");
});

test("POST /api/pair/new exige o token (a chave de avisos dos shells não serve) e gera código válido", async () => {
  const noAuth = await fetch(`${base}/api/pair/new`, { method: "POST" });
  assert.equal(noAuth.status, 401);
  const withKey = await fetch(`${base}/api/pair/new`, { method: "POST", headers: { Authorization: `Bearer ${NOTIFY_KEY}` } });
  assert.equal(withKey.status, 401);
  const res = await fetch(`${base}/api/pair/new`, { method: "POST", headers: { Authorization: `Bearer ${TOKEN}` } });
  assert.equal(res.status, 201);
  const body = await res.json();
  assert.equal(body.expiresInSec, 180);
  assert.equal((await pair(body.code)).status, 200);
});

test("chutar códigos esbarra no limite de tentativas (429), sem tocar no código certo", async () => {
  const { code } = createPairingCode(pairingFile);
  let blocked = false;
  for (let i = 0; i < 10 && !blocked; i++) {
    const r = await pair("Z".repeat(22));
    blocked = r.status === 429;
  }
  assert.ok(blocked, "depois de 5 erros por minuto, 429");
  assert.equal((await pair(code)).status, 429, "bloqueado até para o certo enquanto durar o limite");
  assert.equal(existsSync(pairingFile), true, "o código certo continua lá");
});

test("npm run qr real: o QR leva #p= (nunca #t=) e o código gerado funciona", async () => {
  const home = tmp();
  try {
    const root = fileURLToPath(new URL("..", import.meta.url));
    const out = execFileSync(process.execPath, [join(root, "src", "pair.ts"), "--show-link"], {
      env: { PATH: process.env.PATH ?? "", HOME: home, TERMPAD_TOKEN: "tok_cli_1234567890abcdef", TERMPAD_PUBLIC_URL: "https://mac.tail1234.ts.net" },
      encoding: "utf8",
    });
    const link = /https:\/\/mac\.tail1234\.ts\.net\/#p=([A-Za-z0-9_-]{22})/.exec(out);
    assert.ok(link, `link com #p= na saída:\n${out}`);
    assert.doesNotMatch(out, /#t=/, "o token permanente não aparece");
    assert.doesNotMatch(out, /tok_cli_1234567890abcdef/);
    assert.match(out, /vale 3 minutos/);
    assert.equal(redeemPairingCode(join(home, ".termpad", "pairing.json"), link[1]), true, "o código do QR troca pelo token");
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("fecha fechado: se o arquivo não puder ser removido, NÃO diz que pareou (achado 31/12/2026)", () => {
  const dir = mkdtempSync(join(tmpdir(), "termpad-pair-ro-"));
  try {
    const file = join(dir, "pairing.json");
    const { code } = createPairingCode(file, 0);
    // Pasta sem escrita: o unlink/rename do arquivo falha.
    chmodSync(dir, 0o500);
    try {
      const ok = redeemPairingCode(file, code, 1_000);
      assert.equal(ok, false, "código não pode valer se não foi possível consumi-lo");
    } finally {
      chmodSync(dir, 0o700); // para o teste conseguir apagar depois
    }
    // E o código continua lá, mas agora que dá para remover, ele é consumido e vale uma vez só.
    assert.equal(existsSync(file), true);
    assert.equal(redeemPairingCode(file, code, 1_000), true);
    assert.equal(redeemPairingCode(file, code, 1_000), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("corrida: dois resgates do código certo ao mesmo tempo, só um vence", async () => {
  const dir = mkdtempSync(join(tmpdir(), "termpad-pair-race-"));
  try {
    const file = join(dir, "pairing.json");
    const { code } = createPairingCode(file, 0);
    // renameSync é síncrono; para simular a corrida, dispara os dois no mesmo tick.
    const results = await Promise.all([
      Promise.resolve().then(() => redeemPairingCode(file, code, 1_000)),
      Promise.resolve().then(() => redeemPairingCode(file, code, 1_000)),
    ]);
    assert.equal(results.filter(Boolean).length, 1, "exatamente um resgate pode vencer");
    assert.equal(existsSync(file), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
