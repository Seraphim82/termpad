/** Item 13 do roteiro: mini-diff no cartão de aprovação (hook, servidor e app). */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer as createHttpServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocket } from "ws";
import {
  type ApprovalDiff,
  buildApprovalDiff,
  checkUncommitted,
  diffLines,
  hasUncommittedChanges,
  MAX_APPROVAL_DIFF_CHARS,
  MAX_APPROVAL_DIFF_LINE_CHARS,
  MAX_APPROVAL_DIFF_LINES,
  parseApprovalDiff,
  parseCodexPatch,
} from "../src/approval-diff.ts";
import { parseApprovalRequest } from "../src/approvals.ts";
import { createServer } from "../src/server.ts";
import { FakePty } from "./helpers.ts";
// @ts-ignore: módulo JS do navegador, testado direto no Node.
import * as keys from "../public/keys.js";

const SESSION = "1b4e28ba-2fa1-4d3b-9c3a-0123456789ab";
const HOOK = fileURLToPath(new URL("../src/claude-hook.ts", import.meta.url));
const dir = realpathSync(mkdtempSync(join(tmpdir(), "termpad-diff-")));
const home = join(dir, "home");
mkdirSync(home);
after(() => rmSync(dir, { recursive: true, force: true }));
const file = (name: string, text: string | Buffer) => {
  const p = join(home, name);
  writeFileSync(p, text);
  return p;
};
const build = (tool: string, input: unknown) => buildApprovalDiff(tool, input, home, home)!;
const show = (d: ApprovalDiff) => d.lines.map(([k, n, t]) => `${k}${n || ""}|${t}`);

// ---------------------------------------------------------------- montar o diff

test("Edit: pedaço de linha vira a linha inteira, com número e contexto", () => {
  const p = file("a.txt", "um\ndois e meio\ntres\n");
  const b = build("Edit", { file_path: p, old_string: "dois", new_string: "DOIS", replace_all: false });
  assert.equal(b.detail, p);
  assert.deepEqual(show(b.diff), [" 1|um", "-2|dois e meio", "+2|DOIS e meio", " 3|tres"]);
  assert.deepEqual([b.diff.add, b.diff.del, b.diff.total, b.diff.notes], [1, 1, 4, []]);
});

test("Edit: replace_all troca todas; cifrão no texto novo é literal; repetido sem replace_all = fragmento", () => {
  const p = file("r.txt", "x\ny\nx\n");
  assert.deepEqual(show(build("Edit", { file_path: p, old_string: "x", new_string: "$&$1", replace_all: true }).diff), ["-1|x", "+1|$&$1", " 2|y", "-3|x", "+3|$&$1"]);
  const once = build("Edit", { file_path: p, old_string: "x", new_string: "z" }).diff;
  assert.deepEqual(once.notes, ["fragment"]);
  assert.deepEqual(show(once), ["-|x", "+|z"]);
  assert.deepEqual(show(build("Edit", { file_path: file("c.txt", "abc\n"), old_string: "b", new_string: "$'" }).diff), ["-1|abc", "+1|a$'c"]);
});

test("Edit: trecho que não está no arquivo e arquivo que não existe mostram só o pedido, com aviso", () => {
  const p = file("n.txt", "a\n");
  assert.deepEqual(build("Edit", { file_path: p, old_string: "q", new_string: "w" }).diff.notes, ["fragment"]);
  assert.deepEqual(build("Edit", { file_path: join(home, "nao-existe"), old_string: "q", new_string: "w" }).diff.notes, ["fragment"]);
  const novo = build("Edit", { file_path: join(home, "nao-existe"), old_string: "", new_string: "w\n" }).diff;
  assert.deepEqual([novo.notes, show(novo)], [["new"], ["+1|w"]]);
});

