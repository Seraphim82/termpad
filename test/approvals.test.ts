/**
 * Item 2 do roteiro: aprovar ou negar pelo iPad (src/approvals.ts, rota POST /api/approval,
 * mensagens { t: "a" | "ad" | "d" } e hook `approve`).
 */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer as createHttpServer } from "node:http";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { WebSocket } from "ws";
import {
  APPROVAL_HOOK_TIMEOUT_S,
  APPROVAL_WAIT_MS,
  approvalLogLine,
  ApprovalStore,
  describeToolInput,
  isUserKeystroke,
  MAX_APPROVAL_DETAIL,
  parseApprovalRequest,
  sanitizeApprovalText,
  sanitizeToolName,
  type ApprovalOutcome,
} from "../src/approvals.ts";
import { approvalHookOutput, buildApprovalRequest, classifyHookEvent } from "../src/claude-hook.ts";
import { addTermpadHooks, CODEX_HOOK_EVENTS, HOOK_EVENTS, HOOK_TIMEOUTS } from "../src/notify-setup.ts";
import { parseClientMessage } from "../src/protocol.ts";
import { createServer } from "../src/server.ts";
import { AUTOMATIC, FakePty, KEYS } from "./helpers.ts";

const SESSION = "1b4e28ba-2fa1-4d3b-9c3a-0123456789ab";
const OTHER = "2c5f39cb-3ab2-4e4c-8d4b-123456789abc";
const HOOK = fileURLToPath(new URL("../src/claude-hook.ts", import.meta.url));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------- texto mostrado no iPad

test("sanitizeApprovalText: controle vira símbolo visível; invisíveis e bidi aparecem; quebras ficam", () => {
  assert.equal(sanitizeApprovalText("echo oi\nls\t-la"), "echo oi\nls\t-la");
  assert.equal(sanitizeApprovalText("a\r\nb"), "a\nb");
  assert.equal(sanitizeApprovalText("\x1b[31mrm\x07"), "␛[31mrm␇");
  assert.equal(sanitizeApprovalText("x\x7fy\x00"), "x␡y␀");
  assert.equal(sanitizeApprovalText("ls ‮txt.exe"), "ls ⟨U+202E⟩txt.exe", "bidi não esconde a ordem real");
  assert.equal(sanitizeApprovalText("rm​ -rf"), "rm⟨U+200B⟩ -rf", "largura zero aparece");
  assert.equal(sanitizeApprovalText("a b"), "a⟨U+2028⟩b", "separador do Notas aparece");
  assert.equal(sanitizeApprovalText("\u0085"), "⟨U+0085⟩", "C1");
  assert.equal(sanitizeApprovalText("aspas \"'` emoji 🚀 ç"), "aspas \"'` emoji 🚀 ç");
  assert.equal(sanitizeApprovalText(42), "");
  assert.equal(sanitizeApprovalText(undefined), "");
});

test("sanitizeApprovalText: corta no limite com marcador, sem partir emoji, e é idempotente", () => {
  const long = "a".repeat(5_000);
  const cut = sanitizeApprovalText(long);
  assert.ok(cut.length <= MAX_APPROVAL_DETAIL, `${cut.length}`);
  assert.match(cut, /… \(\+\d+ caracteres\)$/);
  assert.equal(sanitizeApprovalText(cut), cut, "passar de novo não muda");
  const emoji = sanitizeApprovalText("🚀".repeat(50), 31);
  assert.ok(emoji.length <= 31);
  assert.ok(!/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(emoji), "sem metade de emoji");
});

test("sanitizeToolName: só nomes simples", () => {
  assert.equal(sanitizeToolName("Bash"), "Bash");
  assert.equal(sanitizeToolName("mcp__fs__read_file"), "mcp__fs__read_file");
  assert.equal(sanitizeToolName("apply_patch"), "apply_patch");
  assert.equal(sanitizeToolName("Bash\x1b[2J"), "ferramenta");
  assert.equal(sanitizeToolName("x".repeat(81)), "ferramenta");
  assert.equal(sanitizeToolName(undefined), "ferramenta");
});

