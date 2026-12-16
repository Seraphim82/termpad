/** Hook do Claude Code (src/claude-hook.ts) e instalação em ~/.claude/settings.json (src/notify-setup.ts). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer as createHttpServer } from "node:http";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { buildHookRequest, classifyHookEvent } from "../src/claude-hook.ts";
import {
  addTermpadHooks,
  backupPath,
  HOOK_MARKER,
  hookCommand,
  removeTermpadHooks,
  SettingsFormatError,
} from "../src/notify-setup.ts";
import { notifyUrlFor, shellEnv } from "../src/pty.ts";
// @ts-ignore: módulo JS do navegador, testado direto no Node.
import { APPROVAL_KEYS, claudeNotice } from "../public/keys.js";

const SESSION = "1b4e28ba-2fa1-4d3b-9c3a-0123456789ab";
const HOOK = fileURLToPath(new URL("../src/claude-hook.ts", import.meta.url));

test("classifyHookEvent: terminou, aprovação e espera; ignora o resto", () => {
  assert.equal(classifyHookEvent("stop", {}), "stop");
  assert.equal(classifyHookEvent("notification", { notification_type: "permission_prompt" }), "permission");
  assert.equal(classifyHookEvent("notification", { notification_type: "idle_prompt" }), "waiting");
  assert.equal(classifyHookEvent("notification", { notification_type: "elicitation_dialog" }), "waiting");
  assert.equal(classifyHookEvent("notification", { notification_type: "auth_success" }), null);
  // Versões sem notification_type: decide pelo texto.
  assert.equal(classifyHookEvent("notification", { message: "Claude needs your permission to use Bash" }), "permission");
  assert.equal(classifyHookEvent("notification", { message: "Claude is waiting for your input" }), "waiting");
  assert.equal(classifyHookEvent("notification", null), "waiting");
  assert.equal(classifyHookEvent("pretooluse", {}), null);
});

test("buildHookRequest: só dentro de um shell do termpad e só para a rota de avisos", () => {
  const env = { TERMPAD_NOTIFY_URL: "http://127.0.0.1:7681/api/notify", TERMPAD_NOTIFY_KEY: "k", TERMPAD_SESSION: SESSION };
  const req = buildHookRequest(env, "permission");
  assert.ok(req);
  assert.equal(req.url, "http://127.0.0.1:7681/api/notify");
  assert.equal(req.headers.Authorization, "Bearer k");
  assert.deepEqual(JSON.parse(req.body), { kind: "permission", session: SESSION });

  assert.equal(buildHookRequest({}, "stop"), null, "fora do termpad (Terminal do Mac) não faz nada");
  assert.equal(buildHookRequest({ TERMPAD_NOTIFY_URL: env.TERMPAD_NOTIFY_URL }, "stop"), null);
  assert.equal(buildHookRequest({ ...env, TERMPAD_NOTIFY_URL: "http://evil.example/coleta" }, "stop"), null);
  assert.equal(buildHookRequest({ ...env, TERMPAD_NOTIFY_URL: "file:///api/notify" }, "stop"), null);
  assert.deepEqual(JSON.parse(buildHookRequest({ ...env, TERMPAD_SESSION: "../x" }, "stop")!.body), { kind: "stop" });
});

/** Roda o hook de verdade (como o Claude Code faz) e devolve o que chegou ao "termpad". */
async function runHook(event: string, stdin: string, env: Record<string, string>) {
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
  const child = spawn(process.execPath, [HOOK, event], {
    env: { PATH: process.env.PATH ?? "", ...env, TERMPAD_NOTIFY_URL: env.TERMPAD_NOTIFY_URL?.replace("PORT", String(port)) ?? "" },
    stdio: ["pipe", "pipe", "pipe"],
  });
  let out = "";
  child.stdout.on("data", (d) => (out += d));
  child.stderr.on("data", (d) => (out += d));
  child.stdin.end(stdin);
  const started = Date.now();
  const code = await new Promise<number | null>((r) => child.on("exit", r));
  srv.close();
  return { code, out, received, ms: Date.now() - started };
}

