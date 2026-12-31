/**
 * Item 2, fases B (agy) e C (Gemini CLI): o cartão no iPad responde à pergunta que JÁ está no
 * terminal digitando a tecla da própria pergunta. Prazo vencido, pedido cancelado ou o agy que já
 * saiu da pergunta = nada é digitado.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer as createHttpServer } from "node:http";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { WebSocket } from "ws";
import { createServer } from "../src/server.ts";
import {
  AGENT_PROMPT_CANDIDATE_MS,
  AGENT_PROMPT_SCREEN_MS,
  agyAsksFor,
  ANSWER_KEYS,
  ApprovalStore,
  describeToolInput,
  parseAgentPromptRequest,
} from "../src/approvals.ts";
import { buildAgentPromptRequest, describeAgyToolCall, describeGeminiPermission } from "../src/claude-hook.ts";
import {
  addAgyHooks,
  addGeminiHooks,
  AGY_HOOK_GROUP,
  GEMINI_HOOK_TIMEOUT_MS,
  hookCommand,
  removeAgyHooks,
  removeTermpadHooks,
  SettingsFormatError,
} from "../src/notify-setup.ts";
// @ts-ignore: módulo JS do navegador, testado direto no Node.
import { agentName, approvalButtons, approvalCard, claudeNotice, knownAgent } from "../public/keys.js";
import { setTimeout as sleep } from "node:timers/promises";
import { FakePty } from "./helpers.ts";

const SESSION = "1b4e28ba-2fa1-4d3b-9c3a-0123456789ab";
const HOOK = fileURLToPath(new URL("../src/claude-hook.ts", import.meta.url));
const ID = "0123456789abcdef0123456789abcdef";

/** PreToolUse de verdade, gravado do agy 1.6.0 (2026-12-18), com caminhos trocados. */
const AGY_PAYLOAD = {
  artifactDirectoryPath: "/Users/x/.gemini/antigravity-cli/brain/30a6c24a",
  conversationId: "30a6c24a-9fd5-47e1-8814-fd21f2c7920d",
  cwd: "/Users/x/projeto",
  hookEventName: "PreToolUse",
  lastUserInput: "SEGREDO do pedido",
  modelName: "gemini-4-neon-high",
  stepIdx: 3,
  toolCall: { args: { CommandLine: "touch probe-file.txt", WaitMsBeforeAsync: 5000, toolSummary: "Create probe file" }, id: "call_1", name: "run_command" },
  transcriptPath: "/Users/x/.gemini/transcript.jsonl",
};

// ------------------------------------------------------------------ hook (puro)

test("describeAgyToolCall: ferramenta e comando/arquivo do PreToolUse do agy; nada do pedido", () => {
  assert.deepEqual(describeAgyToolCall(AGY_PAYLOAD), { tool: "run_command", detail: "touch probe-file.txt" });
  assert.deepEqual(describeAgyToolCall({ toolCall: { name: "write_file", args: { Path: "/tmp/a.txt" } } }), { tool: "write_file", detail: "/tmp/a.txt" });
  assert.deepEqual(describeAgyToolCall({ toolCall: { name: "<script>", args: {} } }).tool, "ferramenta");
  assert.deepEqual(describeAgyToolCall(null), { tool: "ferramenta", detail: "" });
  assert.equal(describeToolInput({ CommandLine: "ls\u202e", Path: "x" }), "ls⟨U+202E⟩", "CommandLine primeiro, saneado");
});

test("describeGeminiPermission: só ToolPermission; comando, arquivo, MCP, URLs; diff e conteúdo nunca", () => {
  const n = (details: unknown) => ({ notification_type: "ToolPermission", message: "Tool x requires execution", details });
  assert.deepEqual(describeGeminiPermission(n({ type: "exec", title: "Shell", command: "rm -rf build", rootCommand: "rm" })), { tool: "shell", detail: "rm -rf build" });
  const edit = describeGeminiPermission(n({ type: "edit", filePath: "/p/a.ts", fileDiff: "SEGREDO", newContent: "SEGREDO" }))!;
  assert.deepEqual(edit, { tool: "edit", detail: "/p/a.ts" });
  assert.deepEqual(describeGeminiPermission(n({ type: "mcp", serverName: "github", toolName: "create_pr" })), { tool: "mcp:github:create_pr", detail: "" });
  assert.deepEqual(describeGeminiPermission(n({ type: "info", urls: ["https://a.example", 5] })), { tool: "web", detail: "https://a.example" });
  assert.deepEqual(describeGeminiPermission(n({ type: "novo" })), { tool: "ferramenta", detail: "" });
  assert.equal(describeGeminiPermission({ notification_type: "Outra" }), null);
  assert.equal(describeGeminiPermission(null), null);
});