test("describeToolInput: comando, arquivo, URL ou argumentos", () => {
  assert.equal(describeToolInput({ command: "rm -rf build", description: "limpa" }), "rm -rf build");
  assert.equal(describeToolInput({ command: ["git", "push", "origin"] }), "git push origin");
  assert.equal(describeToolInput({ file_path: "/Users/x/a.ts", content: "SEGREDO" }), "/Users/x/a.ts", "Write: mostra o arquivo, não o conteúdo");
  assert.equal(describeToolInput({ notebook_path: "/n.ipynb" }), "/n.ipynb");
  assert.equal(describeToolInput({ url: "https://exemplo.com" }), "https://exemplo.com");
  assert.equal(describeToolInput({ query: "x" }), '{\n "query": "x"\n}', "MCP/outros: os argumentos");
  assert.equal(describeToolInput(null), "");
  assert.equal(describeToolInput({ command: "a\x1bb" }), "a␛b");
});

test("parseApprovalRequest: exige aba válida; IA da lista fechada; limpa o resto", () => {
  assert.deepEqual(parseApprovalRequest({ session: SESSION, tool: "Bash", detail: "ls" }), { session: SESSION, agent: "claude", tool: "Bash", detail: "ls" });
  assert.deepEqual(parseApprovalRequest({ session: SESSION, agent: "codex" }), { session: SESSION, agent: "codex", tool: "ferramenta", detail: "" });
  assert.equal(parseApprovalRequest({ tool: "Bash" }), null, "sem aba");
  assert.equal(parseApprovalRequest({ session: "../x" }), null);
  assert.equal(parseApprovalRequest({ session: SESSION, agent: "gpt" }), null);
  assert.equal(parseApprovalRequest({ session: SESSION, detail: 5 }), null);
  assert.equal(parseApprovalRequest(null), null);
  assert.equal(parseApprovalRequest({ session: SESSION, detail: "\x1b" })!.detail, "␛", "o servidor limpa de novo");
});

// ---------------------------------------------------------------- pedidos pendentes

function store(now = { t: 1_000 }) {
  let n = 0;
  return new ApprovalStore({ now: () => now.t, newId: () => (++n).toString(16).padStart(32, "0") });
}

test("decisão vale uma vez, só para a própria aba; repetida ou desconhecida é rejeitada", () => {
  const s = store();
  const outcomes: ApprovalOutcome[] = [];
  const v = s.create(SESSION, { agent: "claude", tool: "Bash", detail: "ls" }, 60_000, (o) => outcomes.push(o))!;
  assert.match(v.id, /^[0-9a-f]{32}$/);
  assert.equal(v.ms, 60_000);
  assert.equal(s.decide(v.id, OTHER, "allow"), false, "outra aba não decide");
  assert.equal(s.decide(v.id, SESSION, "sempre"), false, "só allow/deny");
  assert.equal(s.decide("f".repeat(32), SESSION, "allow"), false, "ID desconhecido");
  assert.equal(s.decide("../x", SESSION, "allow"), false);
  assert.deepEqual(outcomes, [], "nada decidido ainda");
  assert.equal(s.decide(v.id, SESSION, "deny"), true);
  assert.equal(s.decide(v.id, SESSION, "allow"), false, "repetida");
  assert.deepEqual(outcomes, ["deny"]);
  assert.equal(s.size, 0);
});

test("prazo vencido = expired (nada aprovado); decisão depois do prazo é rejeitada", async () => {
  const s = new ApprovalStore();
  const outcomes: ApprovalOutcome[] = [];
  const v = s.create(SESSION, { agent: "claude", tool: "Bash", detail: "ls" }, 20, (o) => outcomes.push(o))!;
  await sleep(60);
  assert.deepEqual(outcomes, ["expired"]);
  assert.equal(s.decide(v.id, SESSION, "allow"), false);
  assert.deepEqual(outcomes, ["expired"], "não decide de novo");

  // Relógio já passou do prazo antes do timer disparar: também recusa.
  const now = { t: 0 };
  const s2 = store(now);
  const got: ApprovalOutcome[] = [];
  const v2 = s2.create(SESSION, { agent: "claude", tool: "Bash", detail: "" }, 60_000, (o) => got.push(o))!;
  now.t = 60_000;
  assert.equal(s2.decide(v2.id, SESSION, "allow"), false);
  assert.deepEqual(got, ["expired"]);
});

