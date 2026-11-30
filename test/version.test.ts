import { test, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { AddressInfo } from "node:net";
import { createServer } from "../src/server.ts";
import { TERMPAD_VERSION } from "../src/version.ts";
import { FakePty } from "./helpers.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const pkgVersion = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).version as string;

const TOKEN = "token-versao-1234567890";
const srv = createServer({ token: TOKEN, spawn: (c, r) => new FakePty(c, r), sessionTtlMs: 60_000, scrollbackChars: 10_000 });
await new Promise<void>((r) => srv.http.listen(0, "127.0.0.1", r));
const base = `127.0.0.1:${(srv.http.address() as AddressInfo).port}`;
after(() => srv.close());

test("TERMPAD_VERSION é a versão do package.json", () => {
  assert.match(TERMPAD_VERSION, /^\d+\.\d+\.\d+$/);
  assert.equal(TERMPAD_VERSION, pkgVersion);
});

test("GET /api/version exige token e devolve a versão com headers de segurança", async () => {
  const noAuth = await fetch(`http://${base}/api/version`);
  assert.equal(noAuth.status, 401);

  const wrong = await fetch(`http://${base}/api/version`, { headers: { Authorization: "Bearer errado" } });
  assert.equal(wrong.status, 401);

  const ok = await fetch(`http://${base}/api/version`, { headers: { Authorization: `Bearer ${TOKEN}` } });
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get("x-frame-options"), "DENY");
  assert.match(ok.headers.get("cache-control") ?? "", /no-store/);
  assert.deepEqual(await ok.json(), { version: pkgVersion });

  const post = await fetch(`http://${base}/api/version`, {
    method: "POST",
    headers: { Authorization: `Bearer ${TOKEN}` },
  });
  assert.equal(post.status, 404);
});

test("versão do app iOS (Info.plist) acompanha a do package.json", () => {
  const plist = readFileSync(join(ROOT, "ios", "Termpad", "Info.plist"), "utf8");
  const m = /<key>CFBundleShortVersionString<\/key>\s*<string>([^<]+)<\/string>/.exec(plist);
  assert.ok(m, "CFBundleShortVersionString presente");
  assert.equal(m[1], pkgVersion, "atualize ios/Termpad/Info.plist junto com o package.json");
});
