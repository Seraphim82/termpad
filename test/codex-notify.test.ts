/**
 * Avisos do Codex no iPad (antes só chegavam ao Mac): hook com `codex`, textos certos,
 * botões com as teclas do Codex, instalação em ~/.codex/hooks.json e remoção.
 */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createDecipheriv, createECDH, hkdfSync, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocket } from "ws";
import {
  buildNtfyPublish,
  createNotifyThrottle,
  NOTIFY_TEST_TEXT,
  NOTIFY_TEXT,
  type NotifyAgent,
  type NotifyKind,
  notifyText,
  parseNotifyRequest,
  PERMISSION_REPEAT_MS,
} from "../src/notify.ts";
import { buildHookRequest, classifyHookEvent, parseHookAgent } from "../src/claude-hook.ts";
import {
  addTermpadHooks,
  CODEX_HOOK_EVENTS,
  CODEX_TRUST_HINT,
  codexHome,
  codexHooksFile,
  HOOK_EVENTS,
  installTermpadHooks,
  removeTermpadHooks,
  termpadHooksInstalled,
} from "../src/notify-setup.ts";
import { buildPushRequest, loadOrCreateVapidKeys, WEBPUSH_TEST_TEXT } from "../src/webpush.ts";
import { createPushChannels } from "../src/push-channels.ts";
import { setupCodexNotify } from "../src/setup.ts";
import { STEP_TEXT } from "../src/uninstall.ts";
import { createServer } from "../src/server.ts";
import { FakePty, NO_REAL_TAILSCALE } from "./helpers.ts";
// @ts-ignore: módulo JS do navegador, testado direto no Node.
import { APPROVAL_KEYS, approvalButtons, claudeNotice, CODEX_APPROVAL_KEYS } from "../public/keys.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const UUID = "1b4e28ba-2fa1-4d3b-9c3a-0123456789ab";
const tmp = () => mkdtempSync(join(tmpdir(), "termpad-codex-"));
const cmd = (arg: string) => `/opt/homebrew/bin/node /x/termpad/src/claude-hook.ts ${arg}`;

// ---------------------------------------------------------------- protocolo e textos

test("parseNotifyRequest: agent codex aceito; desconhecido ou de outro tipo = 400", () => {
  assert.deepEqual(parseNotifyRequest({ kind: "permission", session: UUID, agent: "codex" }), {
    kind: "permission",
    session: UUID,
    agent: "codex",
  });
  assert.deepEqual(parseNotifyRequest({ kind: "stop", agent: "claude" }), { kind: "stop", session: null, agent: "claude" });
  for (const agent of ["gpt", "CODEX", "", null, 1, ["codex"], { a: 1 }]) {
    assert.equal(parseNotifyRequest({ kind: "stop", agent }), null, JSON.stringify(agent));
  }
});

test("textos fixos dizem o nome certo (Codex ou Claude) e nada além", () => {
  assert.equal(notifyText("permission", "codex").message, "Codex precisa da sua aprovação.");
  assert.equal(notifyText("stop", "codex").message, "Codex terminou uma tarefa.");
  assert.equal(notifyText("waiting", "codex").message, "Codex está esperando você.");
  for (const kind of ["stop", "permission", "waiting"] as NotifyKind[]) {
    assert.deepEqual(notifyText(kind), NOTIFY_TEXT[kind], "sem agent = Claude (como sempre foi)");
    assert.equal(notifyText(kind, "codex").priority, NOTIFY_TEXT[kind].priority, "mesma prioridade");
    assert.equal(notifyText(kind, "codex").title, "termpad");
  }
  assert.match(NOTIFY_TEST_TEXT.message, /Claude ou o Codex/);
});

test("ntfy do Codex leva o texto do Codex (sem nome de aba nem conteúdo)", () => {
  const { body } = buildNtfyPublish("https://ntfy.sh", "termpad-abcd-efgh-jkmn-pqrs", "permission", "codex");
  const j = JSON.parse(body);
  assert.equal(j.message, "Codex precisa da sua aprovação.");
  assert.deepEqual(Object.keys(j).sort(), ["message", "priority", "tags", "title", "topic"]);
});