test("hook real: avisa o termpad com o tipo e a aba, sem repassar nada do que o Claude escreveu", async () => {
  const secret = "SEGREDO: rm -rf ~/projeto-cliente && cat ~/.ssh/id_rsa";
  const r = await runHook(
    "notification",
    JSON.stringify({ hook_event_name: "Notification", message: `Claude needs your permission ${secret}`, transcript_path: "/Users/x/t.jsonl" }),
    { TERMPAD_NOTIFY_URL: "http://127.0.0.1:PORT/api/notify", TERMPAD_NOTIFY_KEY: "chave", TERMPAD_SESSION: SESSION },
  );
  assert.equal(r.code, 0);
  assert.equal(r.out, "", "o hook não escreve nada na tela do Claude");
  assert.equal(r.received.length, 1);
  assert.equal(r.received[0]!.auth, "Bearer chave");
  assert.deepEqual(JSON.parse(r.received[0]!.body), { kind: "permission", session: SESSION });
  assert.ok(!r.received[0]!.body.includes("SEGREDO") && !r.received[0]!.body.includes("transcript"));
});

test("hook real: fora do termpad ou com o termpad fora do ar, sai rápido e sem erro", async () => {
  const outside = await runHook("stop", "{}", {});
  assert.equal(outside.code, 0);
  assert.equal(outside.received.length, 0);

  const down = spawn(process.execPath, [HOOK, "stop"], {
    env: { PATH: process.env.PATH ?? "", TERMPAD_NOTIFY_URL: "http://127.0.0.1:1/api/notify", TERMPAD_NOTIFY_KEY: "k" },
    stdio: ["pipe", "ignore", "ignore"],
  });
  down.stdin.end("{}");
  const started = Date.now();
  const code = await new Promise<number | null>((r) => down.on("exit", r));
  assert.equal(code, 0, "nunca quebra o Claude");
  assert.ok(Date.now() - started < 5_000, "nunca trava o Claude");
});

test("shellEnv: cada shell recebe sua sessão e a chave de avisos; nunca herda as de outro termpad", () => {
  const env = shellEnv(
    { PATH: "/bin", TERMPAD_SESSION: "velha", TERMPAD_NOTIFY_URL: "http://velho", TERMPAD_NOTIFY_KEY: "velha", TERMPAD_TOKEN: "x" },
    { sessionId: SESSION, notify: { url: "http://127.0.0.1:7681/api/notify", key: "nova" } },
  );
  assert.equal(env.TERMPAD_SESSION, SESSION);
  assert.equal(env.TERMPAD_NOTIFY_URL, "http://127.0.0.1:7681/api/notify");
  assert.equal(env.TERMPAD_NOTIFY_KEY, "nova");
  assert.equal(env.TERMPAD_TOKEN, undefined, "o token principal continua fora do shell");

  const bare = shellEnv({ TERMPAD_SESSION: "velha", TERMPAD_NOTIFY_KEY: "velha" });
  assert.equal(bare.TERMPAD_SESSION, undefined);
  assert.equal(bare.TERMPAD_NOTIFY_KEY, undefined);
});

test("notifyUrlFor usa loopback quando o servidor escuta em tudo", () => {
  assert.equal(notifyUrlFor("0.0.0.0", 7681), "http://127.0.0.1:7681/api/notify");
  assert.equal(notifyUrlFor("::", 7681), "http://127.0.0.1:7681/api/notify");
  assert.equal(notifyUrlFor("127.0.0.1", 9000), "http://127.0.0.1:9000/api/notify");
  assert.equal(notifyUrlFor("100.70.1.2", 7681), "http://100.70.1.2:7681/api/notify");
  assert.equal(notifyUrlFor("::1", 7681), "http://[::1]:7681/api/notify");
});

const cmd = (arg: string) => hookCommand("/opt/homebrew/opt/node/bin/node", `/Users/dev/termpad/src/${HOOK_MARKER}`, arg);

