/** Item 14: cartão "Enquanto você saiu" — lógica pura (public/away.js) e garantias da tela. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
// @ts-ignore: módulo JS do navegador, testado direto no Node.
import { awayDetail, awayRows, formatClock, leaveMark, MIN_AWAY_MS, parseMark } from "../public/away.js";
import { ROUTES } from "../src/static.ts";

const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
const app = read("../public/app.js");
const html = read("../public/index.html");
const css = read("../public/style.css");

const A = "11111111-2222-4333-8444-555555555555";
const B = "22222222-2222-4333-8444-555555555555";
const C = "33333333-2222-4333-8444-555555555555";
const D = "44444444-2222-4333-8444-555555555555";
const MIN = 60_000;
const now = new Date(2026, 11, 26, 14, 40).getTime();
const back = now - 1_000;
const since = now - 60 * MIN;
const clock = (min: number) => formatClock(now - min * MIN, now);

test("uma linha por aba, mais urgente primeiro, com os textos do cartão", () => {
  const rows = awayRows(
    {
      agents: [
        { id: A, name: "site", agent: "agy", state: "done", ago: 30 * MIN },
        { id: B, name: "api", agent: "codex", state: "running", ago: 5 * MIN },
        { id: C, name: "proj", agent: "claude", state: "waiting", ago: 8 * MIN },
        { id: D, name: "web", agent: "claude", state: "permission", ago: 2 * MIN },
      ],
      events: [
        { id: A, agent: "agy", kind: "done", ago: 50 * MIN },
        { id: A, agent: "agy", kind: "done", ago: 30 * MIN },
        { id: B, agent: "codex", kind: "expired", ago: 25 * MIN },
        { id: B, agent: "codex", kind: "expired", ago: 20 * MIN },
        { id: C, agent: "claude", kind: "done", ago: 12 * MIN },
        { id: C, agent: "claude", kind: "expired", ago: 8 * MIN },
      ],
    },
    since, back, now,
  );
  assert.deepEqual(rows.map((r: any) => [r.name, awayDetail(r, now)]), [
    ["web", `Claude · Pedindo aprovação · desde ${clock(2)}`],
    ["proj", `Claude · Esperando você · desde ${clock(8)} · 1 aprovação venceu (${clock(8)})`],
    ["api", `Codex · 2 aprovações venceram · ${clock(20)}`],
    ["site", `agy · Terminou · ${clock(30)}`],
  ]);
});

test("só o tempo fora conta: antes de sair, depois de voltar e quem só está rodando ficam de fora", () => {
  const rows = awayRows(
    {
      agents: [
        { id: A, name: "a", agent: "claude", state: "waiting", ago: 90 * MIN },
        { id: B, name: "b", agent: "claude", state: "done", ago: 0 },
        { id: C, name: "c", agent: "claude", state: "running", ago: 5 * MIN },
      ],
      events: [
        { id: A, agent: "claude", kind: "done", ago: 90 * MIN },
        { id: B, agent: "claude", kind: "done", ago: 0 },
      ],
    },
    since, back, now,
  );
  assert.deepEqual(rows, []);
});

test("resposta estranha ou aba que não existe mais: nada, sem erro", () => {
  for (const raw of [null, undefined, "x", 3, [], {}, { agents: "x", events: 5 }, { agents: [null], events: [null, 1, {}] }]) {
    assert.deepEqual(awayRows(raw, since, back, now), []);
  }
  const agents = [{ id: A, name: "a" }];
  const ok = { id: A, agent: "claude", kind: "done", ago: 5 * MIN };
  for (const e of [{ ...ok, id: B }, { ...ok, agent: "toString" }, { ...ok, kind: "allow" }, { ...ok, ago: -1 }, { ...ok, ago: "5" }]) {
    assert.deepEqual(awayRows({ agents, events: [e] }, since, back, now), [], JSON.stringify(e));
  }
  assert.equal(awayRows({ agents, events: [ok] }, since, back, now).length, 1);
});

test("hora de saída: a pendente vence, depois a do cartão aberto; guardada estranha ou no futuro = nenhuma", () => {
  assert.equal(MIN_AWAY_MS, 5 * 60_000);
  assert.equal(leaveMark(null, null, 9), 9);
  assert.equal(leaveMark(null, 5, 9), 5);
  assert.equal(leaveMark(3, 5, 9), 3);
  assert.equal(parseMark("500", 1000), 500);
  for (const raw of [null, "", "0", "abc", "-5", "1.5", "2000"]) assert.equal(parseMark(raw, 1000), null, String(raw));
});

test("horário: hoje só a hora; outro dia leva a data", () => {
  assert.equal(formatClock(new Date(2026, 11, 26, 9, 5).getTime(), now), "09:05");
  assert.equal(formatClock(new Date(2026, 11, 25, 23, 10).getTime(), now), "25/12 23:10");
});

test("tela: marca saída e volta, tenta de novo ao reconectar, rota estática com versão", () => {
  assert.match(html, /<section id="away" hidden aria-labelledby="away-title">/);
  assert.equal(ROUTES["/away.js"]?.template, true, "o import de agents.js leva a versão");
  assert.match(app, /updateAgents\(msg\.s\);\s*void checkAway\(\);/);
  assert.match(app, /"pagehide", \(\) => \{\s*for [^\n]*\n\s*markAway\(\);\s*\}\);/);
  assert.match(app, /away\.back = Date\.now\(\);\s*void checkAway\(\);/);
  assert.match(app, /\} else markAway\(\);/);
});

test("o cartão só informa: não aprova, não digita, sem innerHTML, e fica abaixo da aprovação", () => {
  const start = app.indexOf("// === Enquanto você saiu (item 14) ===");
  const end = app.indexOf("// === fim do enquanto você saiu ===");
  assert.ok(start > 0 && end > start);
  const card = app.slice(start, end);
  assert.ok(!card.includes("innerHTML"));
  assert.ok(!/\bsend\(/.test(card), "nada vai para o terminal");
  assert.match(css, /body\.approval-open #away \{ top: calc\(var\(--approval-bottom, 0px\) \+ 8px\); \}/);
  const z = (id: string) => Number(new RegExp(`^#${id} \\{[^}]*z-index:\\s*(\\d+)`, "m").exec(css)![1]);
  assert.ok(z("away") < z("agents") && z("away") < z("approval"));
});

test("achado no iPad: terminou e ficou parada = 'Terminou' com a hora do fim, não 'Esperando você'", () => {
  const agents = [{ id: A, name: "a", agent: "claude", state: "waiting", ago: 9 * MIN, finished: true }];
  const done = (ago: number) => [{ id: A, agent: "claude", kind: "done", ago }];
  const rows = awayRows({ agents, events: done(10 * MIN) }, since, back, now);
  assert.deepEqual(rows.map((r: any) => awayDetail(r, now)), [`Claude · Terminou · ${clock(10)}`]);
  // Terminou antes de você sair (você já viu): o aviso de parada não é novidade.
  assert.deepEqual(awayRows({ agents, events: done(61 * MIN) }, since, back, now), []);
});

test("achado no iPad: o cartão não esconde o aviso de conexão, desce para baixo dele", () => {
  const rule = /^#away \{([^}]*)\}/m.exec(css)![1]!;
  assert.match(rule, /top: max\(calc\(env\(safe-area-inset-top\) \+ 48px\), calc\(var\(--status-bottom, 0px\) \+ 8px\)\);/);
  const sync = app.slice(app.indexOf("function syncStatusSpace"), app.indexOf("// === fim do enquanto você saiu ==="));
  assert.match(sync, /statusEl\.hidden \? 0 : Math\.ceil\(statusEl\.getBoundingClientRect\(\)\.bottom\)/);
  assert.match(sync, /new ResizeObserver\(syncStatusSpace\)\.observe\(statusEl\)/);
});