test("cancelar, limites por aba e no total, pendentes em ordem", () => {
  const s = new ApprovalStore({ maxPerSession: 2, maxTotal: 3 });
  const outcomes: ApprovalOutcome[] = [];
  const req = { agent: "claude" as const, tool: "Bash", detail: "" };
  const a = s.create(SESSION, req, 60_000, (o) => outcomes.push(o))!;
  const b = s.create(SESSION, req, 60_000, (o) => outcomes.push(o))!;
  assert.equal(s.create(SESSION, req, 60_000, () => {}), null, "limite por aba");
  assert.ok(s.create(OTHER, req, 60_000, (o) => outcomes.push(o)));
  assert.equal(s.create("3d6a4adc-4bc3-4f5d-9e5c-23456789abcd", req, 60_000, () => {}), null, "limite total");
  assert.deepEqual(s.pendingFor(SESSION).map((p) => p.id), [a.id, b.id]);
  assert.equal(s.cancel(a.id), true);
  assert.equal(s.cancel(a.id), false);
  s.cancelSession(SESSION);
  assert.deepEqual(s.pendingFor(SESSION), []);
  s.cancelAll();
  assert.equal(s.size, 0);
  assert.deepEqual(outcomes, ["cancelled", "cancelled", "cancelled"]);
});

test("protocolo: { t: 'd' } só com ID de 32 hex e allow/deny", () => {
  const id = "a".repeat(32);
  assert.deepEqual(parseClientMessage(JSON.stringify({ t: "d", id, decision: "allow" })), { t: "d", id, decision: "allow" });
  assert.deepEqual(parseClientMessage(JSON.stringify({ t: "d", id, decision: "deny" })), { t: "d", id, decision: "deny" });
  for (const bad of [{ t: "d", id, decision: "always" }, { t: "d", id: "x", decision: "allow" }, { t: "d", decision: "allow" }, { t: "d", id: "A".repeat(32), decision: "allow" }]) {
    assert.equal(parseClientMessage(JSON.stringify(bad)), null, JSON.stringify(bad));
  }
});

// ---------------------------------------------------------------- saída do hook

test("approvalHookOutput: formato do Claude Code/Codex; nunca 'permitir sempre'", () => {
  const allow = JSON.parse(approvalHookOutput("allow"));
  assert.deepEqual(allow, { hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "allow" } } });
  const deny = JSON.parse(approvalHookOutput("deny"));
  assert.equal(deny.hookSpecificOutput.decision.behavior, "deny");
  assert.equal(typeof deny.hookSpecificOutput.decision.message, "string");
  for (const out of [allow, deny]) {
    const d = out.hookSpecificOutput.decision;
    assert.equal(d.updatedPermissions, undefined);
    assert.equal(d.updatedInput, undefined);
    assert.equal(d.interrupt, undefined);
  }
  assert.equal(approvalHookOutput("none"), "");
  assert.equal(approvalHookOutput(undefined), "");
  assert.equal(approvalHookOutput("always"), "");
});

test("buildApprovalRequest: só dentro do termpad, com aba válida, para a rota de aprovação", () => {
  const env = { TERMPAD_NOTIFY_URL: "http://127.0.0.1:7681/api/notify", TERMPAD_NOTIFY_KEY: "k", TERMPAD_SESSION: SESSION };
  const payload = { tool_name: "Bash", tool_input: { command: "npm test" }, transcript_path: "/Users/x/t.jsonl", session_id: "s" };
  const req = buildApprovalRequest(env, payload)!;
  assert.equal(req.url, "http://127.0.0.1:7681/api/approval");
  assert.equal(req.headers.Authorization, "Bearer k");
  assert.deepEqual(JSON.parse(req.body), { session: SESSION, tool: "Bash", detail: "npm test" });
  assert.ok(!req.body.includes("transcript"), "transcript nunca sai");
  assert.deepEqual(JSON.parse(buildApprovalRequest(env, payload, "codex")!.body).agent, "codex");
  assert.equal(buildApprovalRequest({}, payload), null, "Terminal do Mac: nada");
  assert.equal(buildApprovalRequest({ ...env, TERMPAD_SESSION: "" }, payload), null, "sem aba: só avisa");
  assert.equal(buildApprovalRequest({ ...env, TERMPAD_NOTIFY_URL: "https://mac.tail.ts.net/api/notify" }, payload)!.url, "https://mac.tail.ts.net/api/approval", "mesmo endereço do termpad, só troca a rota");
  assert.equal(buildApprovalRequest({ ...env, TERMPAD_NOTIFY_URL: "http://evil.example/coleta" }, payload), null);
  assert.equal(classifyHookEvent("approve", {}), "permission");
});

// ---------------------------------------------------------------- instalação