test("addTermpadHooks: acrescenta Stop, Notification e PermissionRequest preservando tudo o que já existe", () => {
  const original = {
    model: "opus",
    permissions: { allow: ["Bash(git status)"] },
    hooks: {
      Stop: [{ hooks: [{ type: "command", command: "say pronto" }] }],
      PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "./audit.sh" }] }],
    },
  };
  const { settings, changed } = addTermpadHooks(original, cmd);
  assert.equal(changed, true);
  assert.equal(settings.model, "opus");
  assert.deepEqual(settings.permissions, original.permissions);
  const hooks = settings.hooks as Record<string, { hooks: { command: string }[] }[]>;
  assert.deepEqual(hooks.PreToolUse, original.hooks.PreToolUse);
  assert.equal(hooks.Stop!.length, 2, "o hook seu continua lá");
  assert.equal(hooks.Stop![0]!.hooks[0]!.command, "say pronto");
  assert.equal(hooks.Stop![1]!.hooks[0]!.command, cmd("stop"));
  assert.equal(hooks.Notification![0]!.hooks[0]!.command, cmd("waiting"));
  assert.equal(hooks.PermissionRequest!.length, 1);
  assert.equal(hooks.PermissionRequest![0]!.hooks[0]!.command, cmd("approve"), "aprovação pelo iPad (item 2)");
  assert.equal((hooks.PermissionRequest![0]!.hooks[0] as { timeout?: number }).timeout, 100, "dura a espera de 90 s do iPad");
  assert.equal((hooks.Stop![1]!.hooks[0] as { timeout?: number }).timeout, 5, "os outros continuam curtos");
  assert.equal(original.hooks.Stop.length, 1, "não altera o objeto original");

  const again = addTermpadHooks(settings, cmd);
  assert.equal(again.changed, false, "rodar de novo não duplica");
  assert.deepEqual(again.settings, settings);

  const moved = addTermpadHooks(settings, (a) => cmd(a).replace("/Users/dev/termpad", "/Users/dev/novo/termpad"));
  assert.equal(moved.changed, true, "projeto mudou de pasta: atualiza o caminho");
  assert.equal((moved.settings.hooks as typeof hooks).Stop!.length, 2);
});

test("addTermpadHooks: settings vazio funciona; formato estranho não é tocado", () => {
  assert.equal(addTermpadHooks(undefined, cmd).changed, true);
  assert.equal(addTermpadHooks({}, cmd).changed, true);
  assert.throws(() => addTermpadHooks([], cmd), SettingsFormatError);
  assert.throws(() => addTermpadHooks({ hooks: "x" }, cmd), SettingsFormatError);
  assert.throws(() => addTermpadHooks({ hooks: { Stop: {} } }, cmd), SettingsFormatError);
});

test("removeTermpadHooks tira só os do termpad e limpa o que ficar vazio", () => {
  const mine = { hooks: [{ type: "command", command: "say pronto" }] };
  const { settings: installed } = addTermpadHooks({ model: "opus", hooks: { Stop: [mine] } }, cmd);
  const { settings, changed } = removeTermpadHooks(installed);
  assert.equal(changed, true);
  assert.deepEqual(settings, { model: "opus", hooks: { Stop: [mine] } });

  const onlyOurs = removeTermpadHooks(addTermpadHooks({}, cmd).settings);
  assert.deepEqual(onlyOurs.settings, {}, "sem nenhum hook sobrando, a chave hooks some");
  assert.equal(removeTermpadHooks({ model: "x" }).changed, false);
});

test("hookCommand protege caminhos com espaço e aspas; backupPath fica ao lado do original", () => {
  assert.equal(hookCommand("/opt/homebrew/opt/node/bin/node", "/a/src/claude-hook.ts", "stop"), "/opt/homebrew/opt/node/bin/node /a/src/claude-hook.ts stop");
  assert.equal(hookCommand("/n", "/Meus Projetos/it's/claude-hook.ts", "stop"), `/n '/Meus Projetos/it'\\''s/claude-hook.ts' stop`);
  assert.equal(
    backupPath("/h/.claude/settings.json", new Date(2026, 11, 2, 17, 45, 1)),
    "/h/.claude/settings.json.termpad-backup-20261202-174501",
  );
});

test("aviso no iPad: textos e teclas de aprovação do Claude Code", () => {
  // Sem "2 · Sempre" (item 2: nenhum botão de "permitir tudo").
  assert.deepEqual(APPROVAL_KEYS, { yes: "1", esc: "\x1b" });
  const perm = claudeNotice("permission", "zsh 2");
  assert.equal(perm.approval, true);
  assert.equal(perm.autoHideMs, 0, "pedido de aprovação não some sozinho");
  assert.match(perm.text, /zsh 2/);
  assert.equal(claudeNotice("stop", "api").approval, false);
  assert.ok(claudeNotice("stop", "api").autoHideMs > 0);
  assert.equal(claudeNotice("waiting", "x").approval, false);
  assert.equal(claudeNotice("outro", "x"), null);
  assert.equal(claudeNotice("stop", "x".repeat(200)).text.length < 80, true, "nome de aba gigante não estoura o aviso");
});

// ---------- PermissionRequest do Claude (aviso na hora, junto com NotchNook e afins) ----------

test("classifyHookEvent: PermissionRequest do Claude ('permission') é aprovação, qualquer que seja o JSON", () => {
  assert.equal(classifyHookEvent("permission", { tool_name: "Bash", tool_input: { command: "rm -rf x" } }), "permission");
  assert.equal(classifyHookEvent("permission", null), "permission");
});