test("Write: arquivo novo, reescrita com trechos separados e conteúdo igual", () => {
  const novo = build("Write", { file_path: join(home, "b.txt"), content: "x\ny\n" }).diff;
  assert.deepEqual([show(novo), novo.notes], [["+1|x", "+2|y"], ["new"]]);
  const old = Array.from({ length: 20 }, (_, i) => `l${i + 1}`);
  const p = file("w.txt", `${old.join("\n")}\n`);
  const next = [...old];
  next[0] = "A";
  next.splice(19, 1);
  const d = build("Write", { file_path: p, content: `${next.join("\n")}\n` }).diff;
  assert.deepEqual(show(d), ["-1|l1", "+1|A", " 2|l2", " 3|l3", " 4|l4", "@|", " 17|l17", " 18|l18", " 19|l19", "-20|l20"]);
  assert.equal(d.total, 9, "o separador não conta");
  const same = build("Write", { file_path: p, content: `${old.join("\n")}\n` }).diff;
  assert.deepEqual([same.total, same.notes], [0, []]);
});

test("CRLF: Edit com LF acha o trecho; trocar CRLF por LF e tirar a última quebra avisam", () => {
  const p = file("crlf.txt", "um\r\ndois\r\n");
  assert.deepEqual(show(build("Edit", { file_path: p, old_string: "um\ndois", new_string: "um\nDOIS" }).diff), [" 1|um", "-2|dois", "+2|DOIS"]);
  const eol = build("Write", { file_path: p, content: "um\ndois\n" }).diff;
  assert.deepEqual([eol.total, eol.notes], [0, ["eol"]]);
  assert.deepEqual(build("Write", { file_path: file("fim.txt", "a\n"), content: "a" }).diff.notes, ["eol"]);
  const misto = build("Write", { file_path: file("misto.txt", "a\r\nb\n"), content: "a\nb\n" }).diff;
  assert.deepEqual(show(misto).slice(0, 2), ["-1|a␍", "+1|a"], "quebra misturada fica visível");
});

test("agy: edit_file (Target/Replacement) e write_file (Content)", () => {
  const p = file("agy.txt", "um\ndois\n");
  assert.deepEqual(show(build("edit_file", { Path: p, Target: "dois", Replacement: "DOIS" }).diff), [" 1|um", "-2|dois", "+2|DOIS"]);
  assert.deepEqual(build("write_file", { Path: join(home, "z"), Content: "x\n" }).diff.notes, ["new"]);
});

test("Codex: apply_patch com vários arquivos; caminho no lugar do patch cru", () => {
  const patch = ["*** Begin Patch", "*** Update File: src/a.ts", "@@ function x()", " ctx", "-velho", "+novo", "*** Add File: b.ts", "+oi", "*** Delete File: c.ts", "*** End Patch"].join("\n");
  const b = build("apply_patch", { command: patch });
  assert.equal(b.detail, "src/a.ts\nb.ts\nc.ts");
  assert.deepEqual(b.paths, ["src/a.ts", "b.ts", "c.ts"].map((f) => join(home, f)));
  assert.deepEqual(show(b.diff), ["f|altera: src/a.ts", "@|function x()", " |ctx", "-|velho", "+|novo", "f|cria: b.ts", "+|oi", "f|apaga: c.ts"]);
  assert.deepEqual([b.diff.add, b.diff.del], [2, 1]);
  assert.equal(parseCodexPatch("rm -rf /"), null);
  assert.equal(parseCodexPatch("*** Begin Patch\n*** Add File: a\n+x"), null, "patch sem fim");
  assert.deepEqual(build("apply_patch", { command: "outra coisa" }).diff.notes, ["unavailable"]);
});

test("arquivo protegido: nenhum conteúdo sai, nem por link, nem pelo patch do Codex", () => {
  const S = "SENHA=abc123";
  const env = file(".env", `${S}\n`);
  mkdirSync(join(home, ".ssh"));
  symlinkSync(env, join(home, "link.txt"));
  symlinkSync(join(home, ".ssh"), join(home, "pasta"));
  const cases = [
    build("Edit", { file_path: env, old_string: S, new_string: "SENHA=nova" }),
    build("Write", { file_path: join(home, "link.txt"), content: S }),
    build("Write", { file_path: join(home, "pasta", "config"), content: S }),
    build("Write", { file_path: join(home, ".ssh", "config"), content: S }),
    build("Write", { file_path: join(home, "id_rsa"), content: S }),
    build("apply_patch", { command: `*** Begin Patch\n*** Update File: ok.ts\n+x\n*** Update File: .env\n+${S}\n*** End Patch` }),
  ];
  for (const b of cases) {
    assert.deepEqual(b.diff, { lines: [], total: 0, add: 0, del: 0, notes: ["protected"] }, b.detail);
    assert.doesNotMatch(JSON.stringify(b), /SENHA/);
  }
});