test("buildAgentPromptRequest: só agy/Gemini, só dentro do termpad, rota fixa; transcript nunca sai", () => {
  const env = { TERMPAD_NOTIFY_URL: "http://127.0.0.1:7681/api/notify", TERMPAD_NOTIFY_KEY: "k", TERMPAD_SESSION: SESSION };
  const r = buildAgentPromptRequest(env, AGY_PAYLOAD, "agy")!;
  assert.equal(r.url, "http://127.0.0.1:7681/api/agent-prompt");
  assert.equal(r.headers.Authorization, "Bearer k");
  assert.deepEqual(JSON.parse(r.body), { session: SESSION, agent: "agy", tool: "run_command", detail: "touch probe-file.txt" });
  assert.ok(!/SEGREDO|transcript|conversationId/.test(r.body));
  assert.equal(buildAgentPromptRequest(env, AGY_PAYLOAD, "claude"), null);
  assert.equal(buildAgentPromptRequest({}, AGY_PAYLOAD, "agy"), null, "fora do termpad");
  assert.equal(buildAgentPromptRequest({ ...env, TERMPAD_SESSION: "../x" }, AGY_PAYLOAD, "agy"), null, "sem a aba");
  assert.equal(buildAgentPromptRequest({ ...env, TERMPAD_NOTIFY_URL: "http://evil.example/coleta" }, AGY_PAYLOAD, "agy"), null);
  assert.equal(buildAgentPromptRequest(env, { notification_type: "Outra" }, "gemini"), null);
});

/** Roda o hook de verdade com dois argumentos e um "termpad" de mentira. */
async function runHook(args: string[], stdin: string, inside: boolean) {
  const received: string[] = [];
  const srv = createHttpServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      received.push(`${req.url} ${body}`);
      res.writeHead(202).end();
    });
  });
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
  const port = (srv.address() as AddressInfo).port;
  const env: Record<string, string> = { PATH: process.env.PATH ?? "" };
  if (inside) Object.assign(env, { TERMPAD_NOTIFY_URL: `http://127.0.0.1:${port}/api/notify`, TERMPAD_NOTIFY_KEY: "k", TERMPAD_SESSION: SESSION });
  const child = spawn(process.execPath, [HOOK, ...args], { env, stdio: ["pipe", "pipe", "pipe"] });
  let out = "";
  child.stdout.on("data", (d) => (out += d));
  child.stdin.end(stdin);
  const code = await new Promise<number | null>((r) => child.on("exit", r));
  srv.close();
  return { code, out, received };
}

test("hook real `candidate agy`: conta a ferramenta e devolve {} (não decide); fora do termpad também {}", async () => {
  const r = await runHook(["candidate", "agy"], JSON.stringify(AGY_PAYLOAD), true);
  assert.equal(r.code, 0);
  assert.equal(r.out, "{}\n");
  assert.equal(r.received.length, 1);
  assert.match(r.received[0]!, /^\/api\/agent-prompt /);
  assert.ok(!r.received[0]!.includes("SEGREDO"));
  const outside = await runHook(["candidate", "agy"], JSON.stringify(AGY_PAYLOAD), false);
  assert.equal(outside.out, "{}\n");
  assert.equal(outside.received.length, 0);
  const garbage = await runHook(["candidate", "agy"], "isto não é json", true);
  assert.equal(garbage.out, "{}\n", "entrada estranha: segue sem decidir");
});

test("hook real `prompt gemini`: avisa o termpad e sai com {}", async () => {
  const r = await runHook(["prompt", "gemini"], JSON.stringify({ notification_type: "ToolPermission", details: { type: "exec", command: "ls" } }), true);
  assert.equal(r.code, 0);
  assert.equal(r.out, "{}\n");
  assert.equal(r.received.length, 1);
  assert.deepEqual(JSON.parse(r.received[0]!.split(" ").slice(1).join(" ")), { session: SESSION, agent: "gemini", tool: "shell", detail: "ls" });
});

