/** O que o PowerShell da aba conta ao TermPad (roteiro 3.0, item 1). Roda em qualquer sistema. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { isAgentProgram } from "../src/foreground.ts";
import { SessionManager, type PtyLike } from "../src/sessions.ts";
import { normalizeCommand, ShellMarks } from "../src/shell-marks.ts";

const K = "0123456789abcdef0123456789abcdef";
const b64 = (s: string) => Buffer.from(s).toString("base64");
const A = (dir = "C:\\Users\\Ana Lu", k = K, r = 1) => `\x1b]133;A;k=${k};r=${r};d=${b64(dir)}\x07`;
const C = (cmd: string, k = K) => `\x1b]133;C;k=${k};cmd=${cmd}\x07`;

test("parado no prompt, rodando e de volta, com a pasta certa", () => {
  const m = new ShellMarks(K, isAgentProgram);
  assert.deepEqual([m.idle, m.cwd, m.program], [false, null, undefined]);
  m.feed("texto" + A("C:\\Projetos\\ação 日本"));
  assert.deepEqual([m.idle, m.cwd], [true, "C:\\Projetos\\ação 日本"]);
  m.feed(C("claude --model opus"));
  assert.deepEqual([m.idle, m.program, m.command], [false, "claude", "claude --model opus"]);
  m.feed(A());
  assert.deepEqual([m.idle, m.program], [true, undefined]);
});

test("marcador cortado em qualquer ponto é lido inteiro", () => {
  const full = A("C:\\x") + C("codex");
  for (let i = 1; i < full.length; i++) {
    const m = new ShellMarks(K, isAgentProgram);
    m.feed(full.slice(0, i));
    m.feed(full.slice(i));
    assert.deepEqual([m.idle, m.cwd, m.program], [false, "C:\\x", "codex"], String(i));
  }
});

test("sem a chave certa, repetido ou estranho: não muda nada", () => {
  const m = new ShellMarks(K, isAgentProgram);
  m.feed(C("npm test"));
  for (const bad of [A("C:\\x", "f".repeat(32)), "\x1b]133;A\x07", `\x1b]133;A;k=${K};k=${K}\x07`, `\x1b]133;Z;k=${K}\x07`, `\x1b]133;A;k=${K}`]) m.feed(bad);
  assert.equal(m.idle, false);
});

test("shell que não avisa o começo do comando nunca é dado como parado; pasta que não é do disco é ignorada", () => {
  const m = new ShellMarks(K, isAgentProgram);
  m.feed(A("C:\\x", K, 0));
  assert.equal(m.idle, false);
  for (const dir of ["", "HKLM:\\Software", "relativo\\x", "C:\\a\nb"]) {
    m.feed(A(dir));
    assert.equal(m.cwd, null, dir);
  }
});

test("nome do programa sem caminho, aspas nem .exe; IA no meio da linha conta", () => {
  for (const [line, want] of [
    ["claude", "claude"], ["claude.exe --resume", "claude --resume"], ["& 'C:\\Users\\Ana Lu\\.local\\bin\\claude.exe' \"oi\"", "claude \"oi\""],
    ["C:\\x\\Codex.EXE resume", "codex resume"], ["cd projeto; agy", "agy"], ["npm test", "npm test"], ["", ""],
  ] as const) assert.equal(normalizeCommand(line, isAgentProgram), want, line);
});

test("a sessão usa os marcadores para dizer se está parada e em que pasta", async () => {
  let send: (d: string) => void = () => {};
  let nonce = "";
  const pty = { pid: 1, process: "powershell.exe", onData: (f: (d: string) => void) => { send = f; }, onExit() {}, write() {}, resize() {}, kill() {} } as unknown as PtyLike;
  const make = (shellMarks: boolean) => {
    const mgr = new SessionManager((_c, _r, _id, n) => { nonce = n ?? ""; return pty; }, { ttlMs: 60_000, scrollbackChars: 1000, shellMarks, shellIdle: async () => false });
    return { mgr, s: mgr.getOrCreate(null, 80, 24) };
  };
  const w = make(true);
  assert.equal(await w.s.isIdle(), false);
  send(A("C:\\p", nonce));
  assert.deepEqual([await w.s.isIdle(), w.s.reportedCwd], [true, "C:\\p"]);
  w.s.dispose();
  // Mac e Linux: os marcadores continuam sendo só do iPad; quem responde é o sistema.
  const m = make(false);
  send(A("/tmp", nonce));
  assert.deepEqual([await m.s.isIdle(), m.s.reportedCwd], [false, null]);
  m.s.dispose();
});
