import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
// @ts-ignore: módulo JS do navegador, testado direto no Node.
import { dropRenewed, keepLast, parseUsage, USAGE_KEEP_MS, quotaGroups, shownPercent, tightest, usageSummary, whenLabel, windowText } from "../public/usage.js";
import { CLAUDE_CACHE_MS, createClaudeUsage, parseClaudeUsage, parseReset } from "../src/usage-claude.ts";
import { createUsageReader, execUsageCommand } from "../src/usage.ts";

const NOW = Date.UTC(2026, 11, 30, 1, 0); // 29/12, 22:00 em São Paulo
const H = 3_600_000;

test("relógio: sempre as três IAs, e sem dado é 'sem informação', nunca zero", () => {
  for (const raw of [null, {}, { agents: "x" }, { agents: [{ agent: "codex", state: "none", windows: [{ label: "5 h", usedPercent: 3, resetsAt: null }] }] }]) {
    const rows = parseUsage(raw, NOW);
    assert.deepEqual(rows.map((r: { agent: string }) => r.agent), ["claude", "codex", "agy"]);
    assert.ok(rows.every((r: unknown) => tightest(r) === null));
  }
  assert.equal(usageSummary(parseUsage(null, NOW)), "Uso das IAs: Claude sem informação, Codex sem informação, Antigravity sem informação");
});

test("relógio: janela vencida ou estranha sai; o anel mostra a mais perto do fim", () => {
  const w = (usedPercent: unknown, resetsAt: unknown = NOW + H, label: unknown = "5 h") => ({ label, usedPercent, resetsAt });
  const [row] = parseUsage({ agents: [{ agent: "claude", state: "ok", readAt: NOW, windows: [w(99, NOW - 1), w("50"), w(-1), w(101), w(NaN), w(1, NOW + H, 7), w(20), w(65, null, "7 dias")] }] }, NOW);
  assert.deepEqual(row!.windows.map((x: { usedPercent: number }) => x.usedPercent), [20, 65]);
  assert.equal(tightest(row!), 65);
});

test("relógio: arredondar não esconde o começo nem o fim", () => {
  assert.deepEqual([0, 0.4, 52.4, 99.6, 100].map(shownPercent), [0, 1, 52, 99, 100]);
  const at = (d: number, h: number) => new Date(2026, 11, d, h, 5).getTime();
  assert.equal(whenLabel(at(29, 22), at(29, 9)), "às 22:05");
  assert.equal(whenLabel(at(30, 0), at(29, 23)), "amanhã às 0:05");
  assert.equal(whenLabel(at(31, 13), at(29, 9)), "31/12 às 13:05");
  assert.equal(windowText({ label: "5 h", usedPercent: 52, resetsAt: at(29, 22) }, at(29, 9)), "52% usado · falta 48% · renova às 22:05");
  assert.equal(windowText({ label: "5 h", usedPercent: 52, resetsAt: null }, NOW), "52% usado · falta 48%");
});

test("a ilha só usa textContent", () => {
  assert.doesNotMatch(readFileSync(new URL("../public/usage.js", import.meta.url), "utf8"), /innerHTML|insertAdjacentHTML|outerHTML/);
});

const REAL = [
  "You are currently using your subscription to power your Claude Code usage", "",
  "Current session: 52% used · 4h 57m of 5h · resets Dec 29 at 10:20pm (America/Sao_Paulo)",
  "Current week (all models): 65% used · day 6 of 7 · resets Dec 31 at 1pm (America/Sao_Paulo)", "",
  "What's contributing to your usage?", "  77%  Start fresh when you switch tasks · run /clear",
].join("\n");
const json = (result: unknown, extra = {}) => JSON.stringify({ type: "result", result, ...extra });

test("Claude: texto real do /usage vira duas janelas", () => {
  const want = [
    { label: "5 h", usedPercent: 52, resetsAt: Date.UTC(2026, 11, 30, 1, 20) },
    { label: "7 dias", usedPercent: 65, resetsAt: Date.UTC(2026, 11, 31, 16, 0) },
  ];
  assert.deepEqual(parseClaudeUsage(json(REAL), NOW), want);
  assert.deepEqual(parseClaudeUsage(JSON.stringify([{ type: "system" }, { type: "result", result: REAL }]), NOW), want);
});

