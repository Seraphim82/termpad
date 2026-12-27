/** Versão 2.5, item 1: o servidor informa o sistema e o nome da aba segue o shell; no Mac nada muda. */
import { test } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { shellTabName } from "../src/config.ts";
import { createServer } from "../src/server.ts";
import { SessionManager } from "../src/sessions.ts";
import { TERMPAD_VERSION } from "../src/version.ts";
// @ts-ignore: módulo JS do navegador.
import { restoredTabName } from "../public/workspaces.js";
import { FakePty } from "./helpers.ts";

const TOKEN = "token-linux-1234567890";
const manager = (shellName?: string) =>
  new SessionManager((c, r) => new FakePty(c, r), { ttlMs: 60_000, scrollbackChars: 1000, shellName });

test("shellTabName: nome do programa; shell desconhecido vira \"shell\"", () => {
  assert.equal(shellTabName("/bin/zsh"), "zsh");
  assert.equal(shellTabName("/bin/bash"), "bash");
  assert.equal(shellTabName("bash"), "bash");
  assert.equal(shellTabName("/usr/bin/fish"), "fish");
  for (const odd of ["", "/", "/opt/meu shell", "/bin/<b>x</b>", "/bin/BASH"]) assert.equal(shellTabName(odd), "shell", odd);
});

test("aba: sem shell informado ou com zsh continua \"zsh N\"; com bash é \"bash N\"", () => {
  for (const [shell, first, second] of [[undefined, "zsh 1", "zsh 2"], ["zsh", "zsh 1", "zsh 2"], ["bash", "bash 1", "bash 2"]] as const) {
    const mgr = manager(shell);
    assert.equal(mgr.getOrCreate(null, 80, 24).name, first);
    assert.equal(mgr.getOrCreate(null, 80, 24).name, second);
  }
});

test("aba bash: reaproveita o menor número livre; outro prefixo ou nome parecido não ocupa", () => {
  const mgr = manager("bash");
  const a = mgr.getOrCreate(null, 80, 24);
  const b = mgr.getOrCreate(null, 80, 24);
  for (const name of ["zsh 1", "bash 01", "bash 1 api", "bash"]) {
    mgr.rename(a.id, name);
    const again = mgr.getOrCreate(null, 80, 24);
    assert.equal(again.name, "bash 1", name);
    mgr.rename(again.id, "outra");
  }
  mgr.rename(b.id, "bash 1");
  assert.equal(mgr.getOrCreate(null, 80, 24).name, "bash 2");
});

test("restoredTabName reconhece como automático todo nome que o servidor pode dar", () => {
  for (const shell of ["/bin/zsh", "/bin/bash", "/usr/bin/fish", "/bin/sh", "/bin/dash", "/bin/ksh", "/opt/outro"]) {
    assert.equal(restoredTabName(`${shellTabName(shell)} 3`), null, shell);
  }
  for (const own of ["bash", "bash 0", "bash 01", "bash 1 api", "Bash 1", "meu bash 1"]) assert.equal(restoredTabName(own), own);
});

test("GET /api/version: sistema no cabeçalho, corpo igual, e nada sem o token", async () => {
  for (const platform of ["darwin", "linux", undefined] as const) {
    const srv = createServer({ token: TOKEN, spawn: (c, r) => new FakePty(c, r), sessionTtlMs: 60_000, scrollbackChars: 1000, platform });
    try {
      await new Promise<void>((r) => srv.http.listen(0, "127.0.0.1", r));
      const url = `http://127.0.0.1:${(srv.http.address() as AddressInfo).port}/api/version`;
      const ok = await fetch(url, { headers: { Authorization: `Bearer ${TOKEN}` } });
      assert.equal(ok.headers.get("x-termpad-platform"), platform ?? process.platform);
      assert.equal(ok.headers.get("x-frame-options"), "DENY");
      assert.deepEqual(await ok.json(), { version: TERMPAD_VERSION });
      const denied = await fetch(url);
      assert.equal(denied.status, 401);
      assert.equal(denied.headers.get("x-termpad-platform"), null);
    } finally {
      await srv.close();
    }
  }
});
