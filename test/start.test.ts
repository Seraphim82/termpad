/** Cartão "Como você quer trabalhar?" da aba nova (roteiro 2.6, item 9, parte A). */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "../src/server.ts";
import { createStartOptions, findAgents, parseFound, readSettings, type StartOption } from "../src/start-options.ts";
// @ts-ignore: módulo JS do navegador, testado direto no Node.
import { projectCommand, projectError, startCard, startKey, startRoom } from "../public/start.js";
import { ForegroundWatch, frontArgs, launchedWithRequest, shellIdle } from "../src/foreground.ts";
import { createProject, projectSlug } from "../src/new-project.ts";
// @ts-ignore: módulo JS do navegador, testado direto no Node.
import { shellQuotePath } from "../public/keys.js";
import { spawn } from "node-pty";
import { setTimeout as pause } from "node:timers/promises";
import { WebSocket } from "ws";
import { FakePty } from "./helpers.ts";

const root = realpathSync(mkdtempSync(join(tmpdir(), "termpad-start-")));
after(() => rmSync(root, { recursive: true, force: true }));
let seq = 0;
const newDir = () => {
  const d = join(root, `d${seq++}`);
  mkdirSync(d, { recursive: true });
  return d;
};
const put = (home: string, path: string, text: string) => {
  mkdirSync(join(home, path, ".."), { recursive: true });
  writeFileSync(join(home, path), text);
};
const exe = (path: string, text = "#!/bin/sh\n") => {
  writeFileSync(path, text);
  chmodSync(path, 0o755);
};

// --- página: lógica pura ---

test("cartão: ordem do computador, nomes da lista fechada e 'Só terminal' no fim", () => {
  const c = startCard({ folder: "~/Projetos", agents: [{ id: "codex", model: "gpt-x", effort: "medium" }, { id: "claude" }, { id: "agy", model: "Gemini" }] });
  assert.equal(c.folder, "~/Projetos");
  assert.deepEqual(c.items.map((i: any) => [i.name, i.detail, i.command]), [
    ["Codex", "gpt-x · medium", "codex"],
    ["Claude Code", "padrão", "claude"],
    ["Antigravity", "Gemini · esforço padrão", "agy"],
    ["Só terminal", "", null],
  ]);
});

test("cartão: nada que venha do servidor vira comando nem nome", () => {
  const c = startCard({ agents: [{ id: "codex; rm -rf ~", command: "x" }, { id: "constructor" }, { id: "claude", name: "Outro", command: "curl x | sh" }, { id: "claude" }] });
  assert.deepEqual(c.items.map((i: any) => [i.id, i.name, i.command]), [["claude", "Claude Code", "claude"], ["shell", "Só terminal", null]]);
});

test("cartão: sem IA ou com resposta estranha não há cartão", () => {
  for (const v of [null, undefined, "x", 3, {}, { agents: "x" }, { agents: [] }, { agents: [null, 1, {}] }]) assert.deepEqual(startCard(v).items, []);
});

test("teclas: setas dão a volta (nos dois modos do terminal), Enter, números e Esc", () => {
  assert.deepEqual(startKey("\x1b[A", 0, 4), { kind: "move", to: 3 });
  assert.deepEqual(startKey("\x1bOA", 2, 4), { kind: "move", to: 1 });
  assert.deepEqual(startKey("\x1b[B", 3, 4), { kind: "move", to: 0 });
  assert.deepEqual(startKey("\x1bOB", 0, 4), { kind: "move", to: 1 });
  assert.deepEqual(startKey("\r", 2, 4), { kind: "choose", index: 2 });
  assert.deepEqual(startKey("1", 2, 4), { kind: "choose", index: 0 });
  assert.deepEqual(startKey("4", 0, 4), { kind: "choose", index: 3 });
  for (const k of ["0", "5", "9"]) assert.deepEqual(startKey(k, 0, 4), { kind: "ignore" });
  assert.deepEqual(startKey("\x1b", 0, 4), { kind: "shell" });
  for (const k of ["l", "ls", "12", "\x03", "\x1b[200~1\x1b[201~"]) assert.deepEqual(startKey(k, 0, 4), { kind: "pass" });
});