/** Decifra como o iPad faria (RFC 8291), para ver o texto que chega de verdade. */
function decryptAsDevice(body: Buffer, ua: ReturnType<typeof createECDH>, auth: Buffer) {
  const salt = body.subarray(0, 16);
  const idlen = body[20]!;
  const asPublic = body.subarray(21, 21 + idlen);
  const data = body.subarray(21 + idlen);
  const shared = ua.computeSecret(asPublic);
  const info = Buffer.concat([Buffer.from("WebPush: info\0"), ua.getPublicKey(), asPublic]);
  const ikm = Buffer.from(hkdfSync("sha256", shared, auth, info, 32));
  const cek = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16));
  const nonce = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12));
  const d = createDecipheriv("aes-128-gcm", cek, nonce);
  d.setAuthTag(data.subarray(data.length - 16));
  const plain = Buffer.concat([d.update(data.subarray(0, data.length - 16)), d.final()]);
  return JSON.parse(plain.subarray(0, plain.lastIndexOf(0x02)).toString());
}

test("Web Push do Codex: texto do Codex e etiqueta própria (não substitui o aviso do Claude)", () => {
  const dir = tmp();
  try {
    const keys = loadOrCreateVapidKeys(join(dir, "vapid.json"));
    const ua = createECDH("prime256v1");
    ua.generateKeys();
    const auth = randomBytes(16);
    const sub = {
      endpoint: "https://web.push.apple.com/abc",
      keys: { p256dh: ua.getPublicKey().toString("base64url"), auth: auth.toString("base64url") },
    };
    const open = (agent?: NotifyAgent, kind: NotifyKind | "test" = "permission") =>
      decryptAsDevice(buildPushRequest(sub, kind, keys, agent).body, ua, auth);
    assert.deepEqual(open("codex"), { title: "termpad", body: "Codex precisa da sua aprovação.", tag: "termpad-codex-permission" });
    assert.deepEqual(open(), { title: "termpad", body: "Claude precisa da sua aprovação.", tag: "termpad-permission" }, "Claude igual ao de antes");
    assert.equal(open("codex", "stop").body, "Codex terminou uma tarefa.");
    assert.equal(open("codex", "test").tag, "termpad-test");
    assert.match(WEBPUSH_TEST_TEXT, /Claude ou o Codex/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------- anti-spam

test("aprovação: pedidos seguidos (após 1,5 s) chegam; duplicata imediata é barrada", () => {
  let t = 0;
  const th = createNotifyThrottle({ now: () => t });
  const key = `codex|permission|${UUID}`;
  assert.equal(th.allow(key, PERMISSION_REPEAT_MS), true);
  t += PERMISSION_REPEAT_MS - 1;
  assert.equal(th.allow(key, PERMISSION_REPEAT_MS), false, "o hook disparando 2x");
  t += 1;
  assert.equal(th.allow(key, PERMISSION_REPEAT_MS), true, "aprovou um comando, veio outro: chega");
  // "terminou" continua no intervalo de 10 s
  assert.equal(th.allow(`codex|stop|${UUID}`), true);
  t += 5_000;
  assert.equal(th.allow(`codex|stop|${UUID}`), false);
  t += 5_000;
  assert.equal(th.allow(`codex|stop|${UUID}`), true);
});

// ---------------------------------------------------------------- hook

test("hook: 2º argumento diz a IA; sem argumento ou estranho = Claude", () => {
  assert.equal(parseHookAgent("codex"), "codex");
  assert.equal(parseHookAgent("CODEX"), "codex");
  assert.equal(parseHookAgent(undefined), "claude");
  assert.equal(parseHookAgent(""), "claude");
  assert.equal(parseHookAgent("rm -rf"), "claude");
  assert.equal(classifyHookEvent("permission", {}), "permission");
  assert.equal(classifyHookEvent("permission", { tool_name: "Bash" }), "permission");
  assert.equal(classifyHookEvent("stop", {}), "stop");
});

test("hook: corpo leva agent só para o Codex (Claude igual ao de antes)", () => {
  const env = { TERMPAD_NOTIFY_URL: "http://127.0.0.1:7681/api/notify", TERMPAD_NOTIFY_KEY: "k", TERMPAD_SESSION: UUID };
  assert.deepEqual(JSON.parse(buildHookRequest(env, "permission", "codex")!.body), { kind: "permission", session: UUID, agent: "codex" });
  assert.deepEqual(JSON.parse(buildHookRequest(env, "stop")!.body), { kind: "stop", session: UUID });
  assert.deepEqual(JSON.parse(buildHookRequest(env, "stop", "claude")!.body), { kind: "stop", session: UUID });
});

test("hook do Codex de verdade: avisa o termpad, sai com 0 e NÃO escreve nada (não decide a aprovação)", async () => {
  const got: unknown[] = [];
  const { createServer: http } = await import("node:http");
  const s = http((req, res) => {
    let b = "";
    req.on("data", (c) => (b += c));
    req.on("end", () => {
      got.push({ auth: req.headers.authorization, body: JSON.parse(b) });
      res.writeHead(202).end("{}");
    });
  });
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  try {
    const port = (s.address() as AddressInfo).port;
    const child = spawn(process.execPath, [join(root, "src", "claude-hook.ts"), "permission", "codex"], {
      env: {
        PATH: process.env.PATH ?? "",
        TERMPAD_NOTIFY_URL: `http://127.0.0.1:${port}/api/notify`,
        TERMPAD_NOTIFY_KEY: "chave",
        TERMPAD_SESSION: UUID,
      },
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (c) => (stdout += c));
    child.stderr.on("data", (c) => (stderr += c));
    child.stdin.end(JSON.stringify({ hook_event_name: "PermissionRequest", tool_name: "Bash", tool_input: { command: "ls" } }));
    const status = await new Promise<number | null>((res) => child.on("close", res));
    const r = { status, stdout, stderr };
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, "", "saída vazia = o Codex mostra a pergunta normal");
    assert.deepEqual(got, [{ auth: "Bearer chave", body: { kind: "permission", session: UUID, agent: "codex" } }]);
  } finally {
    s.close();
  }
});

// ---------------------------------------------------------------- instalação no Codex

test("CODEX_HOME é respeitado; padrão ~/.codex/hooks.json", () => {
  assert.equal(codexHome({}, "/Users/a"), "/Users/a/.codex");
  assert.equal(codexHome({ CODEX_HOME: "  " }, "/Users/a"), "/Users/a/.codex");
  assert.equal(codexHome({ CODEX_HOME: "/x/cdx" }, "/Users/a"), "/x/cdx");
  assert.equal(codexHooksFile({}, "/Users/a"), "/Users/a/.codex/hooks.json");
});

test("hooks do Codex: PermissionRequest e Stop, preservando o resto; idempotente; remoção limpa", () => {
  const before = {
    description: "meus hooks",
    hooks: { Stop: [{ hooks: [{ type: "command", command: "say pronto" }] }], PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "x" }] }] },
  };
  const { settings, changed } = addTermpadHooks(structuredClone(before), cmd, CODEX_HOOK_EVENTS);
  assert.equal(changed, true);
  const h = settings.hooks as Record<string, any[]>;
  assert.deepEqual(Object.keys(settings).sort(), ["description", "hooks"], "Codex só aceita description e hooks");
  assert.equal(settings.description, "meus hooks");
  assert.equal(h.Stop.length, 2);
  assert.equal(h.Stop[0].hooks[0].command, "say pronto");
  assert.deepEqual(h.Stop[1], { hooks: [{ type: "command", command: cmd("stop codex"), timeout: 5 }] });
  assert.deepEqual(h.PermissionRequest, [{ hooks: [{ type: "command", command: cmd("approve codex"), timeout: 100 }] }]);
  assert.deepEqual(h.PreToolUse, before.hooks.PreToolUse);
  assert.equal(h.Notification, undefined, "evento do Claude não vai para o Codex");

  assert.equal(addTermpadHooks(structuredClone(settings), cmd, CODEX_HOOK_EVENTS).changed, false, "não duplica");
  const removed = removeTermpadHooks(settings);
  assert.equal(removed.changed, true);
  assert.deepEqual(removed.settings, before);
});

