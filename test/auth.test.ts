import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateToken, loadOrCreateToken, rotateToken, verifyToken } from "../src/auth.ts";

const tmp = () => mkdtempSync(join(tmpdir(), "termpad-"));

test("tokens são longos e diferentes", () => {
  const a = generateToken(), b = generateToken();
  assert.notEqual(a, b);
  assert.equal(a.length, 32);
  assert.match(a, /^[A-Za-z0-9_-]+$/);
});

test("cria token com permissão 0600 e reaproveita depois", () => {
  const file = join(tmp(), "sub", "token");
  const first = loadOrCreateToken(file);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.equal(loadOrCreateToken(file), first);
  assert.equal(readFileSync(file, "utf8").trim(), first);
});

test("arquivo com token curto demais é substituído", () => {
  const file = join(tmp(), "token");
  writeFileSync(file, "curto");
  assert.notEqual(loadOrCreateToken(file), "curto");
});

test("rotateToken gera um token diferente e mantém permissão 0600", () => {
  const file = join(tmp(), "token");
  const first = loadOrCreateToken(file);
  const rotated = rotateToken(file);
  assert.notEqual(rotated, first);
  assert.equal(rotated.length, 32);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.equal(loadOrCreateToken(file), rotated);
});

test("verifyToken", () => {
  assert.equal(verifyToken("segredo-1234", "segredo-1234"), true);
  assert.equal(verifyToken("segredo-123", "segredo-1234"), false);
  assert.equal(verifyToken("", "x"), false);
  assert.equal(verifyToken(null, "x"), false);
  assert.equal(verifyToken(undefined, "x"), false);
});

test("reusar um token frouxo reaperta para 0600 (achado 31/12/2026)", () => {
  const dir = tmp();
  const file = join(dir, "token");
  const token = loadOrCreateToken(file);
  // Simula um arquivo que ficou legível por outras contas (cópia, backup, outra ferramenta).
  chmodSync(file, 0o644);
  assert.equal(statSync(file).mode & 0o777, 0o644);
  // Ao ligar de novo, o mesmo token volta, mas a permissão é apertada.
  assert.equal(loadOrCreateToken(file), token);
  assert.equal(statSync(file).mode & 0o777, 0o600);
});