test("Claude: janela que já renovou sai; sem plano, erro ou formato novo = sem informação", () => {
  assert.deepEqual(parseClaudeUsage(json(REAL), NOW + H).map((w) => w.label), ["7 dias"]);
  for (const out of ["", "x", "null", json(null), json("You are using an API key"), json("Current session: muito"), json(REAL, { is_error: true })]) assert.deepEqual(parseClaudeUsage(out, NOW), []);
  assert.deepEqual(parseClaudeUsage(json("Current session: 10% used"), NOW), [{ label: "5 h", usedPercent: 10, resetsAt: null }]);
});

test("Claude: virada do ano, horário de verão e fuso desconhecido", () => {
  assert.equal(parseReset("Jan 1 at 12am (America/Sao_Paulo)", NOW), Date.UTC(2027, 0, 1, 3, 0));
  assert.equal(parseReset("Mar 14 at 3:30am (America/New_York)", Date.UTC(2027, 2, 14, 0, 0)), Date.UTC(2027, 2, 14, 7, 30));
  assert.equal(parseReset("Dec 29 at 10pm (Nao/Existe)", NOW), null);
  assert.equal(parseReset("tomorrow", NOW), null);
});

test("Claude: consulta fora de projeto, sem hooks, uma por vez e guardada; erro não vira zero", async () => {
  const home = mkdtempSync(join(tmpdir(), "termpad-uso-claude-"));
  try {
    const bin = join(home, ".local", "bin");
    const calls = join(home, "chamadas.txt");
    mkdirSync(bin, { recursive: true });
    const install = (body: string) => { writeFileSync(join(bin, "claude"), `#!/bin/sh\n${body}\n`); chmodSync(join(bin, "claude"), 0o755); };
    install(`pwd -P >> "${calls}"; printf '%s|' "$@" >> "${calls}"; echo >> "${calls}"
printf '%s\\n' '{"type":"result","is_error":false,"result":"Current session: 99.6% used\\nConta: pessoa@exemplo.com"}'`);
    let now = Date.parse("2026-12-29T22:00:00Z");
    const claude = createClaudeUsage({ home, env: { PATH: "/usr/bin:/bin" }, now: () => now });
    const read = createUsageReader({ home, env: {}, agyExecutable: null, now: () => now, claude });
    const [a] = await Promise.all([read(), read(), read()]);
    assert.deepEqual(a!.agents[0], { agent: "claude", state: "ok", readAt: now, windows: [{ label: "5 h", usedPercent: 99, resetsAt: null }] });
    assert.doesNotMatch(JSON.stringify(a), /exemplo/);
    const [cwd, args, ...rest] = readFileSync(calls, "utf8").trim().split("\n");
    assert.equal(cwd, realpathSync(tmpdir()));
    assert.match(args!, /^-p\|\/usage\|.*--no-session-persistence\|--setting-sources\|\|--strict-mcp-config\|$/);
    assert.equal(rest.length, 0, "três pedidos juntos = uma consulta");
    install("exit 1");
    now += CLAUDE_CACHE_MS + 1;
    assert.deepEqual((await read()).agents[0], { agent: "claude", state: "none", readAt: null, windows: [] });
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("relógio: janela que renova com a página aberta some, mesmo sem leitura nova", () => {
  const now = 1_000_000;
  const rows = parseUsage({ agents: [{ agent: "codex", state: "ok", readAt: now, windows: [{ label: "5 h", usedPercent: 100, resetsAt: now + 1_000 }, { label: "7 dias", usedPercent: 5, resetsAt: now + 9_000 }] }] }, now);
  const at = (t: number) => dropRenewed(rows, t).find((r: any) => r.agent === "codex")!;
  assert.deepEqual([tightest(at(now)), tightest(at(now + 2_000)), tightest(at(now + 9_000)), at(now + 9_000).readAt], [100, 5, null, null]);
});

test("consulta: filho que segura a saída morre no prazo, mesmo com o comando já encerrado", async () => {
  const dir = mkdtempSync(join(tmpdir(), "termpad-uso-filho-"));
  try {
    const exe = join(dir, "agy");
    writeFileSync(exe, `#!/bin/sh\nsleep 30 &\necho $! > "${dir}/pid"\n`);
    chmodSync(exe, 0o755);
    assert.equal(await execUsageCommand({ executable: exe, args: [], timeoutMs: 400 }), null);
    const pid = Number(readFileSync(join(dir, "pid"), "utf8"));
    let alive = true;
    for (let i = 0; i < 40 && alive; i++) { try { process.kill(pid, 0); await new Promise((r) => setTimeout(r, 25)); } catch { alive = false; } }
    assert.equal(alive, false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("Claude: formato visto no Linux, com vírgula e detalhes no meio da linha", () => {
  const now = Date.parse("2026-12-30T02:00:00Z");
  const result = "Current session: 10% used · 40m of 5h · resets Dec 30, 3:20am (America/Sao_Paulo)\nCurrent week (all models): 67% used · day 6 of 7 · resets Dec 31, 1pm (America/Sao_Paulo)";
  assert.deepEqual(parseClaudeUsage(JSON.stringify({ type: "result", result }), now), [
    { label: "5 h", usedPercent: 10, resetsAt: Date.parse("2026-12-30T06:20:00Z") },
    { label: "7 dias", usedPercent: 67, resetsAt: Date.parse("2026-12-31T16:00:00Z") },
  ]);
});

test("relógio: as duas cotas do Antigravity vêm separadas, sem parecer Claude Code e Codex", () => {
  const w = (label: string) => ({ label, usedPercent: 1, resetsAt: null });
  const shape = (labels: string[]) => quotaGroups(labels.map(w)).map((g: any) => [g.group, g.windows.map((x: any) => x.label)]);
  assert.deepEqual(shape(["Gemini · 5 h", "Gemini · 7 dias", "Claude e GPT · 5 h", "Claude e GPT · 7 dias"]), [["Gemini", ["5 h", "7 dias"]], ["Claude e GPT", ["5 h", "7 dias"]]]);
  assert.deepEqual(shape(["5 h", "7 dias"]), [[null, ["5 h", "7 dias"]]]);
});

test("relógio: falha passageira mantém a última leitura, com a hora dela; velha demais ou já renovada, não", () => {
  const now = 10_000_000;
  const page = (state: string, readAt: number | null, windows: object[]) => parseUsage({ agents: [{ agent: "agy", state, readAt, windows }] }, now);
  const good = page("ok", now, [{ label: "5 h", usedPercent: 42, resetsAt: now + 60_000 }, { label: "7 dias", usedPercent: 13, resetsAt: now + 9e9 }]);
  const failed = page("none", null, []);
  const agy = (rows: any[]) => rows.find((r) => r.agent === "agy");
  assert.deepEqual([agy(keepLast(good, failed, now + 1)).readAt, tightest(agy(keepLast(good, failed, now + 1)))], [now, 42]);
  assert.equal(tightest(agy(keepLast(dropRenewed(good, now + 61_000), failed, now + 61_000))), 13);
  assert.equal(tightest(agy(keepLast(good, failed, now + USAGE_KEEP_MS))), null);
  assert.equal(tightest(agy(keepLast(failed, failed, now))), null);
  const newer = page("ok", now + 5, [{ label: "5 h", usedPercent: 50, resetsAt: null }]);
  assert.equal(tightest(agy(keepLast(good, newer, now + 5))), 50);
});

test("relógio: leitura guardada vence no prazo mesmo sem resposta nova do servidor", () => {
  const now = 10_000_000;
  const good = parseUsage({ agents: [{ agent: "agy", state: "ok", readAt: now, windows: [{ label: "5 h", usedPercent: 42, resetsAt: null }] }] }, now);
  const kept = keepLast(good, parseUsage({ agents: [] }, now), now + 1);
  const agy = (at: number) => tightest(dropRenewed(kept, at).find((r: any) => r.agent === "agy")!);
  assert.deepEqual([agy(now + USAGE_KEEP_MS - 1), agy(now + USAGE_KEEP_MS)], [42, null]);
  assert.equal(tightest(dropRenewed(good, now + USAGE_KEEP_MS).find((r: any) => r.agent === "agy")!), 42, "leitura normal do servidor segue a regra dele");
});
