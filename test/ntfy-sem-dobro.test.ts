/** Um aviso só no iPad que assina o ntfy: o servidor diz que vai mandar push e o app decide se repete na notificação local. */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";
import WebSocket from "ws";
import { createServer } from "../src/server.ts";
import { FakePty } from "./helpers.ts";
// @ts-ignore: módulo JS do navegador, testado direto no Node.
import { ntfyCoversNotice } from "../public/keys.js";

const on = { ntfy: { enabled: true, topic: "termpad-aaaa-bbbb-cccc-dddd" } };

test("só cala a notificação local quando o push sai e este iPad confirmou o canal ligado agora", () => {
  assert.equal(ntfyCoversNotice(true, on, on.ntfy.topic), true);
  assert.equal(ntfyCoversNotice(undefined, on, on.ntfy.topic), false, "servidor antigo ou aviso sem push");
  assert.equal(ntfyCoversNotice("true", on, on.ntfy.topic), false);
  assert.equal(ntfyCoversNotice(true, on, null), false, "este iPad não confirmou");
  assert.equal(ntfyCoversNotice(true, on, "termpad-outro"), false, "canal trocado");
  assert.equal(ntfyCoversNotice(true, { ntfy: { enabled: false, topic: on.ntfy.topic } }, on.ntfy.topic), false, "desligado");
  assert.equal(ntfyCoversNotice(true, { ntfy: { enabled: true, topic: null } }, null), false);
  assert.equal(ntfyCoversNotice(true, null, on.ntfy.topic), false, "configuração não lida");
});

const TOKEN = "token-de-teste-ntfy-dobro-1234567890";
const KEY = "chave-de-aviso-ntfy-dobro-abcdef";
type Msg = { t: string; [k: string]: unknown };

async function start(withPush: boolean) {
  const ptys: FakePty[] = [];
  const pushes: string[] = [];
  const srv = createServer({
    token: TOKEN,
    notifyKey: KEY,
    approvalWaitMs: 300,
    ...(withPush ? { push: async (kind: string, agent?: string) => (pushes.push(`${agent}|${kind}`), "sent" as const) } : {}),
    spawn: (c, r) => {
      const p = new FakePty(c, r);
      ptys.push(p);
      return p;
    },
    sessionTtlMs: 60_000,
    scrollbackChars: 1_000,
  });
  await new Promise<void>((r) => srv.http.listen(0, "127.0.0.1", r));
  after(() => srv.close());
  const base = `127.0.0.1:${(srv.http.address() as AddressInfo).port}`;
  const ws = new WebSocket(`ws://${base}/ws?token=${TOKEN}`);
  const msgs: Msg[] = [];
  ws.on("message", (d) => msgs.push(JSON.parse(d.toString())));
  const wait = async (pred: () => boolean) => {
    for (let i = 0; i < 300 && !pred(); i++) await sleep(10);
    assert.ok(pred(), JSON.stringify(msgs));
  };
  await wait(() => msgs.some((m) => m.t === "s"));
  const id = msgs.find((m) => m.t === "s")!.id as string;
  const post = (path: string, body: object) =>
    fetch(`http://${base}/api/${path}`, { method: "POST", headers: { Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" }, body: JSON.stringify({ session: id, ...body }) });
  const visible = async (v: boolean) => (ws.send(JSON.stringify({ t: "v", visible: v })), sleep(50));
  return { ws, msgs, pushes, wait, post, visible, pty: ptys[0]! };
}
const osc = (s: string) => `\x1b]7501;${s}:app=antigravity\x07`;

/** Avisos e cartões na ordem, cada um com "+push" se veio um `np` logo antes. */
function notices(msgs: Msg[]): string[] {
  return msgs.flatMap((m, i) => (m.t === "n" || m.t === "a" ? [`${m.t} ${m.agent ?? "claude"}${msgs[i - 1]?.t === "np" ? " +push" : ""}`] : []));
}

test("`np` acompanha o push de verdade: término só com o iPad bloqueado, aprovação sempre", async () => {
  const a = await start(true);
  await a.post("notify", { kind: "stop", agent: "claude" });
  await a.wait(() => notices(a.msgs).length === 1);
  await a.visible(false);
  await a.post("notify", { kind: "stop", agent: "codex" });
  for (const s of ["state=working", "state=done"]) a.pty.emit(osc(s));
  await a.wait(() => notices(a.msgs).length === 3);
  await a.post("approval", { agent: "claude", tool: "Bash", detail: "ls" });
  assert.deepEqual(notices(a.msgs), ["n claude", "n codex +push", "n agy +push", "a claude +push"]);
  assert.deepEqual(a.pushes, ["codex|stop", "agy|stop", "claude|permission"]);
  a.ws.close();
});

test("pedido cujo push foi segurado vai sem `np`: a notificação local continua valendo", async () => {
  const a = await start(true);
  await Promise.all([a.post("approval", { agent: "claude", tool: "Bash", detail: "um" }), a.post("approval", { agent: "claude", tool: "Bash", detail: "dois" })]);
  assert.deepEqual(notices(a.msgs), ["a claude +push", "a claude"]);
  assert.equal(a.pushes.length, 1);
  a.ws.close();
});

test("sem push configurado, não há `np`", async () => {
  const a = await start(false);
  await a.visible(false);
  await a.post("notify", { kind: "stop", agent: "claude" });
  await a.post("approval", { agent: "claude", tool: "Bash", detail: "ls" });
  assert.deepEqual(notices(a.msgs), ["n claude", "a claude"]);
  a.ws.close();
});

test("página: o canal só é confirmado no toque em 'Já assinei' e esquecido ao desligar", () => {
  const app = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
  assert.equal(app.split("store.set(STORE.ntfyHere").length, 2);
  assert.match(app.slice(app.indexOf("Já assinei: testar\",")), /^[^]{0,160}store\.set\(STORE\.ntfyHere, topic\)/);
  assert.match(app.slice(app.indexOf("async function turnOffNtfy")), /^[^]{0,200}store\.del\(STORE\.ntfyHere\)/);
});