test("Claude e Codex não se confundem: arquivo do Claude não 'conta' como Codex ligado", () => {
  const dir = tmp();
  try {
    const f = join(dir, "hooks.json");
    installTermpadHooks(f, cmd, HOOK_EVENTS);
    assert.equal(termpadHooksInstalled(f, cmd, HOOK_EVENTS), true);
    assert.equal(termpadHooksInstalled(f, cmd, CODEX_HOOK_EVENTS), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("🔔 (installHooks): liga o Codex só se a pasta dele existir; config mostra o estado", () => {
  const dir = tmp();
  try {
    const stateDir = join(dir, "state");
    mkdirSync(stateDir);
    const codexDir = join(dir, ".codex");
    const ch = () =>
      createPushChannels({
        stateDir,
        projectDir: root,
        settingsFile: join(dir, ".claude", "settings.json"),
        codexHooksFile: join(codexDir, "hooks.json"),
        env: {},
      });
    assert.equal(ch().config().codexHooksInstalled, null, "sem Codex no Mac");
    assert.deepEqual(ch().installHooks(), { changed: true, codex: false });
    assert.equal(existsSync(codexDir), false, "não cria ~/.codex de quem não usa Codex");
    assert.equal(ch().config().hooksInstalled, true);

    mkdirSync(codexDir);
    assert.equal(ch().config().codexHooksInstalled, false);
    assert.equal(ch().config().hooksInstalled, false, "Codex presente sem avisos: o 🔔 oferece ligar");
    assert.deepEqual(ch().installHooks(), { changed: true, codex: true });
    const j = JSON.parse(readFileSync(join(codexDir, "hooks.json"), "utf8"));
    assert.match(j.hooks.PermissionRequest[0].hooks[0].command, /claude-hook\.ts approve codex$/);
    assert.match(j.hooks.Stop[0].hooks[0].command, /claude-hook\.ts stop codex$/);
    assert.equal(ch().config().codexHooksInstalled, true);
    assert.equal(ch().config().hooksInstalled, true);
    assert.deepEqual(ch().installHooks(), { changed: false, codex: false }, "não duplica");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("instalador: pergunta pelo Codex só se ele existir; recusar não mexe em nada; avisa do 'Trust'", async () => {
  const dir = tmp();
  try {
    const codexDir = join(dir, ".codex");
    const log: string[] = [];
    const base = { codexDir, projectDir: root, nodePath: "/opt/homebrew/bin/node", log: (l: string) => log.push(l) };
    let asked = 0;
    assert.equal(await setupCodexNotify({ ...base, confirm: async () => (asked++, true) }), "no_claude");
    assert.equal(asked, 0, "sem Codex: nem pergunta");

    mkdirSync(codexDir);
    assert.equal(await setupCodexNotify({ ...base, confirm: async () => false }), "declined");
    assert.equal(existsSync(join(codexDir, "hooks.json")), false);

    log.length = 0;
    assert.equal(await setupCodexNotify({ ...base, confirm: async () => true }), "installed");
    assert.ok(log.some((l) => l.includes(CODEX_TRUST_HINT)), "explica o passo de confiar nos hooks");
    // Item 2: o hook decide, mas só com o seu toque no iPad (antes: "nunca aprovam").
    assert.ok(log.some((l) => /Só aprovam ou negam se você tocar no iPad/.test(l)));
    assert.ok(log.some((l) => /a pergunta também fica no terminal; sem resposta em 90 s, nada é aprovado/.test(l)));
    assert.equal(await setupCodexNotify({ ...base, confirm: async () => true }), "already");

    writeFileSync(join(codexDir, "hooks.json"), '{"hooks": 5}');
    assert.equal(await setupCodexNotify({ ...base, confirm: async () => true }), "error");
    assert.equal(readFileSync(join(codexDir, "hooks.json"), "utf8"), '{"hooks": 5}', "arquivo estranho não é tocado");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("nunca grava confiança no lugar da pessoa (sem trusted_hash): ela aprova no Codex", () => {
  for (const f of ["src/notify-setup.ts", "src/setup.ts", "src/push-channels.ts"]) {
    assert.doesNotMatch(readFileSync(join(root, f), "utf8"), /trusted_hash|config\.toml/, f);
  }
});

test("desinstalar tira os avisos do Codex e deixa os outros hooks", () => {
  assert.match(STEP_TEXT.hooks, /Codex/);
  const home = tmp();
  try {
    const codexDir = join(home, ".codex");
    mkdirSync(codexDir);
    const f = join(codexDir, "hooks.json");
    const mine = { hooks: { Stop: [{ hooks: [{ type: "command", command: "say pronto" }] }] } };
    writeFileSync(f, JSON.stringify(addTermpadHooks(structuredClone(mine), cmd, CODEX_HOOK_EVENTS).settings));
    const r = spawnSync(process.execPath, [join(root, "src", "uninstall.ts"), "--yes"], {
      encoding: "utf8",
      env: { PATH: process.env.PATH ?? "", HOME: home, ...NO_REAL_TAILSCALE },
    });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /Avisos tirados do Codex/);
    assert.deepEqual(JSON.parse(readFileSync(f, "utf8")), mine);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------- iPad (botões e texto)

test("botões de aprovação: Codex usa y/Esc; Claude 1/Esc; nenhum 'Sempre' (item 2)", () => {
  assert.deepEqual({ ...CODEX_APPROVAL_KEYS }, { yes: "y", esc: "\x1b" });
  assert.deepEqual({ ...APPROVAL_KEYS }, { yes: "1", esc: "\x1b" });
  assert.equal(approvalButtons("codex").keys, CODEX_APPROVAL_KEYS);
  assert.deepEqual(approvalButtons("codex").labels, { yes: "y · Sim", esc: "Esc" });
  assert.deepEqual(approvalButtons("claude").labels, { yes: "1 · Sim", esc: "Esc" });
  for (const a of ["claude", undefined, null, "outro", 1]) {
    assert.equal(approvalButtons(a).keys, APPROVAL_KEYS, String(a));
  }
  assert.ok(Object.isFrozen(CODEX_APPROVAL_KEYS));
});

test("aviso dentro do app diz quem pediu", () => {
  assert.deepEqual(claudeNotice("permission", "2", "codex"), { text: "Codex precisa da sua aprovação · 2", approval: true, autoHideMs: 0 });
  assert.deepEqual(claudeNotice("stop", "1", "codex"), { text: "Codex terminou · 1", approval: false, autoHideMs: 8000 });
  assert.equal(claudeNotice("waiting", "1", "codex")!.text, "Codex está esperando você · 1");
  assert.equal(claudeNotice("permission", "1")!.text, "Claude precisa da sua aprovação · 1");
});

test("app.js responde com as teclas da IA do aviso (nunca 1/2 fixos para o Codex)", () => {
  const app = readFileSync(join(root, "public", "app.js"), "utf8");
  assert.match(app, /const \{ keys \} = approvalButtons\(noticeAgent\)/);
  assert.match(app, /showClaudeNotice\([^)]*msg\.agent\)/);
  assert.doesNotMatch(app, /APPROVAL_KEYS\.(yes|always)/, "teclas fixas do Claude não podem ir para o Codex");
  assert.doesNotMatch(app, /innerHTML/);
});

// ---------------------------------------------------------------- servidor ponta a ponta

const TOKEN = "token-de-teste-1234567890";
const NOTIFY_KEY = "chave-de-aviso-abcdefghijkl";
const pushes: [NotifyKind, NotifyAgent][] = [];
const srv = createServer({
  token: TOKEN,
  notifyKey: NOTIFY_KEY,
  push: async (kind, agent) => {
    pushes.push([kind, agent]);
    return "sent";
  },
  spawn: (c, r) => new FakePty(c, r),
  sessionTtlMs: 60_000,
  scrollbackChars: 1_000,
});
await new Promise<void>((r) => srv.http.listen(0, "127.0.0.1", r));
const base = `127.0.0.1:${(srv.http.address() as AddressInfo).port}`;
after(() => srv.close());

const postNotify = (body: unknown) =>
  fetch(`http://${base}/api/notify`, {
    method: "POST",
    headers: { Authorization: `Bearer ${NOTIFY_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
const until = async (pred: () => boolean) => {
  for (let i = 0; i < 200 && !pred(); i++) await new Promise((r) => setTimeout(r, 10));
};

test("servidor: aviso do Codex chega ao iPad com agent e vira push do Codex", async () => {
  const ws = new WebSocket(`ws://${base}/ws?token=${TOKEN}`);
  const msgs: { t: string; [k: string]: unknown }[] = [];
  ws.on("message", (d) => msgs.push(JSON.parse(d.toString())));
  await new Promise((res, rej) => (ws.on("open", res), ws.on("error", rej)));
  await until(() => msgs.some((m) => m.t === "s"));
  const id = msgs.find((m) => m.t === "s")!.id as string;
  try {
    const r = await postNotify({ kind: "permission", session: id, agent: "codex" });
    assert.deepEqual(await r.json(), { delivered: 1, push: true });
    await until(() => msgs.some((m) => m.t === "n") && pushes.length === 1);
    assert.deepEqual(msgs.filter((m) => m.t === "n"), [{ t: "n", kind: "permission", agent: "codex" }]);
    assert.deepEqual(pushes, [["permission", "codex"]]);

    // Claude e Codex na mesma aba não se barram (chaves diferentes no anti-spam).
    const c = await postNotify({ kind: "permission", session: id });
    assert.equal(c.status, 202);
    await until(() => msgs.filter((m) => m.t === "n").length === 2);
    assert.deepEqual(msgs.filter((m) => m.t === "n")[1], { t: "n", kind: "permission" }, "Claude sem agent (como antes)");

    assert.equal((await postNotify({ kind: "permission", session: id, agent: "codex" })).status, 429, "duplicata imediata");
    await new Promise((r) => setTimeout(r, PERMISSION_REPEAT_MS + 50));
    assert.equal((await postNotify({ kind: "permission", session: id, agent: "codex" })).status, 202, "próximo pedido chega");
    assert.equal((await postNotify({ kind: "stop", session: id, agent: "gpt" })).status, 400);
  } finally {
    ws.close();
  }
});
