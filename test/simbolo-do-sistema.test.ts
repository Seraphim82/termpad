/** O título dos avisos leva o nome do sistema, para saber de qual computador vieram. O nome da máquina não sai. */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";
import { buildNtfyPublish, createNtfyTopic, markedTitle, systemMark } from "../src/notify.ts";
import { createPushChannels } from "../src/push-channels.ts";
import { createServer } from "../src/server.ts";
import { FakePty } from "./helpers.ts";

test("systemMark: Mac, Linux e Windows; sistema desconhecido fica sem nome", () => {
  assert.equal(systemMark("darwin"), "Mac");
  assert.equal(systemMark("linux"), "Linux");
  assert.equal(systemMark("win32"), "Windows");
  assert.equal(systemMark("freebsd"), "");
  assert.equal(markedTitle("termpad", ""), "termpad");
  assert.equal(markedTitle("termpad", "Linux"), "Linux · termpad");
});

test("ntfy: só o título muda; sem sistema fica só a IA", () => {
  const plain = JSON.parse(buildNtfyPublish("https://n.exemplo", "canal", "stop", "agy").body);
  const marked = JSON.parse(buildNtfyPublish("https://n.exemplo", "canal", "stop", "agy", "Linux").body);
  assert.equal(plain.title, "agy");
  assert.deepEqual(marked, { ...plain, title: "Linux · agy" });
});

const dir = mkdtempSync(join(tmpdir(), "termpad-simbolo-"));
after(() => rmSync(dir, { recursive: true, force: true }));

test("canais: aviso e teste saem com o sistema e sem o nome da máquina", async () => {
  createNtfyTopic(join(dir, "ntfy-topic"));
  writeFileSync(join(dir, "s.json"), "{}");
  const bodies: string[] = [];
  const channels = createPushChannels({
    stateDir: dir,
    projectDir: dir,
    settingsFile: join(dir, "s.json"),
    env: {},
    mark: "Linux",
    fetchImpl: (async (_u: unknown, o: RequestInit) => {
      bodies.push(String(o.body));
      return new Response("{}", { status: 200 });
    }) as unknown as typeof fetch,
  });
  assert.equal(await channels.push("stop", "codex"), "sent");
  assert.equal((await channels.test()).ntfy, "sent");
  assert.deepEqual(bodies.map((b) => JSON.parse(b).title), ["Linux · Codex", "Linux · termpad"]);
  for (const b of bodies) assert.ok(!b.includes(hostname()));
});

test("página: a notificação do app recebe o sistema do servidor", async () => {
  for (const [platform, title] of [["linux", "Linux"], ["darwin", "Mac"], ["win32", "Windows"], ["freebsd", ""]] as const) {
    const srv = createServer({
      token: "token-de-teste-simbolo-1234567890",
      platform,
      spawn: (c, r) => new FakePty(c, r),
      sessionTtlMs: 1_000,
      scrollbackChars: 100,
    });
    await new Promise<void>((r) => srv.http.listen(0, "127.0.0.1", r));
    try {
      const js = await (await fetch(`http://127.0.0.1:${(srv.http.address() as AddressInfo).port}/app.js`)).text();
      assert.ok(js.includes(`const HOST_SYSTEM = "${title}";`), platform);
      assert.ok(!js.includes("__HOST_MARK__"));
    } finally {
      srv.close();
    }
  }
});