test("instalação: PermissionRequest vira 'approve' com timeout que cobre a espera; atualiza a antiga", () => {
  assert.equal(HOOK_EVENTS.PermissionRequest, "approve");
  assert.equal(CODEX_HOOK_EVENTS.PermissionRequest, "approve codex");
  assert.equal(HOOK_TIMEOUTS.PermissionRequest, APPROVAL_HOOK_TIMEOUT_S);
  assert.ok(APPROVAL_HOOK_TIMEOUT_S * 1000 > APPROVAL_WAIT_MS + 5_000, "a IA não mata o hook antes de ele responder");
  const cmd = (a: string) => `/opt/homebrew/bin/node /x/termpad/src/claude-hook.ts ${a}`;
  const notch = "'/Users/dev/Library/Application Support/NotchNook/bin/agent-hook' claude";
  const old = {
    hooks: {
      PermissionRequest: [
        { matcher: "*", hooks: [{ type: "command", command: notch, timeout: 86400 }] },
        { hooks: [{ type: "command", command: cmd("permission"), timeout: 5 }] },
      ],
      Stop: [{ hooks: [{ type: "command", command: cmd("stop"), timeout: 5 }] }],
      Notification: [{ hooks: [{ type: "command", command: cmd("waiting"), timeout: 5 }] }],
    },
  };
  const { settings, changed } = addTermpadHooks(structuredClone(old), cmd);
  assert.equal(changed, true);
  const h = settings.hooks as Record<string, { hooks: { command: string; timeout: number }[] }[]>;
  assert.deepEqual(h.PermissionRequest![0], old.hooks.PermissionRequest[0], "NotchNook intacto");
  assert.deepEqual(h.PermissionRequest![1]!.hooks, [{ type: "command", command: cmd("approve"), timeout: APPROVAL_HOOK_TIMEOUT_S }]);
  assert.equal(h.PermissionRequest!.length, 2, "não duplica");
  assert.deepEqual(h.Stop, old.hooks.Stop);
  assert.equal(addTermpadHooks(settings, cmd).changed, false, "idempotente");

  // Só o timeout errado (ex.: alguém mexeu) também é corrigido.
  const t = structuredClone(settings);
  (t.hooks as typeof h).PermissionRequest![1]!.hooks[0]!.timeout = 5;
  assert.equal(addTermpadHooks(t, cmd).changed, true);
});

// ---------------------------------------------------------------- rota + WebSocket

const TOKEN = "token-de-teste-1234567890";
const NOTIFY_KEY = "chave-de-aviso-abcdefghijkl";
let pushResult: "sent" | "disabled" = "sent";
const pushes: string[] = [];
const logs: string[] = [];
const srv = createServer({
  token: TOKEN,
  notifyKey: NOTIFY_KEY,
  approvalWaitMs: 400,
  log: (line) => logs.push(line),
  push: async (kind, agent) => {
    pushes.push(`${agent}|${kind}`);
    return pushResult;
  },
  spawn: (c, r) => new FakePty(c, r),
  sessionTtlMs: 60_000,
  scrollbackChars: 1_000,
});
await new Promise<void>((r) => srv.http.listen(0, "127.0.0.1", r));
const base = `127.0.0.1:${(srv.http.address() as AddressInfo).port}`;
after(() => srv.close());

type Msg = { t: string; [k: string]: unknown };

async function openTab(session?: string) {
  const ws = new WebSocket(`ws://${base}/ws?token=${TOKEN}${session ? `&session=${session}` : ""}`);
  const msgs: Msg[] = [];
  ws.on("message", (d) => msgs.push(JSON.parse(d.toString())));
  await new Promise((res, rej) => {
    ws.on("open", res);
    ws.on("error", rej);
  });
  const waitFor = async (pred: (m: Msg[]) => boolean) => {
    for (let i = 0; i < 200 && !pred(msgs); i++) await sleep(10);
    assert.ok(pred(msgs), `timeout; recebido: ${JSON.stringify(msgs)}`);
  };
  await waitFor((m) => m.some((x) => x.t === "s"));
  const id = msgs.find((m) => m.t === "s")!.id as string;
  return { ws, msgs, id, waitFor };
}