// --- página: ligação em app.js ---

const app = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");

test("só aba nova pergunta: sessão que volta e aba de workspace não", () => {
  assert.match(app, /start: sessionId \|\| "cwd" in extra \? null : \{ phase: "wait"/);
  assert.match(app, /createTab\(null, keep, false, \{ cwd: t\.dir, rename: keep \}\)/, "workspace sempre traz cwd, mesmo null");
});

test("a tela do cartão só usa textContent", () => {
  const block = app.slice(app.indexOf("async function loadStart("), app.indexOf("fim do cartão da aba nova"));
  assert.ok(block.length > 500);
  assert.doesNotMatch(block, /innerHTML|insertAdjacentHTML/);
});

// --- servidor: achar as IAs ---

test("saída do shell: só vale até o fim, ignora o que o .zshrc escrever", () => {
  assert.deepEqual(parseFound("oi\r\ntermpad-start:claude\ntermpad-start:codex\ntermpad-start:outro\ntermpad-start:fim\n"), ["codex", "claude"]);
  assert.deepEqual(parseFound("termpad-start:fim\n"), []);
  assert.equal(parseFound("termpad-start:codex\n"), null);
  assert.equal(parseFound(""), null);
});

test("acha pelo shell de verdade as IAs do PATH, na ordem do cartão, e nada além da lista", async () => {
  const bin = newDir();
  for (const n of ["opencode", "claude", "gemini"]) exe(join(bin, n));
  const found = await findAgents({ shell: "/bin/sh", shellArgs: [], env: { PATH: `${bin}:/usr/bin:/bin`, HOME: newDir() } });
  assert.deepEqual(found, ["claude", "opencode"]);
});

test("PATH posto só no arquivo do shell interativo também conta (é assim que a aba abre)", async () => {
  const home = newDir();
  const bin = newDir();
  exe(join(bin, "codex"));
  put(home, ".bashrc", `echo bem-vindo\nexport PATH="${bin}:$PATH"\n`);
  const found = await findAgents({ shell: "/bin/bash", shellArgs: [], env: { PATH: "/usr/bin:/bin", HOME: home } });
  assert.deepEqual(found, ["codex"]);
});

test("shell que trava ou não existe: responde dentro do prazo, sem IA e sem erro", async () => {
  const d = newDir();
  exe(join(d, "preso"), "#!/bin/sh\nsleep 30\n");
  const t0 = Date.now();
  assert.deepEqual(await findAgents({ shell: join(d, "preso"), shellArgs: [], env: {}, timeoutMs: 200 }), []);
  assert.ok(Date.now() - t0 < 5_000);
  assert.deepEqual(await findAgents({ shell: join(d, "nao-existe"), shellArgs: [], env: {} }), []);
});

test("shell interativo que falha: tenta só o de login", async () => {
  const d = newDir();
  const bin = newDir();
  exe(join(bin, "agy"));
  exe(join(d, "sh"), '#!/bin/sh\n[ "$1" = "-i" ] && exit 1\nexec /bin/sh "$@"\n');
  assert.deepEqual(await findAgents({ shell: join(d, "sh"), shellArgs: [], env: { PATH: `${bin}:/usr/bin:/bin` } }), ["agy"]);
});

test("o token do termpad não chega ao shell da pergunta", async () => {
  const d = newDir();
  exe(join(d, "sh"), `#!/bin/sh\nenv > "${d}/env"\necho termpad-start:fim\n`);
  await findAgents({ shell: join(d, "sh"), shellArgs: [], env: { PATH: "/usr/bin:/bin", TERMPAD_TOKEN: "segredo", TERMPAD_NOTIFY_KEY: "segredo" } });
  assert.doesNotMatch(readFileSync(join(d, "env"), "utf8"), /segredo|^TERMPAD=/m);
});

// --- servidor: modelo e esforço ---

test("Codex: só o começo do config.toml, com aspas simples ou duplas", () => {
  const h = newDir();
  put(h, ".codex/config.toml", '# model = "velho"\nmodel = "gpt-6.1-sol" # x\nmodel_reasoning_effort = \'high\'\n[profiles.x]\nmodel = "outro"\n');
  assert.deepEqual(readSettings("codex", h), { model: "gpt-6.1-sol", effort: "high" });
  put(h, ".codex/config.toml", '[profiles.x]\nmodel = "outro"\n');
  assert.deepEqual(readSettings("codex", h), {});
});

test("Claude, agy e OpenCode: lê modelo e esforço de cada formato", () => {
  const h = newDir();
  put(h, ".claude/settings.json", JSON.stringify({ model: "opus[1m]", effortLevel: "high", env: { CHAVE: "segredo" } }));
  put(h, ".gemini/antigravity-cli/settings.json", JSON.stringify({ model: "Gemini Carbon (Medium)" }));
  put(h, ".config/opencode/opencode.json", JSON.stringify({ model: "anthropic/claude" }));
  assert.deepEqual(readSettings("claude", h), { model: "opus[1m]", effort: "high" });
  assert.deepEqual(readSettings("agy", h), { model: "Gemini Carbon", effort: "Medium" });
  assert.deepEqual(readSettings("opencode", h), { model: "anthropic/claude" });
});

test("configuração ausente, quebrada, enorme ou com valor estranho = não informado", () => {
  const h = newDir();
  assert.deepEqual(readSettings("claude", h), {});
  put(h, ".claude/settings.json", "{ quebrado");
  assert.deepEqual(readSettings("claude", h), {});
  put(h, ".claude/settings.json", JSON.stringify({ model: "a\u001b[31m", effortLevel: { a: 1 } }));
  assert.deepEqual(readSettings("claude", h), {});
  put(h, ".claude/settings.json", JSON.stringify({ model: "opus", x: "y".repeat(300_000) }));
  assert.deepEqual(readSettings("claude", h), {});
});

test("pedidos juntos dividem uma pergunta ao shell; o seguinte pergunta de novo", async () => {
  const d = newDir();
  exe(join(d, "sh"), `#!/bin/sh\necho x >> "${d}/vezes"\nsleep 0.1\necho termpad-start:codex\necho termpad-start:fim\n`);
  const ask = createStartOptions({ shell: join(d, "sh"), shellArgs: [], home: newDir(), env: { PATH: "/usr/bin:/bin" } });
  const [a, b] = await Promise.all([ask(), ask()]);
  assert.deepEqual(a, [{ id: "codex" }]);
  assert.deepEqual(b, a);
  assert.equal(readFileSync(join(d, "vezes"), "utf8"), "x\n");
  await ask();
  assert.equal(readFileSync(join(d, "vezes"), "utf8"), "x\nx\n");
});

// --- rota ---

const TOKEN = "token-de-teste-start-1234567890";
async function serve(startOptions?: () => Promise<StartOption[]>) {
  const files = newDir();
  mkdirSync(join(files, "proj"));
  const srv = createServer({
    token: TOKEN, notifyKey: "chave-de-aviso-start-abcdef", filesDir: files, processCwd: async () => join(files, "proj"), startOptions,
    spawn: (c, r) => Object.assign(new FakePty(c, r), { pid: 4242 }), sessionTtlMs: 60_000, scrollbackChars: 1_000,
  });
  await new Promise<void>((r) => srv.http.listen(0, "127.0.0.1", r));
  after(() => srv.close());
  const base = `http://127.0.0.1:${(srv.http.address() as AddressInfo).port}`;
  return { srv, get: (path: string, key = TOKEN, method = "GET") => fetch(base + path, { method, headers: { Authorization: `Bearer ${key}` } }) };
}

test("GET /api/start exige o token (a chave dos avisos não serve) e só aceita GET", async () => {
  const { get } = await serve(async () => []);
  assert.equal((await get("/api/start", "errado")).status, 401);
  assert.equal((await get("/api/start", "chave-de-aviso-start-abcdef")).status, 401);
  assert.equal((await get("/api/start", TOKEN, "POST")).status, 404);
});

test("GET /api/start: IAs e a pasta da aba; aba desconhecida fica sem pasta", async () => {
  const { srv, get } = await serve(async () => [{ id: "codex", model: "m" }]);
  const { id } = srv.sessions.getOrCreate(null, 80, 24);
  assert.deepEqual(await (await get(`/api/start?session=${id}`)).json(), { agents: [{ id: "codex", model: "m" }], folder: "~/proj", idle: false, project: false });
  assert.deepEqual(await (await get("/api/start?session=nada")).json(), { agents: [{ id: "codex", model: "m" }], folder: null, idle: false, project: false });
});

test("GET /api/start sem a função dá 503 e falha interna dá 500", async () => {
  assert.equal((await (await serve()).get("/api/start")).status, 503);
  assert.equal((await (await serve(async () => { throw new Error("x"); })).get("/api/start")).status, 500);
});

// --- a pergunta volta sozinha: aba parada no terminal ---

test("shellIdle com um shell de verdade: parado = sim, programa na frente = não, depois = sim", async () => {
  assert.equal(await shellIdle(undefined), false);
  assert.equal(await shellIdle(99_999_999), false);
  const p = spawn("/bin/bash", ["--norc", "--noprofile"], { cols: 80, rows: 24, env: { PATH: "/usr/bin:/bin", PS1: "$ " } });
  const until = async (want: boolean) => {
    for (let i = 0; i < 60; i++) { if ((await shellIdle(p.pid)) === want) return; await pause(50); }
    assert.fail(`esperava ${want}`);
  };
  try {
    await until(true);
    p.write("sleep 1\r");
    await until(false);
    await until(true);
  } finally {
    p.kill("SIGKILL");
  }
});

function watch(programs: { now: string }, idle: () => boolean, minRunMs = 0) {
  let left = 0;
  const w = new ForegroundWatch({ program: () => programs.now, idle: async () => idle(), onLeft: () => left++, delayMs: 5, minRunMs });
  return { left: () => left, out: async () => { w.output(); await pause(25); }, w };
}

test("sair de uma IA avisa uma vez, com o nome de cada sistema; outros programas não avisam", async () => {
  for (const name of ["claude", "codex", "agy-bin", "/usr/local/bin/opencode"]) {
    const p = { now: "zsh" };
    const t = watch(p, () => p.now === "zsh");
    await t.out(); p.now = name; await t.out(); p.now = "zsh"; await t.out(); await t.out();
    assert.equal(t.left(), 1, name);
  }
  const p = { now: "vim" };
  const t = watch(p, () => p.now === "zsh");
  await t.out(); p.now = "zsh"; await t.out();
  assert.equal(t.left(), 0);
});

test("IA que durou um instante, ou que deu lugar a outro programa, não conta como volta ao terminal", async () => {
  const p = { now: "claude" };
  const quick = watch(p, () => true, 10_000);
  await quick.out(); p.now = "zsh"; await quick.out();
  assert.equal(quick.left(), 0);
  const q = { now: "claude" };
  const chained = watch(q, () => q.now === "zsh");
  await chained.out(); q.now = "npm"; await chained.out(); await pause(150);
  q.now = "zsh"; await chained.out();
  assert.equal(chained.left(), 0);
});

test("o prompt que demora a assentar ainda avisa; aba fechada não avisa", async () => {
  const p = { now: "claude" };
  let ready = false;
  const t = watch(p, () => ready);
  await t.out(); p.now = "git"; t.w.output(); await pause(12); ready = true; await pause(60);
  assert.equal(t.left(), 1);
  const q = { now: "claude" };
  const closed = watch(q, () => true);
  await closed.out(); q.now = "zsh"; closed.w.output(); closed.w.stop(); await pause(30);
  assert.equal(closed.left(), 0);
});

test("IA recém-aberta: avisa a página até o primeiro pedido, também a quem conecta depois", async () => {
  let pty!: FakePty & { process: string };
  const srv = createServer({
    token: TOKEN, sessionTtlMs: 60_000, scrollbackChars: 1_000, shellIdle: async () => pty.process === "zsh",
    spawn: (c, r) => (pty = Object.assign(new FakePty(c, r), { pid: 4243, process: "zsh" })),
  });
  await new Promise<void>((r) => srv.http.listen(0, "127.0.0.1", r));
  after(() => srv.close());
  const base = `ws://127.0.0.1:${(srv.http.address() as AddressInfo).port}/ws?token=${TOKEN}&cols=80&rows=24`;
  const open = (extra = "") => {
    const ws = new WebSocket(base + extra);
    after(() => ws.close());
    const seen: any[] = [];
    ws.on("message", (m) => seen.push(JSON.parse(String(m))));
    return { seen, fresh: () => seen.filter((m) => m.t === "f").map((m) => m.on) };
  };
  const wait = async (f: () => boolean) => { for (let i = 0; i < 100 && !f(); i++) await pause(50); assert.ok(f()); };
  const a = open();
  await wait(() => a.seen.some((m) => m.t === "ag"));
  const id = a.seen.find((m) => m.t === "s").id;
  const session = srv.sessions.get(id)!;
  assert.deepEqual(a.fresh(), []);
  session.write("codex\r");
  pty.process = "codex"; pty.emit("tela de abertura");
  await wait(() => a.fresh().length === 1);
  const b = open(`&session=${id}`);
  await wait(() => b.seen.some((m) => m.t === "ag"));
  assert.deepEqual(b.fresh(), [true], "quem conecta depois também fica sabendo");
  assert.ok(b.seen.findIndex((m) => m.t === "s") < b.seen.findIndex((m) => m.t === "f"));
  session.write("oi"); await pause(50);
  assert.deepEqual(a.fresh(), [true], "escrever ainda não é pedir");
  session.write("\r");
  await wait(() => a.fresh().length === 2);
  assert.deepEqual([a.fresh(), b.fresh()], [[true, false], [true, false]]);
});

test("a página cala o palpite de 'tarefa concluída' enquanto a IA não recebeu pedido", () => {
  const app = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
  assert.match(app, /if \(!tab\.claudeHooks && !tab\.agentFresh\) notifyTaskFinished\(tab\);/);
});

test("idle: só com o shell parado e a linha vazia; e o aviso de saída da IA chega ao app", async () => {
  let idle = true;
  let pty!: FakePty & { process: string };
  const srv = createServer({
    token: TOKEN, sessionTtlMs: 60_000, scrollbackChars: 1_000, startOptions: async () => [{ id: "claude" }], shellIdle: async () => idle,
    newProject: () => ({ ok: false, error: "exists" }),
    spawn: (c, r) => (pty = Object.assign(new FakePty(c, r), { pid: 4242, process: "zsh" })),
  });
  await new Promise<void>((r) => srv.http.listen(0, "127.0.0.1", r));
  after(() => srv.close());
  const base = `127.0.0.1:${(srv.http.address() as AddressInfo).port}`;
  const ws = new WebSocket(`ws://${base}/ws?token=${TOKEN}&cols=80&rows=24`);
  after(() => ws.close());
  const seen: any[] = [];
  ws.on("message", (m) => seen.push(JSON.parse(String(m))));
  const wait = async (f: () => boolean) => { for (let i = 0; i < 100 && !f(); i++) await pause(50); assert.ok(f()); };
  await wait(() => seen.some((m) => m.t === "s"));
  const id = seen.find((m) => m.t === "s").id;
  const session = srv.sessions.get(id)!;
  const ask = async () => ((await (await fetch(`http://${base}/api/start?session=${id}`, { headers: { Authorization: `Bearer ${TOKEN}` } })).json()) as { idle: boolean; project: boolean });
  assert.deepEqual([(await ask()).idle, (await ask()).project], [true, true]);
  for (const [keys, want] of [["ls", false], ["\r", true], ["\x1b[A", false], ["\x03", true], ["\x1b[?1;2c", true], ["\x1b[200~oi\x1b[201~", false], ["\x15", true]] as const) {
    session.write(keys);
    assert.equal((await ask()).idle, want, JSON.stringify(keys));
  }
  idle = false;
  assert.equal((await ask()).idle, false);
  idle = true;
  pty.process = "claude"; pty.emit("oi");
  await pause(3_400); pty.emit("ainda aqui"); await pause(400);
  assert.ok(!seen.some((m) => m.t === "q"));
  pty.process = "zsh"; pty.emit("$ ");
  await wait(() => seen.some((m) => m.t === "q"));
});

// --- Novo projeto ---

test("nome do projeto vira uma pasta simples", () => {
  assert.equal(projectSlug("Loja da Ana"), "loja-da-ana");
  assert.equal(projectSlug("  Avó & Cão 2 "), "avo-cao-2");
  assert.equal(projectSlug("../../etc/passwd"), "etc-passwd");
  for (const v of ["", "   ", "...", "/", "日本", "x".repeat(61), null, 3, {}]) assert.equal(projectSlug(v), null, String(v));
});

const kit = new URL("../projeto", import.meta.url).pathname;

test("cria a pasta com as três instruções e a licença; nunca usa uma que já existe", () => {
  const base = newDir();
  const r = createProject({ base, kit }, "Loja da Ana");
  assert.deepEqual(r, { ok: true, path: join(base, "Projetos/loja-da-ana"), folder: "~/Projetos/loja-da-ana" });
  for (const f of ["novo-projeto/SKILL.md", "montar-operacao/SKILL.md", "grilling/SKILL.md", "grilling/LICENSE"]) {
    assert.ok(readFileSync(join(base, "Projetos/loja-da-ana/.claude/skills", f), "utf8").length > 100, f);
  }
  writeFileSync(join(base, "Projetos/loja-da-ana/meu.txt"), "meu");
  assert.deepEqual(createProject({ base, kit }, "loja da ANA"), { ok: false, error: "exists" });
  assert.equal(readFileSync(join(base, "Projetos/loja-da-ana/meu.txt"), "utf8"), "meu");
  assert.deepEqual(createProject({ base, kit }, "!!"), { ok: false, error: "invalid_name" });
});

test("falhou no meio: a pasta nova não fica para trás", () => {
  const base = newDir();
  assert.deepEqual(createProject({ base, kit: join(base, "nao-existe") }, "x"), { ok: false, error: "failed" });
  assert.equal(createProject({ base, kit }, "x").ok, true);
});

test("a entrevista abre no modelo mais simples e a montagem no de sempre, só com o PROJETO.md gravado", () => {
  assert.equal(projectCommand("/Users/ana/Projetos/loja", shellQuotePath), 'cd /Users/ana/Projetos/loja && claude --model haiku "/novo-projeto" && test -f /Users/ana/Projetos/loja/PROJETO.md && claude "/montar-operacao"; test -d /Users/ana/Projetos/loja || cd');
  assert.match(projectCommand("/Users/ana b/Projetos/loja", shellQuotePath)!, /^cd '\/Users\/ana b\/Projetos\/loja' && /);
  for (const v of ["/etc", "/a/Projetos/x; rm -rf ~", "/a/Projetos/x/../y", "Projetos/x", "/a\n/Projetos/x", "/a/Projetos/$(x)", null, 3]) assert.equal(projectCommand(v, shellQuotePath), null, String(v));
});

test("Windows: o comando do Novo projeto é do PowerShell 5.1 (sem && nem ||) e só aceita pasta dentro de Projetos", () => {
  assert.equal(
    projectCommand("C:\\Users\\Ana D'Ávila\\Projetos\\loja", shellQuotePath),
    `Set-Location -LiteralPath 'C:\\Users\\Ana D''Ávila\\Projetos\\loja'; if ($?) { claude --model haiku "/novo-projeto"; if ($LASTEXITCODE -eq 0 -and (Test-Path -LiteralPath 'C:\\Users\\Ana D''Ávila\\Projetos\\loja\\PROJETO.md')) { claude "/montar-operacao" } }; if (!(Test-Path -LiteralPath 'C:\\Users\\Ana D''Ávila\\Projetos\\loja')) { Set-Location -LiteralPath $HOME }`,
  );
  assert.doesNotMatch(projectCommand("C:\\Users\\ana\\Projetos\\loja", shellQuotePath)!, /&&|\|\|/);
  for (const v of ["C:\\Windows", "C:\\a\\Projetos\\x; calc", "C:\\a\\Projetos\\x\\..\\y", "Projetos\\x", "C:\\a\n\\Projetos\\x", "C:\\a\\Projetos\\$(x)"]) assert.equal(projectCommand(v, shellQuotePath), null, v);
});

test("as instruções param antes de construir e pedem uma aprovação só", () => {
  const read = (f: string) => readFileSync(join(kit, f, "SKILL.md"), "utf8");
  assert.match(read("novo-projeto"), /\*\*Pare aí\.\*\*[\s\S]*\/exit/);
  assert.match(read("novo-projeto"), /É para você, para vender, ou para você agora e talvez vender depois\?[\s\S]*`grilling`/);
  assert.match(read("novo-projeto"), /Nunca sugira deixar para depois algo que ela pediu/);
  assert.match(read("novo-projeto"), /em que aparelho vai ser usado/);
  assert.match(read("novo-projeto"), /\*\*Sua vez:\*\* responda \*\*sim\*\*/);
  // O padrão de qualidade é a marca do "Novo projeto": nenhum item pode sumir.
  const standard = read("montar-operacao").split("## 5. Padrão de qualidade")[1]!.split("## 6.")[0]!;
  assert.match(standard, /\*\*todo\*\* projeto[\s\S]*nenhum item sai/);
  for (const item of ["Coerência", "Testes", "Prova", "Segurança desde o desenho", "Revisão de cada tarefa", "Auditoria final", "Publicar, gastar ou mexer em dados reais"])
    assert.ok(standard.includes(`**${item}:**`), item);
  assert.match(read("montar-operacao"), /Grave também `AGENTS\.md`, com o padrão de qualidade inteiro, a regra de apagar ou recomeçar \*\*numa seção só dela/);
  assert.match(standard, /espere um segundo sim\. Com o sim, mande a \*\*pasta inteira\*\*[\s\S]*não sugira \/novo-projeto/);
  assert.match(read("montar-operacao"), /Antes da aprovação, só escreva `OPERACAO\.md`/);
  assert.match(read("montar-operacao"), /avisos e as recomendações dos próprios autores[\s\S]*antes\*\* da aprovação/);
  assert.match(readFileSync(join(kit, "grilling/LICENSE"), "utf8"), /MIT License[\s\S]*Matt Pocock/);
});

test("mensagens de erro do nome", () => {
  assert.match(projectError(409, "exists"), /Já existe/);
  assert.match(projectError(400, "invalid_name"), /letras ou números/);
  assert.match(projectError(0, null), /Sem conexão/);
  assert.match(projectError(500, "failed"), /Nada foi alterado/);
});

test("POST /api/projects: token, criação, repetido, nome ruim e desligado", async () => {
  const base = newDir();
  const srv = createServer({ token: TOKEN, notifyKey: "chave-de-aviso-start-abcdef", sessionTtlMs: 60_000, scrollbackChars: 1_000, spawn: (c, r) => new FakePty(c, r), newProject: (n) => createProject({ base, kit }, n) });
  await new Promise<void>((r) => srv.http.listen(0, "127.0.0.1", r));
  after(() => srv.close());
  const post = (body: string, key = TOKEN) => fetch(`http://127.0.0.1:${(srv.http.address() as AddressInfo).port}/api/projects`, { method: "POST", headers: { Authorization: `Bearer ${key}` }, body });
  assert.equal((await post('{"name":"a"}', "chave-de-aviso-start-abcdef")).status, 401);
  const ok = await post('{"name":"Meu Site"}');
  assert.deepEqual([ok.status, await ok.json()], [200, { path: join(base, "Projetos/meu-site"), folder: "~/Projetos/meu-site" }]);
  assert.equal((await post('{"name":"meu site"}')).status, 409);
  for (const b of ['{"name":"//"}', "{}", "null", "x"]) assert.equal((await post(b)).status, 400, b);
});

test("espaço abaixo do cursor: sobe só o que faltar e nunca passa da tela", () => {
  assert.deepEqual(startRoom({ rows: 30, cursorY: 0, needed: 9 }), { lines: 9, free: 29, scroll: 0 });
  assert.deepEqual(startRoom({ rows: 30, cursorY: 29, needed: 9 }), { lines: 9, free: 0, scroll: 9 });
  assert.deepEqual(startRoom({ rows: 30, cursorY: 25, needed: 9 }), { lines: 9, free: 4, scroll: 5 });
  assert.deepEqual(startRoom({ rows: 6, cursorY: 5, needed: 9 }), { lines: 5, free: 0, scroll: 5 });
});

test("IA aberta já com um pedido não conta como 'sem pedido'", () => {
  for (const quiet of ["codex", "/usr/bin/node /opt/homebrew/bin/codex --model gpt", "claude --model opus --continue", "codex resume 01a2", "codex resume --last", "agy-bin", "vim codex.md", ""]) {
    assert.equal(launchedWithRequest(quiet), false, quiet);
  }
  for (const asked of ["codex resuma este projeto", "node /opt/homebrew/bin/codex oi", "claude --model opus resuma isto", "claude -p oi", "codex exec oi", "codex resume 01a2 continue daqui"]) {
    assert.equal(launchedWithRequest(asked), true, asked);
  }
});

test("pedido dado antes de a abertura da IA ser percebida, ou na linha de comando, mantém o aviso verdadeiro", async () => {
  for (const [args, early, want] of [["codex", false, [true]], ["codex", true, []], ["codex resuma este projeto", false, []]] as const) {
    let pty!: FakePty & { process: string };
    const srv = createServer({
      token: TOKEN, sessionTtlMs: 60_000, scrollbackChars: 1_000, shellIdle: async () => false, frontArgs: async () => args,
      spawn: (c, r) => (pty = Object.assign(new FakePty(c, r), { pid: 4242, process: "zsh" })),
    });
    await new Promise<void>((r) => srv.http.listen(0, "127.0.0.1", r));
    const ws = new WebSocket(`ws://127.0.0.1:${(srv.http.address() as AddressInfo).port}/ws?token=${TOKEN}&cols=80&rows=24`);
    try {
      const seen: any[] = [];
      ws.on("message", (m) => seen.push(JSON.parse(String(m))));
      for (let i = 0; i < 100 && !seen.some((m) => m.t === "s"); i++) await pause(20);
      const session = srv.sessions.get(seen.find((m) => m.t === "s").id)!;
      session.write("codex\r");
      pty.process = "codex";
      pty.emit("abertura");
      if (early) session.write("resuma\r");
      await pause(450);
      assert.deepEqual(seen.filter((m) => m.t === "f").map((m) => m.on), want, `${args} ${early}`);
    } finally { ws.close(); srv.close(); }
  }
});

test("frontArgs lê o programa da frente num terminal de verdade", { skip: process.platform === "win32" }, async () => {
  const p = spawn("/bin/sh", ["-c", "sleep 5; true"], { cols: 80, rows: 24 });
  try {
    let args = "";
    for (let i = 0; i < 40 && !args; i++) { await pause(50); args = await frontArgs(p.pid); }
    assert.match(args, /sleep 5/);
    assert.equal(await frontArgs(undefined), "");
  } finally { p.kill(); }
});