test("limites: nada é cortado em silêncio", () => {
  const many = build("Write", { file_path: join(home, "m"), content: "linha\n".repeat(640) }).diff;
  assert.equal(many.lines.length, MAX_APPROVAL_DIFF_LINES);
  assert.equal(many.total, 640);
  assert.deepEqual(many.notes, ["new", "truncated"]);
  const wide = build("Write", { file_path: join(home, "m"), content: `${"x".repeat(5_000_000)}\n` }).diff;
  assert.equal(wide.lines[0]![2].length, MAX_APPROVAL_DIFF_LINE_CHARS);
  assert.ok(wide.notes.includes("truncated"));
  const chars = build("Write", { file_path: join(home, "m"), content: `${"y".repeat(390)}\n`.repeat(150) }).diff;
  assert.ok(chars.lines.reduce((n, l) => n + l[2].length, 0) <= MAX_APPROVAL_DIFF_CHARS);
  assert.ok(chars.notes.includes("truncated"));
  const ok = build("Write", { file_path: join(home, "m"), content: "z\n".repeat(200) }).diff;
  assert.deepEqual(ok.notes, ["new"], "exatamente no limite não é corte");
  // Emoji na borda do corte não vira meio caractere e o servidor aceita.
  const emoji = build("Write", { file_path: join(home, "m"), content: "🚀".repeat(300) }).diff;
  assert.ok(parseApprovalDiff(JSON.parse(JSON.stringify(emoji))));
});

test("texto traiçoeiro: controle e bidi aparecem; binário, pasta e entrada estranha não derrubam", () => {
  const d = build("Write", { file_path: join(home, "t"), content: "a\x1b[2J\u202Eb\n" }).diff;
  assert.deepEqual(show(d), ["+1|a␛[2J⟨U+202E⟩b"]);
  assert.deepEqual(build("Write", { file_path: file("bin", Buffer.from([0, 1, 2])), content: "x" }).diff.notes, ["binary"]);
  assert.deepEqual(build("Write", { file_path: home, content: "x" }).diff.notes, ["binary"]);
  for (const input of [null, 5, {}, { file_path: 3 }, { file_path: join(home, "a.txt") }]) {
    assert.deepEqual(build("Edit", input).diff.notes, ["unavailable"], JSON.stringify(input));
  }
  assert.deepEqual(build("NotebookEdit", { notebook_path: join(home, "n.ipynb"), new_source: "a\nb" }).diff.notes, ["partial"]);
  assert.equal(buildApprovalDiff("Bash", { command: "ls" }, home, home), null);
  assert.equal(buildApprovalDiff("mcp__x__write", { file_path: "/a", content: "x" }, home, home), null);
});

test("diffLines: aplicar o resultado reproduz os dois lados (inclusive acima do limite do LCS)", () => {
  let seed = 7;
  const rnd = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
  const sizes = [...Array.from({ length: 200 }, () => 12), 1_600];
  for (const size of sizes) {
    const a = Array.from({ length: size === 12 ? rnd(size) : size }, () => String(rnd(4)));
    const b = Array.from({ length: size === 12 ? rnd(size) : size }, () => String(rnd(4)));
    const ops = diffLines(a, b);
    assert.deepEqual(ops.filter((o) => o[0] !== "+").map((o) => o[3]), a);
    assert.deepEqual(ops.filter((o) => o[0] !== "-").map((o) => o[3]), b);
    for (const [k, o, n, t] of ops) {
      if (k !== "+") assert.equal(a[o - 1], t);
      if (k !== "-") assert.equal(b[n - 1], t);
    }
  }
});