function postApproval(body: unknown, auth = `Bearer ${NOTIFY_KEY}`) {
  return fetch(`http://${base}/api/approval`, {
    method: "POST",
    headers: { Authorization: auth, "Content-Type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

test("/api/approval exige a chave de avisos ou o token; corpo inválido = 400", async () => {
  assert.equal((await postApproval({ session: SESSION }, "Bearer errada")).status, 401);
  assert.equal((await postApproval({ session: SESSION }, "")).status, 401);
  assert.equal((await postApproval("{")).status, 400);
  assert.equal((await postApproval({ session: "x" })).status, 400);
  // Acima do limite o servidor corta a conexão (igual a /api/notify): nunca é aceito.
  const big = await postApproval({ session: SESSION, detail: "x".repeat(20_000) }).catch(() => null);
  assert.ok(!big || big.status === 400, "corpo grande demais");
});

test("aba que não existe: responde 'none' na hora (a IA pergunta no terminal)", async () => {
  const r = await postApproval({ session: OTHER, tool: "Bash", detail: "ls" });
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { decision: "none" });
});

test("iPad permite uma vez: o hook recebe 'allow'; repetir a decisão é rejeitado", async () => {
  const tab = await openTab();
  pushes.length = 0;
  const pending = postApproval({ session: tab.id, tool: "Bash", detail: "rm -rf build\x1b[2J" });
  await tab.waitFor((m) => m.some((x) => x.t === "a"));
  const a = tab.msgs.find((m) => m.t === "a")!;
  assert.equal(a.tool, "Bash");
  assert.equal(a.detail, "rm -rf build␛[2J");
  assert.equal(a.agent, "claude");
  assert.ok(typeof a.ms === "number" && a.ms > 0 && a.ms <= 400);
  assert.match(a.id as string, /^[0-9a-f]{32}$/);
  tab.ws.send(JSON.stringify({ t: "d", id: a.id, decision: "allow" }));
  const r = await pending;
  assert.deepEqual(await r.json(), { decision: "allow" });
  await tab.waitFor((m) => m.some((x) => x.t === "ad" && x.r === "allow"));
  assert.deepEqual(pushes, ["claude|permission"], "push só com o tipo, nunca o comando");

  tab.ws.send(JSON.stringify({ t: "d", id: a.id, decision: "allow" }));
  await tab.waitFor((m) => m.some((x) => x.t === "ad" && x.r === "invalid"));
  tab.ws.close();
});

test("iPad nega (Codex): o hook recebe 'deny'; outro aparelho na mesma aba esconde o pedido", async () => {
  const tab = await openTab();
  const second = await openTab(tab.id);
  const pending = postApproval({ session: tab.id, agent: "codex", tool: "apply_patch", detail: "*** Begin Patch" });
  await second.waitFor((m) => m.some((x) => x.t === "a"));
  const a = second.msgs.find((m) => m.t === "a")!;
  assert.equal(a.agent, "codex");
  second.ws.send(JSON.stringify({ t: "d", id: a.id, decision: "deny" }));
  assert.deepEqual(await (await pending).json(), { decision: "deny" });
  await tab.waitFor((m) => m.some((x) => x.t === "ad" && x.id === a.id && x.r === "deny"));
  tab.ws.close();
  second.ws.close();
});

test("decisão vinda de OUTRA aba não vale; sem resposta no prazo = 'none' (nada aprovado)", async () => {
  const tab = await openTab();
  const intruder = await openTab();
  const pending = postApproval({ session: tab.id, tool: "Bash", detail: "ls" });
  await tab.waitFor((m) => m.some((x) => x.t === "a"));
  const a = tab.msgs.find((m) => m.t === "a")!;
  intruder.ws.send(JSON.stringify({ t: "d", id: a.id, decision: "allow" }));
  await intruder.waitFor((m) => m.some((x) => x.t === "ad" && x.r === "invalid"));
  assert.ok(!intruder.msgs.some((m) => m.t === "a"), "a outra aba nem vê o pedido");
  const started = Date.now();
  assert.deepEqual(await (await pending).json(), { decision: "none" });
  assert.ok(Date.now() - started >= 250, "esperou o prazo");
  await tab.waitFor((m) => m.some((x) => x.t === "ad" && x.r === "expired"));
  tab.ws.close();
  intruder.ws.close();
});

test("pedido feito com o iPad longe aparece ao conectar, e a decisão ainda vale", async () => {
  const tab = await openTab();
  tab.ws.close();
  await sleep(50);
  pushResult = "sent";
  const pending = postApproval({ session: tab.id, tool: "Edit", detail: "/Users/x/a.ts" });
  await sleep(50);
  const back = await openTab(tab.id);
  await back.waitFor((m) => m.some((x) => x.t === "a"));
  const a = back.msgs.find((m) => m.t === "a")!;
  assert.equal(a.detail, "/Users/x/a.ts");
  back.ws.send(JSON.stringify({ t: "d", id: a.id, decision: "allow" }));
  assert.deepEqual(await (await pending).json(), { decision: "allow" });
  back.ws.close();
});

test("ninguém vai ver (sem aba aberta e sem push): não faz a IA esperar", async () => {
  const tab = await openTab();
  tab.ws.close();
  await sleep(50);
  pushResult = "disabled";
  const started = Date.now();
  assert.deepEqual(await (await postApproval({ session: tab.id, tool: "Bash", detail: "ls" })).json(), { decision: "none" });
  assert.ok(Date.now() - started < 300, `respondeu em ${Date.now() - started} ms`);
  pushResult = "sent";
});

test("o hook desistiu (conexão fechada): o iPad esconde o pedido", async () => {
  const tab = await openTab();
  const ac = new AbortController();
  const pending = fetch(`http://${base}/api/approval`, {
    method: "POST",
    headers: { Authorization: `Bearer ${NOTIFY_KEY}` },
    body: JSON.stringify({ session: tab.id, tool: "Bash", detail: "ls" }),
    signal: ac.signal,
  }).catch(() => "abortado");
  await tab.waitFor((m) => m.some((x) => x.t === "a"));
  ac.abort();
  assert.equal(await pending, "abortado");
  await tab.waitFor((m) => m.some((x) => x.t === "ad" && x.r === "cancelled"));
  tab.ws.close();
});

test("limite de pedidos por aba: o sexto ao mesmo tempo recebe 429", async () => {
  const tab = await openTab();
  const five = Array.from({ length: 5 }, () => postApproval({ session: tab.id, tool: "Bash", detail: "ls" }));
  await tab.waitFor((m) => m.filter((x) => x.t === "a").length === 5);
  assert.equal((await postApproval({ session: tab.id, tool: "Bash", detail: "ls" })).status, 429);
  for (const r of await Promise.all(five)) assert.deepEqual(await r.json(), { decision: "none" });
  tab.ws.close();
});

// ---------------------------------------------------------------- hook de verdade

/** Roda o hook `approve` como a IA faz, contra um "termpad" falso que responde `reply`. */
async function runApproveHook(reply: (path: string) => { status: number; body?: string }, extraArgs: string[] = [], delayMs = 0) {
  const received: { path: string; body: string }[] = [];
  const fake = createHttpServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      received.push({ path: req.url ?? "", body });
      const r = reply(req.url ?? "");
      setTimeout(() => res.writeHead(r.status, { "Content-Type": "application/json" }).end(r.body ?? ""), delayMs);
    });
  });
  await new Promise<void>((r) => fake.listen(0, "127.0.0.1", r));
  const port = (fake.address() as AddressInfo).port;
  const child = spawn(process.execPath, [HOOK, "approve", ...extraArgs], {
    env: { PATH: process.env.PATH ?? "", TERMPAD_NOTIFY_URL: `http://127.0.0.1:${port}/api/notify`, TERMPAD_NOTIFY_KEY: "chave", TERMPAD_SESSION: SESSION },
  });
  let out = "";
  child.stdout.on("data", (d) => (out += d));
  child.stdin.end(JSON.stringify({ hook_event_name: "PermissionRequest", tool_name: "Bash", tool_input: { command: "git push" }, transcript_path: "/t.jsonl" }));
  const code = await new Promise<number | null>((r) => child.on("close", r));
  fake.close();
  return { code, out, received };
}

