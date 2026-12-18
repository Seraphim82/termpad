/**
 * Item 9: hook "start" (UserPromptSubmit do Claude Code e do Codex) para o painel dos agentes.
 * Só diz "rodando": nunca lê nem envia o texto do pedido, nunca imprime nada (no Claude, a saída
 * do UserPromptSubmit iria para a conversa) e nunca vira push.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer as createHttpServer } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildHookRequest, classifyHookEvent } from "../src/claude-hook.ts";
import {
  addTermpadHooks,
  CODEX_HOOK_EVENTS,
  HOOK_EVENTS,
  removeTermpadHooks,
  termpadHooksInstalled,
} from "../src/notify-setup.ts";

const HOOK = fileURLToPath(new URL("../src/claude-hook.ts", import.meta.url));
const SESSION = "11111111-2222-4333-8444-555555555555";
const cmd = (arg: string) => `/opt/homebrew/bin/node "/x/termpad/src/claude-hook.ts" ${arg}`;

async function runHook(args: string[], stdin: string) {
  const received: { auth?: string; body: string }[] = [];
  const srv = createHttpServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      received.push({ auth: req.headers.authorization, body });
      res.writeHead(202).end();
    });
  });
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
  const port = (srv.address() as AddressInfo).port;
  const child = spawn(process.execPath, [HOOK, ...args], {
    env: {
      PATH: process.env.PATH ?? "",
      TERMPAD_NOTIFY_URL: `http://127.0.0.1:${port}/api/notify`,
      TERMPAD_NOTIFY_KEY: "chave",
      TERMPAD_SESSION: SESSION,
    },
    stdio: ["pipe", "pipe", "pipe"],
  });
  let out = "";
  child.stdout.on("data", (d) => (out += d));
  child.stderr.on("data", (d) => (out += d));
  child.stdin.end(stdin);
  const code = await new Promise<number | null>((r) => child.on("exit", r));
  srv.close();
  return { code, out, received };
}

test("classifyHookEvent('start') = 'start', qualquer que seja o JSON", () => {
  assert.equal(classifyHookEvent("start", {}), "start");
  assert.equal(classifyHookEvent("start", { prompt: "permission needed" }), "start", "o texto do pedido não muda nada");
  assert.equal(classifyHookEvent("comecou", {}), null);
});

test("buildHookRequest('start'): só tipo, aba e IA", () => {
  const env = { TERMPAD_NOTIFY_URL: "http://127.0.0.1:7681/api/notify", TERMPAD_NOTIFY_KEY: "k", TERMPAD_SESSION: SESSION };
  assert.deepEqual(JSON.parse(buildHookRequest(env, "start")!.body), { kind: "start", session: SESSION });
  assert.deepEqual(JSON.parse(buildHookRequest(env, "start", "codex")!.body), { kind: "start", session: SESSION, agent: "codex" });
  assert.equal(buildHookRequest({}, "start"), null, "fora do termpad não faz nada");
});

test("hook real (Claude): manda só 'start', não imprime nada e nunca repassa o texto do pedido", async () => {
  const secret = "SEGREDO-DO-PEDIDO apague o banco";
  const r = await runHook(["start"], JSON.stringify({ hook_event_name: "UserPromptSubmit", prompt: secret, transcript_path: "/t.jsonl" }));
  assert.equal(r.code, 0);
  assert.equal(r.out, "", "saída vazia: nada vai para a conversa do Claude");
  assert.equal(r.received.length, 1);
  assert.equal(r.received[0]!.auth, "Bearer chave");
  assert.deepEqual(JSON.parse(r.received[0]!.body), { kind: "start", session: SESSION });
  assert.ok(!r.received[0]!.body.includes("SEGREDO") && !r.received[0]!.body.includes("transcript"));
});

test("hook real (Codex): 'start codex' leva agent codex", async () => {
  const r = await runHook(["start", "codex"], JSON.stringify({ prompt: "x" }));
  assert.equal(r.code, 0);
  assert.equal(r.out, "");
  assert.deepEqual(JSON.parse(r.received[0]!.body), { kind: "start", session: SESSION, agent: "codex" });
});

test("UserPromptSubmit nos dois agentes, com o argumento certo", () => {
  assert.equal(HOOK_EVENTS.UserPromptSubmit, "start");
  assert.equal(CODEX_HOOK_EVENTS.UserPromptSubmit, "start codex");
  // Os de antes continuam iguais.
  assert.equal(HOOK_EVENTS.Stop, "stop");
  assert.equal(HOOK_EVENTS.Notification, "waiting");
  assert.equal(HOOK_EVENTS.PermissionRequest, "approve");
  assert.equal(CODEX_HOOK_EVENTS.Stop, "stop codex");
  assert.equal(CODEX_HOOK_EVENTS.PermissionRequest, "approve codex");
});

test("instalar acrescenta o UserPromptSubmit sem mexer no UserPromptSubmit que já era seu; remover tira só o nosso", () => {
  const mine = { type: "command", command: "/usr/local/bin/meu-hook-de-prompt", timeout: 3 };
  const before = { model: "opus", hooks: { UserPromptSubmit: [{ hooks: [mine] }] } };
  for (const events of [HOOK_EVENTS, CODEX_HOOK_EVENTS]) {
    const { settings, changed } = addTermpadHooks(structuredClone(before), cmd, events);
    assert.equal(changed, true);
    const groups = (settings.hooks as Record<string, { hooks: { command: string; timeout?: number }[] }[]>).UserPromptSubmit!;
    assert.deepEqual(groups[0]!.hooks[0], mine, "o seu fica igual e em primeiro");
    const ours = groups.flatMap((g) => g.hooks).filter((h) => h.command === cmd(events.UserPromptSubmit));
    assert.equal(ours.length, 1);
    assert.equal(ours[0]!.timeout, 5, "timeout curto: o pedido espera o hook sair");
    assert.equal(addTermpadHooks(structuredClone(settings), cmd, events).changed, false, "não duplica");

    const removed = removeTermpadHooks(settings);
    assert.deepEqual(removed.settings, before);
  }
});

test("instalação antiga (sem UserPromptSubmit) conta como desatualizada: o 🔔 oferece ligar de novo", () => {
  const dir = mkdtempSync(join(tmpdir(), "termpad-agents-hook-"));
  try {
    const f = join(dir, "settings.json");
    const old = { Stop: "stop", Notification: "waiting", PermissionRequest: "approve" };
    writeFileSync(f, JSON.stringify(addTermpadHooks({}, cmd, old).settings));
    assert.equal(termpadHooksInstalled(f, cmd, HOOK_EVENTS), false);
    const updated = addTermpadHooks(JSON.parse(readFileSync(f, "utf8")), cmd, HOOK_EVENTS).settings;
    writeFileSync(f, JSON.stringify(updated));
    assert.equal(termpadHooksInstalled(f, cmd, HOOK_EVENTS), true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