// ---------------------------------------------------------------- git

test("hasUncommittedChanges: limpo, alterado, fora de repositório, lento e configuração perigosa", async () => {
  const repo = join(dir, "repo");
  mkdirSync(repo);
  const git = (...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: repo, stdio: "ignore" });
  git("init", "-q");
  const p = join(repo, "a[1].txt");
  writeFileSync(p, "a\n");
  assert.equal(await hasUncommittedChanges([p], 5_000), true, "novo, fora do git");
  git("add", ".");
  git("commit", "-qm", "inicio");
  assert.equal(await hasUncommittedChanges([p], 5_000), false);
  writeFileSync(p, "b\n");
  assert.equal(await hasUncommittedChanges([p], 5_000), true);
  assert.equal(await hasUncommittedChanges([join(home, "a.txt")], 5_000), false, "sem repositório");
  assert.equal(await hasUncommittedChanges([], 5_000), false);
  assert.equal(await hasUncommittedChanges([join(dir, "nao", "existe")], 5_000), false);
  const started = Date.now();
  assert.equal(await hasUncommittedChanges([p], 50, () => new Promise(() => {})), false);
  assert.ok(Date.now() - started < 1_000, "git travado não segura o cartão");
  const marker = join(dir, "rodou");
  git("config", "filter.x.clean", `touch ${marker}`);
  writeFileSync(join(repo, ".gitattributes"), "* filter=x\n");
  assert.equal(await hasUncommittedChanges([p], 5_000), false);
  assert.throws(() => readFileSync(marker), "filtro do repositório não roda");
});

test("checkUncommitted: git lento, ausente ou configuração perigosa = null, e o cartão diz que não conferiu", async () => {
  const p = file("lento.txt", "a\n");
  assert.equal(await checkUncommitted([p], 50, () => new Promise(() => {})), null, "lento");
  assert.equal(await checkUncommitted([p], 5_000, async () => ({ code: 127, stdout: Buffer.alloc(0), stderr: "", truncated: false, timedOut: false })), null, "sem git");
  assert.equal(await checkUncommitted([join(dir, "repo", "a[1].txt")], 5_000), null, "filtro do repositório (teste acima)");
  assert.equal(await checkUncommitted([p], 5_000), false, "fora de repositório: nada a avisar");
  const card = keys.approvalDiff({ ...good, notes: ["unchecked"] })!;
  assert.match(card.notes.join(), /Não deu para conferir/);
  assert.equal(card.confirm, false);
});

// ---------------------------------------------------------------- servidor

const good: ApprovalDiff = { lines: [["-", 2, "a"], ["+", 2, "SEGREDO-NO-DIFF"]], total: 2, add: 1, del: 1, notes: ["dirty"] };

test("parseApprovalRequest: diff válido passa; estranho recusa o pedido inteiro", () => {
  const req = { session: SESSION, tool: "Edit", detail: "/a" };
  assert.deepEqual(parseApprovalRequest({ ...req, diff: { ...good, extra: 1 } })!.diff, good);
  assert.equal("diff" in parseApprovalRequest(req)!, false);
  const bad: unknown[] = [
    null, "x", {}, { ...good, total: -1 }, { ...good, notes: ["sempre"] }, { ...good, lines: [["?", 1, "a"]] },
    { ...good, lines: [["+", 1, "a\nb"]] }, { ...good, lines: [["+", 1, "\x1b[2J"]] }, { ...good, lines: [["+", 1]] },
    { ...good, lines: [["+", 1, "x".repeat(MAX_APPROVAL_DIFF_LINE_CHARS + 1)]] },
    { ...good, lines: Array(MAX_APPROVAL_DIFF_LINES + 1).fill(["+", 1, "a"]) },
    { ...good, lines: Array(100).fill(["+", 1, "x".repeat(400)]) },
  ];
  for (const diff of bad) assert.equal(parseApprovalRequest({ ...req, diff }), null, JSON.stringify(diff)?.slice(0, 80));
});