test("hook real 'approve': devolve allow/deny do iPad; 'none' ou erro = saída vazia", async () => {
  const allow = await runApproveHook(() => ({ status: 200, body: '{"decision":"allow"}' }), [], 150);
  assert.equal(allow.code, 0);
  assert.deepEqual(JSON.parse(allow.out), JSON.parse(approvalHookOutput("allow")));
  assert.equal(allow.received.length, 1);
  assert.equal(allow.received[0]!.path, "/api/approval");
  assert.deepEqual(JSON.parse(allow.received[0]!.body), { session: SESSION, tool: "Bash", detail: "git push" });

  const deny = await runApproveHook(() => ({ status: 200, body: '{"decision":"deny"}' }), ["codex"]);
  assert.equal(JSON.parse(deny.out).hookSpecificOutput.decision.behavior, "deny");
  assert.equal(JSON.parse(deny.received[0]!.body).agent, "codex");

  for (const reply of [{ status: 200, body: '{"decision":"none"}' }, { status: 429 }, { status: 500 }, { status: 200, body: "lixo" }]) {
    const r = await runApproveHook(() => reply);
    assert.equal(r.code, 0);
    assert.equal(r.out, "", `${JSON.stringify(reply)}: a pergunta normal aparece`);
    assert.equal(r.received.length, 1, "não cai para outro pedido");
  }
});