// ------------------------------------------------------------------ regras do pedido

test("ANSWER_KEYS: agy 1/Esc, Gemini só Esc; nunca Enter nem 'sempre'", () => {
  assert.deepEqual(ANSWER_KEYS.agy, { allow: "1", deny: "\x1b" });
  assert.deepEqual(ANSWER_KEYS.gemini, { allow: null, deny: "\x1b" });
  assert.equal(ANSWER_KEYS.claude, undefined);
  assert.equal(ANSWER_KEYS.codex, undefined);
  for (const k of Object.values(ANSWER_KEYS)) assert.ok(!/[\r\n23]/.test(`${k!.allow ?? ""}${k!.deny}`));
});

test("parseAgentPromptRequest: só agy e Gemini", () => {
  assert.equal(parseAgentPromptRequest({ session: SESSION, agent: "agy", tool: "run_command", detail: "ls" })?.agent, "agy");
  assert.equal(parseAgentPromptRequest({ session: SESSION, agent: "gemini" })?.agent, "gemini");
  assert.equal(parseAgentPromptRequest({ session: SESSION }), null, "sem agente = Claude: não vale aqui");
  assert.equal(parseAgentPromptRequest({ session: SESSION, agent: "codex" }), null);
  assert.equal(parseAgentPromptRequest({ session: "x", agent: "agy" }), null);
});

test("ApprovalStore: pedido sem 'Permitir' recusa allow (continua aberto) e aceita deny", () => {
  const store = new ApprovalStore({ newId: () => ID });
  const outcomes: string[] = [];
  const v = store.create(SESSION, { agent: "gemini", tool: "shell", detail: "ls", noAllow: true }, 60_000, (o) => outcomes.push(o))!;
  assert.equal(v.noAllow, true);
  assert.equal(store.decide(ID, SESSION, "allow"), false);
  assert.deepEqual(outcomes, []);
  assert.equal(store.size, 1);
  assert.equal(store.decide(ID, SESSION, "deny"), true);
  assert.deepEqual(outcomes, ["deny"]);
  const w = new ApprovalStore({ newId: () => ID }).create(SESSION, { agent: "agy", tool: "t", detail: "" }, 1_000, () => {})!;
  assert.equal("noAllow" in w, false, "com os dois botões, o campo nem vai");
});

// ------------------------------------------------------------------ iPad (keys.js)

test("iPad: nomes e teclas do agy e do Gemini; cartão do Gemini sem 'Permitir'", () => {
  assert.equal(knownAgent("agy"), "agy");
  assert.equal(knownAgent("gemini"), "gemini");
  assert.equal(knownAgent("aider"), "claude");
  assert.equal(agentName("gemini"), "Gemini");
  assert.deepEqual(approvalButtons("agy"), { keys: { yes: "1", esc: "\x1b" }, labels: { yes: "1 · Sim", esc: "Esc" } });
  assert.deepEqual(approvalButtons("gemini").keys, { yes: "", esc: "\x1b" });
  assert.equal(approvalButtons("gemini").labels.yes, "", "sem botão Sim");
  const g = approvalCard({ id: ID, agent: "gemini", tool: "shell", detail: "ls", ms: 1000, noAllow: true }, "zsh 1")!;
  assert.equal(g.allow, false);
  assert.equal(g.title, "Gemini pede aprovação · zsh 1");
  assert.equal(approvalCard({ id: ID, agent: "agy", noAllow: "sim" }, "a")!.allow, true, "só true desliga o botão");
  assert.equal(claudeNotice("waiting", "zsh 1", "agy")!.text, "agy está esperando você · zsh 1");
});

// ------------------------------------------------------------------ instalação

const cmd = (arg: string) => hookCommand("/opt/homebrew/bin/node", "/p/termpad/src/claude-hook.ts", arg);

