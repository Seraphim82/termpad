import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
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