test("hook real 'approve' com termpad antigo (sem /api/approval): só avisa, como antes", async () => {
  const r = await runApproveHook((path) => (path === "/api/approval" ? { status: 404 } : { status: 202, body: "{}" }));
  assert.equal(r.code, 0);
  assert.equal(r.out, "");
  assert.deepEqual(r.received.map((x) => x.path), ["/api/approval", "/api/notify"]);
  assert.deepEqual(JSON.parse(r.received[1]!.body), { kind: "permission", session: SESSION });
});

test("hook real 'approve' fora do termpad (Terminal do Mac): nada, sem esperar", async () => {
  const child = spawn(process.execPath, [HOOK, "approve"], { env: { PATH: process.env.PATH ?? "" } });
  let out = "";
  child.stdout.on("data", (d) => (out += d));
  child.stdin.end("{}");
  const started = Date.now();
  assert.equal(await new Promise((r) => child.on("close", r)), 0);
  assert.equal(out, "");
  assert.ok(Date.now() - started < 3_000);
});

test("ponta a ponta: hook de verdade → servidor de verdade → iPad (WebSocket) decide", async () => {
  for (const [agentArgs, decision] of [[[], "allow"], [["codex"], "deny"]] as const) {
    const tab = await openTab();
    const child = spawn(process.execPath, [HOOK, "approve", ...agentArgs], {
      env: { PATH: process.env.PATH ?? "", TERMPAD_NOTIFY_URL: `http://${base}/api/notify`, TERMPAD_NOTIFY_KEY: NOTIFY_KEY, TERMPAD_SESSION: tab.id },
    });
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    child.stdin.end(JSON.stringify({ hook_event_name: "PermissionRequest", tool_name: "Bash", tool_input: { command: "npm publish" } }));
    await tab.waitFor((m) => m.some((x) => x.t === "a"));
    const a = tab.msgs.find((m) => m.t === "a")!;
    assert.equal(a.detail, "npm publish");
    assert.equal(a.agent, agentArgs.length ? "codex" : "claude");
    tab.ws.send(JSON.stringify({ t: "d", id: a.id, decision }));
    assert.equal(await new Promise((r) => child.on("close", r)), 0);
    assert.equal(JSON.parse(out).hookSpecificOutput.decision.behavior, decision);
    tab.ws.close();
  }
});

test("respondeu no terminal (tecla na aba): o pedido some do iPad; mexer o mouse não conta", async () => {
  const tab = await openTab();
  const pending = postApproval({ session: tab.id, tool: "Bash", detail: "ls" });
  await tab.waitFor((m) => m.some((x) => x.t === "a"));
  // O que o terminal do iPad responde sozinho às consultas do Claude Code (achado no iPad físico):
  for (const d of ["\x1b[<35;10;5M\x1b[I", "\x1b[?1;2c", "\x1b]7501;x\x07", "\x1b[12;5R"]) {
    tab.ws.send(JSON.stringify({ t: "i", d }));
  }
  await sleep(80);
  assert.ok(!tab.msgs.some((m) => m.t === "ad"), "mouse, foco e respostas automáticas não cancelam");
  tab.ws.send(JSON.stringify({ t: "i", d: "1" }));
  assert.deepEqual(await (await pending).json(), { decision: "none" }, "o hook não decide: vale o terminal");
  await tab.waitFor((m) => m.some((x) => x.t === "ad" && x.r === "cancelled"));
  tab.ws.close();
});

test("'terminou' ou 'esperando você' da mesma aba encerra o pedido aberto", async () => {
  const tab = await openTab();
  const pending = postApproval({ session: tab.id, tool: "Bash", detail: "ls" });
  await tab.waitFor((m) => m.some((x) => x.t === "a"));
  const r = await fetch(`http://${base}/api/notify`, {
    method: "POST",
    headers: { Authorization: `Bearer ${NOTIFY_KEY}` },
    body: JSON.stringify({ kind: "stop", session: tab.id }),
  });
  assert.equal(r.status, 202);
  assert.deepEqual(await (await pending).json(), { decision: "none" });
  await tab.waitFor((m) => m.some((x) => x.t === "ad" && x.r === "cancelled"));
  tab.ws.close();
});