const logs: string[] = [];
const pushes: unknown[][] = [];
const srv = createServer({
  token: "token-de-teste-1234567890",
  notifyKey: "chave-de-aviso-abcdefghijkl",
  approvalWaitMs: 5_000,
  log: (l) => logs.push(l),
  push: async (...a) => {
    pushes.push(a);
    return "sent";
  },
  spawn: (c, r) => new FakePty(c, r),
  sessionTtlMs: 60_000,
  scrollbackChars: 1_000,
});
await new Promise<void>((r) => srv.http.listen(0, "127.0.0.1", r));
const port = (srv.http.address() as AddressInfo).port;
after(() => srv.close());
type Msg = { t: string; [k: string]: any };

function connect(session?: string) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?token=token-de-teste-1234567890${session ? `&session=${session}` : ""}`);
  const msgs: Msg[] = [];
  ws.on("message", (d) => msgs.push(JSON.parse(d.toString())));
  const wait = async (t: string): Promise<Msg> => {
    for (let i = 0; i < 400; i++) {
      const m = msgs.find((x) => x.t === t);
      if (m) return m;
      await new Promise((r) => setTimeout(r, 10));
    }
    throw new Error(`não chegou ${t}`);
  };
  return { ws, wait };
}

function runHook(args: string[], stdin: string, url: string, session: string) {
  const env = { PATH: process.env.PATH ?? "", HOME: home, TERMPAD_NOTIFY_URL: url, TERMPAD_NOTIFY_KEY: "chave-de-aviso-abcdefghijkl", TERMPAD_SESSION: session };
  const child = spawn(process.execPath, [HOOK, ...args], { env, stdio: ["pipe", "pipe", "pipe"] });
  let out = "";
  child.stdout.on("data", (d) => (out += d));
  child.stdin.on("error", () => {});
  child.stdin.end(stdin);
  return new Promise<string>((r) => child.on("close", () => r(out)));
}

test("hook real → servidor → iPad: o diff chega (também ao reconectar), a decisão volta; push e log sem conteúdo", async () => {
  const p = file("real.txt", "antes\n");
  const tab = connect();
  const id = (await tab.wait("s")).id as string;
  const payload = { hook_event_name: "PermissionRequest", cwd: home, tool_name: "Edit", tool_input: { file_path: p, old_string: "antes", new_string: "SEGREDO-NO-DIFF", replace_all: false } };
  const done = runHook(["approve"], JSON.stringify(payload), `http://127.0.0.1:${port}/api/notify`, id);
  const a = await tab.wait("a");
  assert.deepEqual(a.diff.lines, [["-", 1, "antes"], ["+", 1, "SEGREDO-NO-DIFF"]]);
  const other = connect(id);
  assert.deepEqual((await other.wait("a")).diff, a.diff);
  tab.ws.send(JSON.stringify({ t: "d", id: a.id, decision: "allow" }));
  assert.match(await done, /"behavior":"allow"/);
  assert.doesNotMatch(JSON.stringify([logs, pushes]), /SEGREDO|real\.txt/);
  tab.ws.close();
  other.ws.close();
});

