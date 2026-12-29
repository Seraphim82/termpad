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
import { startCard, startKey } from "../public/start.js";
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
  assert.deepEqual(await (await get(`/api/start?session=${id}`)).json(), { agents: [{ id: "codex", model: "m" }], folder: "~/proj" });
  assert.deepEqual(await (await get("/api/start?session=nada")).json(), { agents: [{ id: "codex", model: "m" }], folder: null });
});

test("GET /api/start sem a função dá 503 e falha interna dá 500", async () => {
  assert.equal((await (await serve()).get("/api/start")).status, 503);
  assert.equal((await (await serve(async () => { throw new Error("x"); })).get("/api/start")).status, 500);
});