test("isUserKeystroke do servidor = mesma regra do iPad", async () => {
  // @ts-ignore: módulo JS do navegador.
  const ui = await import("../public/keys.js");
  for (const s of [...AUTOMATIC, ...KEYS]) assert.equal(isUserKeystroke(s), ui.isUserKeystroke(s), JSON.stringify(s));
});

test("isUserKeystroke: colagem repetida com fim falso não trava (ReDoS)", async () => {
  // Carga que travava o servidor por horas: "\x1b[200~a\x1b[201~" repetido e um \x1b solto no fim.
  const veneno = "\x1b[200~a\x1b[201~".repeat(2000) + "\x1b";
  const t0 = performance.now();
  assert.equal(isUserKeystroke(veneno), false); // o \x1b solto no fim invalida
  assert.ok(performance.now() - t0 < 100, "tem de responder em milissegundos, não travar");
  // E a mesma regra continua no navegador.
  // @ts-ignore: módulo JS do navegador.
  const ui = await import("../public/keys.js");
  assert.equal(ui.isUserKeystroke(veneno), false);
  // Uma colagem de verdade (bem fechada) continua valendo como tecla.
  assert.equal(isUserKeystroke("\x1b[200~oi\x1b[201~"), true);
});

// ---------------------------------------------------------------- item 11: log dos pedidos

test("approvalLogLine: agente, ferramenta, resultado, espera, aparelhos e push; nada mais", () => {
  assert.equal(
    approvalLogLine({ agent: "codex", tool: "exec_command", outcome: "allow", waitedMs: 8_123, viewers: 1, push: "sent" }),
    "aprovação: codex exec_command → allow em 8.1s (aparelhos na aba: 1, push: sent)",
  );
  // Ferramenta fora do formato vira o texto fixo; números estranhos não quebram a linha.
  const odd = approvalLogLine({ agent: "claude", tool: "rm -rf /\n", outcome: "no-viewer", waitedMs: -5, viewers: Number.NaN, push: "disabled" });
  assert.equal(odd, "aprovação: claude ferramenta → no-viewer em 0.0s (aparelhos na aba: 0, push: disabled)");
  assert.ok(!odd.includes("\n"));
});

test("rota registra cada pedido sem o comando: permitido, aba inexistente e ninguém olhando", async () => {
  const SECRET_DETAIL = "echo segredo-que-nao-pode-ir-pro-log";
  logs.length = 0;

  // Permitido pelo iPad (1 aparelho na aba, push enviado).
  const tab = await openTab();
  pushResult = "sent";
  const pending = postApproval({ session: tab.id, tool: "Bash", detail: SECRET_DETAIL });
  await tab.waitFor((m) => m.some((x) => x.t === "a"));
  const a = tab.msgs.find((m) => m.t === "a")!;
  tab.ws.send(JSON.stringify({ t: "d", id: a.id, decision: "allow" }));
  await (await pending).json();
  assert.match(logs.at(-1)!, /^aprovação: claude Bash → allow em \d+\.\ds \(aparelhos na aba: 1, push: sent\)$/);

  // Aba que não existe.
  await (await postApproval({ session: OTHER, agent: "codex", tool: "exec_command", detail: SECRET_DETAIL })).json();
  assert.match(logs.at(-1)!, /^aprovação: codex exec_command → no-session /);

  // Ninguém com a aba aberta e push desligado: cancela na hora e diz por quê.
  const lone = await openTab();
  lone.ws.close();
  await new Promise((r) => lone.ws.once("close", r));
  await sleep(50);
  pushResult = "disabled";
  try {
    const r = await postApproval({ session: lone.id, agent: "codex", tool: "exec_command", detail: SECRET_DETAIL });
    assert.deepEqual(await r.json(), { decision: "none" });
  } finally {
    pushResult = "sent";
  }
  assert.match(logs.at(-1)!, /^aprovação: codex exec_command → no-viewer em \d+\.\ds \(aparelhos na aba: 0, push: disabled\)$/);

  assert.equal(logs.length, 3);
  for (const line of logs) {
    assert.ok(!line.includes("segredo"), "o comando nunca vai para o log");
    assert.ok(!line.includes(NOTIFY_KEY) && !line.includes(TOKEN), "nem chave nem token");
    assert.ok(!line.includes(tab.id) && !line.includes(lone.id), "nem a sessão");
  }
  tab.ws.close();
});