test("agy: o diff do PreToolUse vai no cartão que a pergunta abre", async () => {
  const p = file("agy2.txt", "a\n");
  const seen: string[] = [];
  const fake = createHttpServer((req, res) => {
    let b = "";
    req.on("data", (c) => (b += c));
    req.on("end", () => (seen.push(`${req.url} ${b}`), res.writeHead(202).end()));
  });
  await new Promise<void>((r) => fake.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${(fake.address() as AddressInfo).port}/api/notify`;
  const out = await runHook(["candidate", "agy"], JSON.stringify({ toolCall: { name: "edit_file", args: { Path: p, Target: "a", Replacement: "b" } } }), url, SESSION);
  assert.equal(out, "{}\n");
  assert.deepEqual(JSON.parse(seen[0]!.slice(seen[0]!.indexOf(" "))).diff.lines, [["-", 1, "a"], ["+", 1, "b"]]);

  // Edição de 70 mil caracteres: antes o cartão chegava em branco, com Permitir ativo.
  seen.length = 0;
  const big = { tool_name: "Write", tool_input: { file_path: join(home, "g.txt"), content: "linha de texto\n".repeat(6_000) } };
  await runHook(["approve"], JSON.stringify(big), url, SESSION);
  const body = JSON.parse(seen[0]!.slice(seen[0]!.indexOf(" ")));
  assert.equal(body.tool, "Write");
  assert.equal(body.detail, join(home, "g.txt"));
  assert.deepEqual([body.diff.total, body.diff.notes], [6_000, ["new", "truncated"]]);

  // Grande demais até para isso, ou ilegível: nenhum cartão, só o aviso.
  for (const stdin of [JSON.stringify({ tool_name: "Write", tool_input: { content: "x".repeat(9 * 1024 * 1024) } }), "{quebrado"]) {
    seen.length = 0;
    assert.equal(await runHook(["approve"], stdin, url, SESSION), "");
    assert.deepEqual(seen, [`/api/notify {"kind":"permission","session":"${SESSION}"}`]);
  }
  fake.close();
});

// ---------------------------------------------------------------- app

test("app: limites iguais aos do servidor; avisos e dois toques quando a mudança não aparece inteira", () => {
  assert.equal(keys.MAX_APPROVAL_DIFF_LINES, MAX_APPROVAL_DIFF_LINES);
  assert.equal(keys.MAX_APPROVAL_DIFF_LINE_CHARS, MAX_APPROVAL_DIFF_LINE_CHARS);
  assert.equal(keys.approvalDiff(undefined), null);
  const d = keys.approvalDiff(good)!;
  assert.deepEqual(d.lines, [{ kind: "del", no: "2", text: "a" }, { kind: "add", no: "2", text: "SEGREDO-NO-DIFF" }]);
  assert.equal(d.summary, "+1 −1");
  assert.equal(d.confirm, false);
  assert.match(d.notes.join(), /já tem alteração sem commit/);
  const cut = keys.approvalDiff({ ...good, total: 640, notes: ["truncated"] })!;
  assert.match(cut.notes.join(), /mostrando 2 de 640 linhas/);
  for (const n of ["truncated", "protected", "unavailable", "partial"]) assert.equal(keys.approvalDiff({ ...good, notes: [n] })!.confirm, true, n);
  for (const raw of [null, "x", {}, { ...good, lines: [["__proto__", 1, "a"]] }, { ...good, lines: [["+", 1, 5]] }]) {
    const u = keys.approvalDiff(raw)!;
    assert.deepEqual([u.lines, u.confirm], [[], true], JSON.stringify(raw));
    assert.match(u.notes.join(), /Não deu para montar/);
  }
});

test("allowStep: sem corte envia direto; com corte arma, ignora toque duplo e confirma até 5 s", () => {
  assert.equal(keys.allowStep(false, 0, 1_000), "send");
  assert.equal(keys.allowStep(true, 0, 1_000), "arm");
  assert.equal(keys.allowStep(true, 1_000, 1_200), "wait");
  assert.equal(keys.allowStep(true, 1_000, 1_600), "send");
  assert.equal(keys.allowStep(true, 1_000, 6_001), "arm");
});

test("app.js: diff só por textContent, armado vale para um pedido só e some depois da resposta", () => {
  const app = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
  const block = app.slice(app.indexOf("function renderApprovalDiff"), app.indexOf("/** Envia notificação local nativa"));
  assert.doesNotMatch(block, /innerHTML|insertAdjacentHTML|outerHTML/);
  assert.match(block, /text\.textContent = l\.text/);
  assert.match(block, /if \(approvalArmedId !== cur\.card\.id\) disarmApproval\(\);/);
  assert.match(block, /approvalDiffEl\.replaceChildren\(\);/);
  const css = readFileSync(new URL("../public/style.css", import.meta.url), "utf8");
  assert.match(css, /\.ap-text \{[^}]*white-space: pre-wrap; overflow-wrap: anywhere/, "linha longa quebra, não some à direita");
});