test("agy: grupo próprio no hooks.json, idempotente, sem mexer nos outros; remove só o nosso", () => {
  const theirs = { "ai-memory": { enabled: true, PreToolUse: [{ matcher: "*", hooks: [{ type: "command", command: "outro" }] }] } };
  const a = addAgyHooks(theirs, cmd);
  assert.equal(a.changed, true);
  assert.deepEqual(a.settings["ai-memory"], theirs["ai-memory"]);
  assert.deepEqual(a.settings[AGY_HOOK_GROUP], {
    enabled: true,
    PreToolUse: [{ matcher: "*", hooks: [{ type: "command", command: cmd("candidate agy"), timeout: 5 }] }],
  });
  assert.equal(addAgyHooks(a.settings, cmd).changed, false, "rodar de novo não muda nada");
  const r = removeAgyHooks(a.settings);
  assert.equal(r.changed, true);
  assert.deepEqual(r.settings, theirs);
  assert.equal(removeAgyHooks({ [AGY_HOOK_GROUP]: { enabled: true } }).changed, false, "grupo com o nome mas sem o hook do termpad fica");
  assert.throws(() => addAgyHooks([], cmd), SettingsFormatError);
});

test("Gemini: Notification no settings.json com timeout em MILISSEGUNDOS; remove só o nosso", () => {
  const theirs = { security: { auth: { selectedType: "oauth-personal" } } };
  const a = addGeminiHooks(theirs, cmd);
  assert.equal(a.changed, true);
  assert.deepEqual(a.settings.security, theirs.security);
  assert.deepEqual(a.settings.hooks, { Notification: [{ hooks: [{ type: "command", command: cmd("prompt gemini"), timeout: GEMINI_HOOK_TIMEOUT_MS }] }] });
  assert.equal(GEMINI_HOOK_TIMEOUT_MS, 5_000);
  assert.equal(addGeminiHooks(a.settings, cmd).changed, false);
  assert.deepEqual(removeTermpadHooks(a.settings).settings, theirs);
});

// ------------------------------------------------------------------ servidor de verdade (pty falso)

const TOKEN = "token-de-teste-agy-gemini-1234567890";
const NOTIFY_KEY = "chave-de-aviso-agy-gemini-abcdef";
const ptys: FakePty[] = [];
const pushes: string[] = [];
const srv = createServer({
  token: TOKEN,
  notifyKey: NOTIFY_KEY,
  approvalWaitMs: 600,
  push: async (kind, agent) => {
    pushes.push(`${agent}|${kind}`);
    return "sent";
  },
  spawn: (c, r) => {
    const p = new FakePty(c, r);
    ptys.push(p);
    return p;
  },
  sessionTtlMs: 60_000,
  scrollbackChars: 1_000,
});
await new Promise<void>((r) => srv.http.listen(0, "127.0.0.1", r));
const base = `127.0.0.1:${(srv.http.address() as AddressInfo).port}`;
after(() => srv.close());

type Msg = { t: string; [k: string]: unknown };

async function openTab() {
  const ws = new WebSocket(`ws://${base}/ws?token=${TOKEN}`);
  const msgs: Msg[] = [];
  ws.on("message", (d) => msgs.push(JSON.parse(d.toString())));
  await new Promise((res, rej) => {
    ws.on("open", res);
    ws.on("error", rej);
  });
  const waitFor = async (pred: (m: Msg[]) => boolean, what = "") => {
    for (let i = 0; i < 300 && !pred(msgs); i++) await sleep(10);
    assert.ok(pred(msgs), `timeout ${what}; recebido: ${JSON.stringify(msgs)}`);
  };
  await waitFor((m) => m.some((x) => x.t === "s"));
  const id = msgs.find((m) => m.t === "s")!.id as string;
  return { ws, msgs, id, pty: ptys[ptys.length - 1]!, waitFor };
}