test("classifyHookEvent: 'waiting' (Notification com PermissionRequest instalado) não repete a aprovação", () => {
  assert.equal(classifyHookEvent("waiting", { notification_type: "permission_prompt" }), null);
  assert.equal(classifyHookEvent("waiting", { message: "Claude needs your permission to use Bash" }), null);
  assert.equal(classifyHookEvent("waiting", { notification_type: "idle_prompt" }), "waiting");
  assert.equal(classifyHookEvent("waiting", { notification_type: "elicitation_dialog" }), "waiting");
  assert.equal(classifyHookEvent("waiting", { notification_type: "auth_success" }), null);
  assert.equal(classifyHookEvent("waiting", { message: "Claude is waiting for your input" }), "waiting");
  assert.equal(classifyHookEvent("waiting", null), "waiting");
});

test("hooks antigos ('notification') continuam avisando a aprovação até o setup ser refeito", () => {
  assert.equal(classifyHookEvent("notification", { notification_type: "permission_prompt" }), "permission");
});

test("addTermpadHooks: atualiza instalação antiga (Stop + Notification) sem duplicar e mantendo o NotchNook", () => {
  const notch = "'/Users/dev/Library/Application Support/NotchNook/bin/agent-hook' claude";
  const old = {
    hooks: {
      Stop: [{ hooks: [{ type: "command", command: cmd("stop"), timeout: 5 }] }],
      Notification: [{ hooks: [{ type: "command", command: cmd("notification"), timeout: 5 }] }],
      PermissionRequest: [{ matcher: "*", hooks: [{ type: "command", command: notch }] }],
    },
  };
  const { settings, changed } = addTermpadHooks(old, cmd);
  assert.equal(changed, true);
  const hooks = settings.hooks as Record<string, { matcher?: string; hooks: { command: string }[] }[]>;
  assert.equal(hooks.Stop!.length, 1, "Stop não duplica");
  assert.equal(hooks.Notification!.length, 1, "Notification não duplica");
  assert.equal(hooks.Notification![0]!.hooks[0]!.command, cmd("waiting"), "Notification antigo vira 'waiting'");
  assert.equal(hooks.PermissionRequest!.length, 2, "o do NotchNook fica, o do termpad entra ao lado");
  assert.deepEqual(hooks.PermissionRequest![0], old.hooks.PermissionRequest[0]);
  assert.equal(hooks.PermissionRequest![1]!.hooks[0]!.command, cmd("approve"));
  assert.equal(addTermpadHooks(settings, cmd).changed, false, "rodar de novo não muda nada");

  const removed = removeTermpadHooks(settings);
  const left = removed.settings.hooks as Record<string, { hooks: { command: string }[] }[]>;
  assert.deepEqual(Object.keys(left), ["PermissionRequest"], "remover tira só os do termpad");
  assert.equal(left.PermissionRequest![0]!.hooks[0]!.command, notch);
});

test("hook real: PermissionRequest do Claude avisa na hora e NUNCA decide (saída vazia + exit 0)", async () => {
  const secret = "SEGREDO: git push --force origin main";
  const r = await runHook(
    "permission",
    JSON.stringify({ hook_event_name: "PermissionRequest", tool_name: "Bash", tool_input: { command: secret } }),
    { TERMPAD_NOTIFY_URL: "http://127.0.0.1:PORT/api/notify", TERMPAD_NOTIFY_KEY: "chave", TERMPAD_SESSION: SESSION },
  );
  assert.equal(r.code, 0);
  // Qualquer coisa na saída poderia ser lida pelo Claude como "allow"/"deny": tem de ser vazia.
  assert.equal(r.out, "", "sem decisão: a pergunta normal (e o NotchNook) continuam valendo");
  assert.equal(r.received.length, 1);
  assert.deepEqual(JSON.parse(r.received[0]!.body), { kind: "permission", session: SESSION });
  assert.ok(!r.received[0]!.body.includes("SEGREDO"));
});

test("hook real: Notification 'waiting' com pedido de permissão não manda aviso repetido", async () => {
  const r = await runHook(
    "waiting",
    JSON.stringify({ hook_event_name: "Notification", notification_type: "permission_prompt", message: "Claude needs your permission" }),
    { TERMPAD_NOTIFY_URL: "http://127.0.0.1:PORT/api/notify", TERMPAD_NOTIFY_KEY: "chave", TERMPAD_SESSION: SESSION },
  );
  assert.equal(r.code, 0);
  assert.equal(r.out, "");
  assert.equal(r.received.length, 0);
});
