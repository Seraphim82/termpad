/** Aviso "Há uma versão nova": o servidor diz a versão ao conectar e a página decide se oferece recarregar. */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { WebSocket } from "ws";
// @ts-ignore: módulos JS do navegador.
import { newPageVersion } from "../public/connection.js";
import { createServer } from "../src/server.ts";
import { FakePty } from "./helpers.ts";

const TOKEN = "token-de-teste-versao-1234567890";
let version = () => "abc1";
const srv = createServer({ token: TOKEN, sessionTtlMs: 60_000, scrollbackChars: 50, spawn: (c, r) => new FakePty(c, r), pageVersion: () => version() });
await new Promise<void>((r) => srv.http.listen(0, "127.0.0.1", r));
const base = `127.0.0.1:${(srv.http.address() as AddressInfo).port}`;
after(() => srv.close());

/** Conecta e devolve as mensagens que chegaram até a primeira saída do shell responder. */
async function greet() {
  const ws = new WebSocket(`ws://${base}/ws?token=${TOKEN}&cols=80&rows=24`, { origin: `http://${base}` });
  const msgs: { t: string; v?: string }[] = [];
  ws.on("message", (m) => msgs.push(JSON.parse(String(m))));
  await new Promise((ok, no) => { ws.once("open", ok); ws.once("error", no); });
  await new Promise((r) => setTimeout(r, 150));
  const open = ws.readyState === WebSocket.OPEN;
  ws.close();
  return { msgs, open };
}

test("a mesma versão vai na página e na conexão", async () => {
  const app = await (await fetch(`http://${base}/app.js`)).text();
  assert.match(app, /const PAGE_VERSION = "abc1";/);
  const { msgs } = await greet();
  assert.deepEqual(msgs.filter((m) => m.t === "pv"), [{ t: "pv", v: "abc1" }]);
  assert.equal(msgs[0]!.t, "s");
});

test("arquivo sendo trocado na hora: a aba conecta do mesmo jeito, sem a versão", async () => {
  version = () => { throw new Error("ENOENT"); };
  const { msgs, open } = await greet();
  assert.equal(open, true);
  assert.ok(msgs.some((m) => m.t === "s") && !msgs.some((m) => m.t === "pv"));
});

test("só oferece quando a versão é outra, válida e não dispensada", () => {
  assert.equal(newPageVersion({ t: "pv", v: "b2" }, "a1", null), "b2");
  assert.equal(newPageVersion({ t: "pv", v: "a1" }, "a1", null), null);
  assert.equal(newPageVersion({ t: "pv", v: "b2" }, "a1", "b2"), null);
  assert.equal(newPageVersion({ t: "pv", v: "c3" }, "a1", "b2"), "c3");
  for (const v of [undefined, null, 7, "", "A B", "<b>", "x".repeat(17)]) assert.equal(newPageVersion({ t: "pv", v }, "a1", null), null);
  assert.equal(newPageVersion(null, "a1", null), null);
});