function postPrompt(body: unknown, auth = `Bearer ${NOTIFY_KEY}`) {
  return fetch(`http://${base}/api/agent-prompt`, {
    method: "POST",
    headers: { Authorization: auth, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}
const osc = (body: string) => `\x1b]7501;${body}:app=antigravity\x07`;
const card = (msgs: Msg[]) => msgs.find((m) => m.t === "a");
const typed = (pty: FakePty) => pty.written.filter((w) => w === "1" || w === "\x1b");

test("/api/agent-prompt: exige autenticação (como /api/notify); Claude/Codex não entram; /api/approval recusa agy e Gemini", async () => {
  assert.equal((await postPrompt({ session: SESSION, agent: "agy" }, "")).status, 401);
  assert.equal((await postPrompt({ session: SESSION, agent: "agy" }, "Bearer errado")).status, 401);
  assert.equal((await postPrompt({ session: SESSION, agent: "claude" })).status, 400);
  const r = await fetch(`http://${base}/api/approval`, {
    method: "POST",
    headers: { Authorization: `Bearer ${NOTIFY_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ session: SESSION, agent: "agy", tool: "run_command" }),
  });
  assert.equal(r.status, 400);
  assert.equal((await postPrompt({ session: SESSION, agent: "agy", tool: "run_command" })).status, 202, "aba que não existe: aceita e ignora");
});

test("agy: ferramenta do hook + OSC de permissão = cartão; Permitir digita 1 (uma vez só)", async () => {
  const a = await openTab();
  pushes.length = 0;
  a.pty.emit(osc("state=working"));
  const r = await postPrompt({ session: a.id, agent: "agy", tool: "run_command", detail: "touch x" });
  assert.equal(r.status, 202);
  assert.deepEqual(await r.json(), { shown: false }, "o PreToolUse sozinho não abre cartão");
  await sleep(50);
  assert.equal(card(a.msgs), undefined);
  a.pty.emit(osc("state=blocked:kind=permission"));
  await a.waitFor((m) => card(m) !== undefined, "cartão");
  const c = card(a.msgs)!;
  assert.equal(c.agent, "agy");
  assert.equal(c.tool, "run_command");
  assert.equal(c.detail, "touch x");
  assert.equal("noAllow" in c, false, "agy tem Permitir");
  await a.waitFor(() => pushes.includes("agy|permission"), "push");
  a.ws.send(JSON.stringify({ t: "d", id: c.id, decision: "allow" }));
  await a.waitFor((m) => m.some((x) => x.t === "ad" && x.id === c.id && x.r === "allow"));
  assert.deepEqual(typed(a.pty), ["1"]);
  a.ws.send(JSON.stringify({ t: "d", id: c.id, decision: "allow" }));
  await a.waitFor((m) => m.some((x) => x.t === "ad" && x.r === "invalid"), "repetida");
  assert.deepEqual(typed(a.pty), ["1"], "repetir não digita de novo");
  a.ws.close();
});

test("agy: Negar digita Esc", async () => {
  const a = await openTab();
  await postPrompt({ session: a.id, agent: "agy", tool: "run_command", detail: "rm x" });
  a.pty.emit(osc("state=blocked:kind=permission"));
  await a.waitFor((m) => card(m) !== undefined);
  a.ws.send(JSON.stringify({ t: "d", id: card(a.msgs)!.id, decision: "deny" }));
  await a.waitFor((m) => m.some((x) => x.t === "ad" && x.r === "deny"));
  assert.deepEqual(typed(a.pty), ["\x1b"]);
  a.ws.close();
});

test("agy: respondeu no terminal (o agy voltou a trabalhar) = cartão cancelado e nada digitado", async () => {
  const a = await openTab();
  await postPrompt({ session: a.id, agent: "agy", tool: "run_command", detail: "ls" });
  a.pty.emit(osc("state=blocked:kind=permission"));
  await a.waitFor((m) => card(m) !== undefined);
  const id = card(a.msgs)!.id;
  a.pty.emit(osc("state=working"));
  await a.waitFor((m) => m.some((x) => x.t === "ad" && x.id === id && x.r === "cancelled"));
  a.ws.send(JSON.stringify({ t: "d", id, decision: "allow" }));
  await a.waitFor((m) => m.some((x) => x.t === "ad" && x.r === "invalid"));
  assert.deepEqual(typed(a.pty), []);
  a.ws.close();
});

test("agy: tecla sua na aba cancela; prazo vencido também não digita nada", async () => {
  const a = await openTab();
  await postPrompt({ session: a.id, agent: "agy", tool: "run_command", detail: "ls" });
  a.pty.emit(osc("state=blocked:kind=permission"));
  await a.waitFor((m) => card(m) !== undefined);
  const id = card(a.msgs)!.id;
  a.ws.send(JSON.stringify({ t: "i", d: "4" }));
  await a.waitFor((m) => m.some((x) => x.t === "ad" && x.id === id && x.r === "cancelled"));
  assert.deepEqual(typed(a.pty), []);

  // Nova pergunta: sai e volta para permission com outra ferramenta.
  a.pty.emit(osc("state=working"));
  await postPrompt({ session: a.id, agent: "agy", tool: "run_command", detail: "ls -la" });
  a.pty.emit(osc("state=blocked:kind=permission"));
  await a.waitFor((m) => m.filter((x) => x.t === "a").length === 2);
  const id2 = a.msgs.filter((x) => x.t === "a")[1]!.id;
  await a.waitFor((m) => m.some((x) => x.t === "ad" && x.id === id2 && x.r === "expired"), "venceu");
  assert.deepEqual(typed(a.pty), [], "vencido: a pergunta fica no terminal");
  a.ws.close();
});

test("agy: ferramenta velha (mais de 3 s) não abre cartão; só o aviso 'esperando você'", async () => {
  const a = await openTab();
  pushes.length = 0;
  await postPrompt({ session: a.id, agent: "agy", tool: "run_command", detail: "ls" });
  await sleep(AGENT_PROMPT_CANDIDATE_MS + 150);
  a.pty.emit(osc("state=blocked:kind=permission"));
  await a.waitFor((m) => m.some((x) => x.t === "n" && x.kind === "waiting" && x.agent === "agy"));
  assert.equal(card(a.msgs), undefined);
  assert.deepEqual(pushes, ["agy|waiting"]);
  a.ws.close();
});

/** Pergunta gravada do agy 1.6.6 no Windows em 2026-12-30 (cores e quebras de linha como vieram). */
const AGY_QUESTION =
  "\x1b[38;2;154;165;206;1mRequesting permission for:\x1b[m\r\n\x1b[38;2;154;165;206m   Remove-Item 'C:\\Users\\Public\\teste-codex'\x1b[m\r\n\n" +
  "\x1b[1mRun this command?\x1b[m\r\n\x1b[38;2;122;162;247m> 1. Yes, run command\x1b[K\x1b[m\r\n";
const AGY_COMMAND = "Remove-Item 'C:\\Users\\Public\\teste-codex'";

test("agyAsksFor: só o comando inteiro da pergunta vale", () => {
  assert.equal(agyAsksFor(AGY_QUESTION, AGY_COMMAND), true);
  assert.equal(agyAsksFor(AGY_QUESTION.replace("Remove-Item ", "Remove-Item\r\n"), AGY_COMMAND), false, "quebrado na tela: não dá para saber se havia espaço");
  const ask = (c: string) => `Requesting permission for:\r\n   ${c}\r\n\r\nRun this command?\r\n`;
  assert.equal(agyAsksFor(ask('Remove-Item "C:\\dados\\ab"'), 'Remove-Item "C:\\dados\\a b"'), false, "espaço faz outro alvo");
  assert.equal(agyAsksFor(ask("rm a  b"), "rm a b"), false);
  assert.equal(agyAsksFor(ask("rm\x1b[1Ca"), "rm a"), true, "espaço desenhado como salto do cursor");
  assert.equal(agyAsksFor(ask("rm a\x1b[5;9Hb"), "rm ab"), false, "texto montado em outro lugar da tela");
  assert.equal(agyAsksFor(ask("ls") + ask("rm a"), "ls"), false, "só a última pergunta vale");
  assert.equal(agyAsksFor(AGY_QUESTION, "Remove-Item"), false, "só o começo");
  assert.equal(agyAsksFor(AGY_QUESTION, "Remove-Item 'C:\\Users\\Public'"), false, "outra pasta");
  assert.equal(agyAsksFor(`● Ran (${AGY_COMMAND})`, AGY_COMMAND), false, "comando na tela, sem pergunta");
  assert.equal(agyAsksFor(AGY_QUESTION, ""), false);
});

test("agyAsksFor: saída preparada não trava (ReDoS)", () => {
  // Saída que travava o servidor: cabeçalho, uma linha e muitos espaços/quebras sem o fim esperado.
  const veneno = "Requesting permission for:\r\n   ls\r\n" + " \r\n".repeat(20000);
  const t0 = performance.now();
  assert.equal(agyAsksFor(veneno, "ls"), false, "sem 'Run this command?' no fim, não casa");
  assert.ok(performance.now() - t0 < 100, "tem de responder em milissegundos, não travar");
});

test("agy no modo auto: demorou mais de 3 s para perguntar; o cartão abre se a pergunta é a do comando", async () => {
  const [same, other, answered] = [await openTab(), await openTab(), await openTab()];
  await postPrompt({ session: same.id, agent: "agy", tool: "run_command", detail: AGY_COMMAND });
  await postPrompt({ session: other.id, agent: "agy", tool: "run_command", detail: "ls" });
  await postPrompt({ session: answered.id, agent: "agy", tool: "run_command", detail: AGY_COMMAND });
  await sleep(AGENT_PROMPT_CANDIDATE_MS + 150);
  for (const t of [same, other, answered]) t.pty.emit(osc("state=blocked:kind=permission"));
  answered.pty.emit(osc("state=working")); // respondeu no terminal antes de o cartão abrir
  await sleep(200);
  for (const t of [same, other, answered]) t.pty.emit(AGY_QUESTION);

  await same.waitFor((m) => card(m) !== undefined, "cartão");
  assert.equal(card(same.msgs)!.detail, AGY_COMMAND);
  same.ws.send(JSON.stringify({ t: "d", id: card(same.msgs)!.id, decision: "allow" }));
  await same.waitFor((m) => m.some((x) => x.t === "ad" && x.r === "allow"));
  assert.deepEqual(typed(same.pty), ["1"]);

  await other.waitFor((m) => m.some((x) => x.t === "n" && x.kind === "waiting" && x.agent === "agy"), "aviso sem botões");
  assert.equal(card(other.msgs), undefined, "a tela pergunta por outro comando");
  assert.equal(card(answered.msgs), undefined, "já respondida");
  for (const t of [same, other, answered]) t.ws.close();
});

test("agy: a espera de uma pergunta não abre cartão na pergunta seguinte, nem depois de uma tecla sua", async () => {
  const [next, typedHere] = [await openTab(), await openTab()];
  for (const t of [next, typedHere]) await postPrompt({ session: t.id, agent: "agy", tool: "run_command", detail: AGY_COMMAND });
  await sleep(AGENT_PROMPT_CANDIDATE_MS + 150);
  for (const t of [next, typedHere]) t.pty.emit(osc("state=blocked:kind=permission"));
  // Respondeu a primeira e o agy já pergunta outra coisa, tudo antes da próxima conferência.
  next.pty.emit(AGY_QUESTION + osc("state=working") + osc("state=blocked:kind=permission"));
  typedHere.ws.send(JSON.stringify({ t: "i", d: "3" }));
  for (let i = 0; i < 40 && !typedHere.pty.written.includes("3"); i++) await sleep(10);
  assert.ok(typedHere.pty.written.includes("3"));
  typedHere.pty.emit(AGY_QUESTION);
  await sleep(AGENT_PROMPT_SCREEN_MS + 300);
  for (const t of [next, typedHere]) { assert.equal(card(t.msgs), undefined); t.ws.close(); }
  assert.deepEqual(typed(next.pty), []);
});

test("Gemini: aviso do hook abre o cartão na hora, sem 'Permitir'; allow é recusado e Negar digita Esc", async () => {
  const a = await openTab();
  pushes.length = 0;
  const r = await postPrompt({ session: a.id, agent: "gemini", tool: "shell", detail: "rm -rf build" });
  assert.deepEqual(await r.json(), { shown: true });
  await a.waitFor((m) => card(m) !== undefined);
  const c = card(a.msgs)!;
  assert.equal(c.noAllow, true);
  assert.equal(c.agent, "gemini");
  assert.deepEqual(await (await postPrompt({ session: a.id, agent: "gemini", tool: "shell" })).json(), { shown: false }, "um cartão por vez");
  await a.waitFor(() => pushes.includes("gemini|permission"));
  a.ws.send(JSON.stringify({ t: "d", id: c.id, decision: "allow" }));
  await a.waitFor((m) => m.some((x) => x.t === "ad" && x.r === "invalid"));
  assert.deepEqual(typed(a.pty), [], "allow não digita nada");
  a.ws.send(JSON.stringify({ t: "d", id: c.id, decision: "deny" }));
  await a.waitFor((m) => m.some((x) => x.t === "ad" && x.id === c.id && x.r === "deny"));
  assert.deepEqual(typed(a.pty), ["\x1b"]);
  a.ws.close();
});
