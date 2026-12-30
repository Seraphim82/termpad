/** Leitura do uso de cota das IAs: `src/usage.ts` e `GET /api/usage` (roteiro 2.6, item 5). */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { createServer } from "../src/server.ts";
import {
  createUsageReader,
  parseAgyUsageJson,
  readCodexUsage,
  sanitizeShortLabel,
  type UsageReport,
} from "../src/usage.ts";
import { FakePty } from "./helpers.ts";

const root = realpathSync(mkdtempSync(join(tmpdir(), "termpad-usage-")));
after(() => rmSync(root, { recursive: true, force: true }));

let seq = 0;
function newDir(): string {
  const d = join(root, `d${seq++}`);
  mkdirSync(d, { recursive: true });
  return d;
}

function putFile(base: string, rel: string, content: string): string {
  const full = join(base, rel);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, content);
  return full;
}

function makeExe(path: string, scriptBody: string): string {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, scriptBody);
  chmodSync(path, 0o755);
  return path;
}

function isPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

const NOW = Date.parse("2026-12-29T22:00:00.000Z"); // 1798581600000
const TOKEN = "token-de-teste-usage-1234567890abcdef";
const NOTIFY_KEY = "chave-notify-usage-abcdef123456";

async function serveUsage(
  usage?: () => Promise<UsageReport>,
  extra: { maxAuthFailuresPerMin?: number; log?: (line: string) => void } = {},
) {
  const srv = createServer({
    token: TOKEN,
    notifyKey: NOTIFY_KEY,
    usage,
    maxAuthFailuresPerMin: extra.maxAuthFailuresPerMin,
    log: extra.log,
    spawn: (c, r) => new FakePty(c, r),
    sessionTtlMs: 60_000,
    scrollbackChars: 1_000,
  });
  await new Promise<void>((r) => srv.http.listen(0, "127.0.0.1", r));
  after(() => srv.close());
  const base = `http://127.0.0.1:${(srv.http.address() as AddressInfo).port}`;
  return {
    srv,
    req: (path = "/api/usage", token: string | null = TOKEN, method = "GET") =>
      fetch(
        base + path,
        token === null ? { method } : { method, headers: { Authorization: `Bearer ${token}` } },
      ),
  };
}

test("GET /api/usage: sem autorização, token errado, chave de hook (notifyKey), método inválido e rate limit", async () => {
  const { req } = await serveUsage(undefined, { maxAuthFailuresPerMin: 3 });

  const noHeader = await req("/api/usage", null);
  assert.equal(noHeader.status, 401);
  assert.equal(noHeader.headers.get("cache-control"), "no-store");
  assert.equal(noHeader.headers.get("x-content-type-options"), "nosniff");

  // A chave dos hooks (TERMPAD_NOTIFY_KEY) não pode abrir /api/usage.
  const withNotifyKey = await req("/api/usage", NOTIFY_KEY);
  assert.equal(withNotifyKey.status, 401);

  const wrongToken = await req("/api/usage", "errado");
  assert.equal(wrongToken.status, 401);

  // Após 3 falhas 401, bloqueia com 429 mesmo com o token certo.
  const rateLimited = await req("/api/usage", TOKEN);
  assert.equal(rateLimited.status, 429);

  const { req: req2 } = await serveUsage();
  assert.equal((await req2("/api/usage", TOKEN, "POST")).status, 404);
});

test("ausente: sem pastas do Codex e sem agy instalado devolve os três na ordem fixa como none, nunca zero", async () => {
  const home = newDir();
  const reader = createUsageReader({
    home,
    env: { PATH: "/usr/bin:/bin", HOME: home },
    shell: "/bin/sh",
    shellArgs: [],
    now: () => NOW,
  });
  const { req } = await serveUsage(reader);
  const res = await req();
  assert.equal(res.status, 200);
  const body = (await res.json()) as UsageReport;
  assert.deepEqual(body, {
    agents: [
      { agent: "claude", state: "none", readAt: null, windows: [] },
      { agent: "codex", state: "none", readAt: null, windows: [] },
      { agent: "agy", state: "none", readAt: null, windows: [] },
    ],
  });
});

test("caso feliz: Codex (leitura mais nova entre sessões) e agy (executável falso), readAt é a hora da medição", async () => {
  const home = newDir();
  const bin = newDir();
  let currentNow = NOW;

  const olderReadAt = NOW - 40 * 60_000;
  const newerReadAt = NOW - 5 * 60_000;
  const reset5hSec = Math.floor((NOW + 2 * 3600_000) / 1000);
  const reset7dSec = Math.floor((NOW + 5 * 86400_000) / 1000);

  // Sessão antiga de ontem (não deve ganhar da mais nova).
  putFile(
    home,
    ".codex/sessions/2026/12/28/rollout-antiga.jsonl",
    JSON.stringify({
      timestamp: new Date(olderReadAt).toISOString(),
      type: "event_msg",
      payload: {
        type: "token_count",
        rate_limits: {
          primary: { used_percent: 88, window_minutes: 300, resets_at: reset5hSec },
        },
      },
    }) + "\n",
  );

  // Sessão de hoje com duas leituras e textos sensíveis (que jamais podem sair na API).
  putFile(
    home,
    ".codex/sessions/2026/12/29/rollout-hoje-1.jsonl",
    [
      JSON.stringify({ type: "user_message", message: "segredo-conversa-codex ana@exemplo.com sk-1234567890abcdef" }),
      JSON.stringify({
        timestamp: new Date(olderReadAt + 60_000).toISOString(),
        type: "event_msg",
        payload: {
          type: "token_count",
          rate_limits: {
            primary: { used_percent: 10, window_minutes: 300, resets_at: reset5hSec },
            secondary: { used_percent: 20, window_minutes: 10080, resets_at: reset7dSec },
          },
        },
      }),
      JSON.stringify({
        timestamp: new Date(newerReadAt).toISOString(),
        type: "event_msg",
        payload: {
          type: "token_count",
          rate_limits: {
            limit_name: "conta-privada@exemplo.com",
            primary: { used_percent: 15, window_minutes: 300, resets_at: reset5hSec },
            secondary: { used_percent: 42, window_minutes: 10080, resets_at: reset7dSec },
          },
        },
      }),
      // Evento posterior com rate_limits null não apaga a última medição válida.
      JSON.stringify({ timestamp: new Date(newerReadAt + 5_000).toISOString(), payload: { rate_limits: null } }),
    ].join("\n") + "\n",
  );

  // Sessão recém-aberta ainda sem nenhum rate_limits (não deve esconder a leitura anterior).
  putFile(
    home,
    ".codex/sessions/2026/12/29/rollout-hoje-2.jsonl",
    JSON.stringify({ timestamp: new Date(NOW - 1_000).toISOString(), type: "session_meta", cwd: "/Users/ana/secreto" }) + "\n",
  );

  const agyReset5h = new Date(NOW + 90 * 60_000).toISOString();
  const agyReset7d = new Date(NOW + 3 * 86400_000).toISOString();
  const argsFile = join(bin, "args.txt");
  const envFile = join(bin, "env.txt");
  const fakeAgy = makeExe(
    join(bin, "agy"),
    `#!/bin/sh
printf '%s\\n' "$@" > "${argsFile}"
env > "${envFile}"
cat <<'EOF'
{
  "conversation_id": "conv-secreta-999",
  "response": "Conta: pessoa@exemplo.com /Users/pessoa/projeto",
  "command": {
    "name": "usage",
    "data": {
      "groups": [
        {
          "name": "Gemini Models",
          "buckets": [
            { "name": "Weekly Limit Remaining", "window": "weekly", "remaining_fraction": 0.96, "reset_time": "${agyReset7d}" },
            { "name": "Five Hour Limit Remaining", "window": "5h", "remaining_fraction": 0.85, "reset_time": "${agyReset5h}" }
          ]
        },
        {
          "name": "Claude and GPT models",
          "buckets": [
            { "name": "Five Hour Limit Remaining", "window": "5h", "remaining_fraction": 1 },
            { "name": "Weekly Limit Remaining", "window": "weekly", "remaining_fraction": 0.5, "reset_time": "${agyReset7d}" }
          ]
        }
      ]
    }
  }
}
EOF
`,
  );

  const logs: string[] = [];
  const reader = createUsageReader({
    home,
    env: {
      PATH: "/usr/bin:/bin",
      HOME: home,
      TERMPAD_TOKEN: "token-secreto-ambiente",
      TERMPAD_NOTIFY_KEY: "notify-secreto-ambiente",
      TERMPAD: "1",
    },
    agyExecutable: fakeAgy,
    agyCacheMs: 180_000,
    now: () => currentNow,
  });

  const { req } = await serveUsage(reader, { log: (l) => logs.push(l) });
  const first = (await (await req()).json()) as UsageReport;

  assert.equal(readFileSync(argsFile, "utf8"), "usage\n--json\n");
  const dumpedEnv = readFileSync(envFile, "utf8");
  assert.doesNotMatch(dumpedEnv, /token-secreto-ambiente|notify-secreto-ambiente|^TERMPAD=/m);

  assert.deepEqual(
    first.agents.map((a) => a.agent),
    ["claude", "codex", "agy"],
  );
  assert.deepEqual(first.agents[0], { agent: "claude", state: "none", readAt: null, windows: [] });
  assert.deepEqual(first.agents[1], {
    agent: "codex",
    state: "ok",
    readAt: newerReadAt,
    windows: [
      { label: "5 h", usedPercent: 15, resetsAt: reset5hSec * 1000 },
      { label: "7 dias", usedPercent: 42, resetsAt: reset7dSec * 1000 },
    ],
  });
  assert.deepEqual(first.agents[2], {
    agent: "agy",
    state: "ok",
    readAt: NOW,
    windows: [
      { label: "Gemini · 5 h", usedPercent: 15, resetsAt: Date.parse(agyReset5h) },
      { label: "Gemini · 7 dias", usedPercent: 4, resetsAt: Date.parse(agyReset7d) },
      { label: "Claude e GPT · 5 h", usedPercent: 0, resetsAt: null },
      { label: "Claude e GPT · 7 dias", usedPercent: 50, resetsAt: Date.parse(agyReset7d) },
    ],
  });

  // 1 minuto depois (ainda no cache): readAt continua sendo a hora da medição, não a do pedido!
  currentNow = NOW + 60_000;
  const second = (await (await req()).json()) as UsageReport;
  assert.equal(second.agents[1]!.readAt, newerReadAt);
  assert.equal(second.agents[2]!.readAt, NOW);

  // Nenhum dado sensível na resposta nem em log.
  const serialized = JSON.stringify(first) + logs.join("\n");
  for (const secret of ["exemplo.com", "segredo-conversa", "sk-123456", "conv-secreta", "/Users/"]) {
    assert.ok(!serialized.includes(secret), `vazou: ${secret}`);
  }
});

test("descoberta do agy fora do PATH do serviço (via .bashrc do shell) + cache e chamada única simultânea", async () => {
  const home = newDir();
  const customBin = newDir();
  const countFile = join(customBin, "count.txt");
  const reset = new Date(NOW + 3600_000).toISOString();

  makeExe(
    join(customBin, "agy"),
    `#!/bin/sh
echo x >> "${countFile}"
sleep 0.08
printf '{"command":{"data":{"groups":[{"name":"Gemini Models","buckets":[{"window":"5h","remaining_fraction":0.7,"reset_time":"%s"}]}]}}}\\n' "${reset}"
`,
  );
  putFile(home, ".bashrc", `echo saudacao-do-shell\nexport PATH="${customBin}:$PATH"\n`);

  let currentNow = NOW;
  const reader = createUsageReader({
    home,
    env: { PATH: "/usr/bin:/bin", HOME: home },
    shell: "/bin/bash",
    shellArgs: [],
    agyCacheMs: 120_000,
    now: () => currentNow,
  });

  // 4 chamadas simultâneas → no máximo 1 execução do agy!
  const results = await Promise.all([reader(), reader(), reader(), reader()]);
  for (const r of results) {
    assert.deepEqual(r.agents[2], {
      agent: "agy",
      state: "ok",
      readAt: NOW,
      windows: [{ label: "5 h", usedPercent: 30, resetsAt: Date.parse(reset) }],
    });
  }
  assert.equal(readFileSync(countFile, "utf8"), "x\n");

  // Dentro do prazo do cache: não executa de novo.
  currentNow = NOW + 60_000;
  await reader();
  assert.equal(readFileSync(countFile, "utf8"), "x\n");

  // Passou o prazo do cache: executa novamente.
  currentNow = NOW + 121_000;
  const refreshed = await reader();
  assert.equal(readFileSync(countFile, "utf8"), "x\nx\n");
  assert.equal(refreshed.agents[2]!.readAt, NOW + 121_000);
});

test("corrompido: dado ausente ou inválido nunca vira zero, e falha numa IA não derruba as outras", async () => {
  const home = newDir();
  const futureSec = Math.floor((NOW + 3600_000) / 1000);

  // Várias linhas corrompidas no Codex: nenhuma pode virar 0%.
  putFile(
    home,
    ".codex/sessions/2026/12/29/corrompido.jsonl",
    [
      "{ json quebrado rate_limits",
      JSON.stringify({ timestamp: "data-invalida", payload: { rate_limits: { primary: { used_percent: 25, window_minutes: 300, resets_at: futureSec } } } }),
      JSON.stringify({ timestamp: new Date(NOW + 10 * 60_000).toISOString(), payload: { rate_limits: { primary: { used_percent: 25, window_minutes: 300, resets_at: futureSec } } } }),
      JSON.stringify({ timestamp: new Date(NOW - 1000).toISOString(), payload: { rate_limits: { primary: { used_percent: "15", window_minutes: 300, resets_at: futureSec } } } }),
      JSON.stringify({ timestamp: new Date(NOW - 1000).toISOString(), payload: { rate_limits: { primary: { used_percent: -5, window_minutes: 300, resets_at: futureSec } } } }),
      JSON.stringify({ timestamp: new Date(NOW - 1000).toISOString(), payload: { rate_limits: { primary: { used_percent: 120, window_minutes: 300, resets_at: futureSec } } } }),
      JSON.stringify({ timestamp: new Date(NOW - 1000).toISOString(), payload: { rate_limits: { primary: { used_percent: null, window_minutes: 300, resets_at: futureSec } } } }),
      JSON.stringify({ timestamp: new Date(NOW - 1000).toISOString(), payload: { rate_limits: { primary: { used_percent: 20, window_minutes: 0, resets_at: futureSec } } } }),
      JSON.stringify({ timestamp: new Date(NOW - 1000).toISOString(), payload: { rate_limits: { primary: { used_percent: 20, window_minutes: 300, resets_at: "amanha" } } } }),
      JSON.stringify({ timestamp: new Date(NOW - 1000).toISOString(), payload: { rate_limits: {} } }),
    ].join("\n") + "\n",
  );

  // Parser do agy com entradas corrompidas e rótulos perigosos.
  for (const bad of [
    "",
    "{nao-json",
    "{}",
    JSON.stringify({ command: { data: { groups: "x" } } }),
    JSON.stringify({ command: { data: { groups: [{ buckets: [{ window: "5h", remaining_fraction: "0.5" }] }] } } }),
    JSON.stringify({ command: { data: { groups: [{ buckets: [{ window: "5h", remaining_fraction: -0.1 }] }] } } }),
    JSON.stringify({ command: { data: { groups: [{ buckets: [{ window: "5h", remaining_fraction: 1.2 }] }] } } }),
    JSON.stringify({ command: { data: { groups: [{ buckets: [{ window: "5h", remaining_fraction: null }] }] } } }),
    JSON.stringify({ command: { data: { groups: [{ buckets: [{ window: "5h", remaining_fraction: 0.5, reset_time: "invalida" }] }] } } }),
    JSON.stringify({ command: { data: { groups: [{ buckets: [{ name: "ana@exemplo.com", remaining_fraction: 0.5 }] }] } } }),
    JSON.stringify({ command: { data: { groups: [{ buckets: [{ name: "/Users/ana/chave", remaining_fraction: 0.5 }] }] } } }),
    JSON.stringify({ command: { data: { groups: [{ buckets: [{ name: "sk-1234567890abcdef", remaining_fraction: 0.5 }] }] } } }),
  ]) {
    assert.equal(parseAgyUsageJson(bad, NOW), null, bad);
  }

  for (const unsafeLabel of ["ana@exemplo.com", "/etc/passwd", "~/segredo", "https://x.com", "sk-abcdef12345", "palavraMuitoCompridaSemEspaco"]) {
    assert.equal(sanitizeShortLabel(unsafeLabel), null, unsafeLabel);
  }

  // Executável agy saindo com erro (exit 1) mesmo imprimindo JSON + fonte claude lançando exceção:
  // uma IA com erro não derruba outra IA válida.
  const bin = newDir();
  const brokenAgy = makeExe(
    join(bin, "agy"),
    `#!/bin/sh
echo '{"command":{"data":{"groups":[{"buckets":[{"window":"5h","remaining_fraction":0.5}]}]}}}'
exit 1
`,
  );

  const codexHomeOk = newDir();
  putFile(
    codexHomeOk,
    ".codex/sessions/2026/12/29/ok.jsonl",
    JSON.stringify({
      timestamp: new Date(NOW - 2000).toISOString(),
      payload: { rate_limits: { primary: { used_percent: 33, window_minutes: 300, resets_at: futureSec } } },
    }) + "\n",
  );

  const corruptedCodexReader = createUsageReader({
    home,
    agyExecutable: brokenAgy,
    now: () => NOW,
  });
  const allNone = await corruptedCodexReader();
  assert.deepEqual(
    allNone.agents.map((a) => [a.agent, a.state, a.readAt, a.windows.length]),
    [
      ["claude", "none", null, 0],
      ["codex", "none", null, 0],
      ["agy", "none", null, 0],
    ],
  );

  const isolatedReader = createUsageReader({
    home: codexHomeOk,
    claude: () => {
      throw new Error("falha-interna-claude");
    },
    agyExecutable: brokenAgy,
    now: () => NOW,
  });
  const isolated = await isolatedReader();
  assert.equal(isolated.agents[0]!.state, "none");
  assert.equal(isolated.agents[1]!.state, "ok");
  assert.equal(isolated.agents[1]!.windows[0]!.usedPercent, 33);
  assert.equal(isolated.agents[2]!.state, "none");
});

test("arquivo enorme, linha gigante sem quebra, limite de arquivos e symlinks para fora bloqueados", async () => {
  const home = newDir();
  const outside = newDir();
  const futureSec = Math.floor((NOW + 7200_000) / 1000);

  // 1) Arquivo enorme (6 MB de linhas antigas + rate_limits no fim), lendo só os últimos 16 KB.
  const paddingLine = JSON.stringify({ type: "msg", text: "x".repeat(950) }) + "\n"; // ~1 KB
  const bigPrefix = paddingLine.repeat(6_000); // ~6 MB
  const tailEvent =
    JSON.stringify({
      timestamp: new Date(NOW - 3_000).toISOString(),
      payload: { rate_limits: { primary: { used_percent: 64, window_minutes: 300, resets_at: futureSec } } },
    }) + "\n";
  putFile(home, ".codex/sessions/2026/12/29/enorme.jsonl", bigPrefix + tailEvent);

  const fromBig = readCodexUsage({ home, maxTailBytes: 16 * 1024 }, NOW);
  assert.deepEqual(fromBig, {
    readAt: NOW - 3_000,
    windows: [{ label: "5 h", usedPercent: 64, resetsAt: futureSec * 1000 }],
  });

  // 2) Linha única gigante no fim sem '\n' (maior que maxTailBytes) não quebra nem inventa JSON parcial.
  const homeBlob = newDir();
  putFile(
    homeBlob,
    ".codex/sessions/2026/12/29/blob.jsonl",
    tailEvent + '{"type":"huge","text":"' + "A".repeat(40_000),
  );
  assert.equal(readCodexUsage({ home: homeBlob, maxTailBytes: 8 * 1024 }, NOW), null);

  // 3) Limite de arquivos (maxFiles = 2): ignora o 3º arquivo mais antigo.
  const homeLimit = newDir();
  const f1 = putFile(
    homeLimit,
    ".codex/sessions/2026/12/29/s1.jsonl",
    JSON.stringify({
      timestamp: new Date(NOW - 1_000).toISOString(),
      payload: { rate_limits: { primary: { used_percent: 99, window_minutes: 300, resets_at: futureSec } } },
    }) + "\n",
  );
  const f2 = putFile(homeLimit, ".codex/sessions/2026/12/29/s2.jsonl", '{"type":"vazio"}\n');
  const f3 = putFile(homeLimit, ".codex/sessions/2026/12/29/s3.jsonl", '{"type":"vazio"}\n');
  const baseSec = Math.floor(NOW / 1000);
  utimesSync(f1, baseSec - 30, baseSec - 30);
  utimesSync(f2, baseSec - 20, baseSec - 20);
  utimesSync(f3, baseSec - 10, baseSec - 10);
  assert.equal(readCodexUsage({ home: homeLimit, maxFiles: 2 }, NOW), null);
  assert.equal(readCodexUsage({ home: homeLimit, maxFiles: 3 }, NOW)?.windows[0]?.usedPercent, 99);

  // 4) Symlinks apontando para fora de ~/.codex/sessions são recusados em todos os níveis.
  const outsideFile = putFile(
    outside,
    "fora.jsonl",
    JSON.stringify({
      timestamp: new Date(NOW - 500).toISOString(),
      payload: { rate_limits: { primary: { used_percent: 77, window_minutes: 300, resets_at: futureSec } } },
    }) + "\n",
  );
  const outsideDayDir = join(outside, "29");
  mkdirSync(outsideDayDir, { recursive: true });
  writeFileSync(join(outsideDayDir, "escape.jsonl"), readFileSync(outsideFile));

  const homeSym = newDir();
  mkdirSync(join(homeSym, ".codex/sessions/2026/12/28"), { recursive: true });
  symlinkSync(outsideFile, join(homeSym, ".codex/sessions/2026/12/28/link-fora.jsonl"));
  symlinkSync(outsideDayDir, join(homeSym, ".codex/sessions/2026/12/29"));
  assert.equal(readCodexUsage({ home: homeSym }, NOW), null);

  const homeSymRoot = newDir();
  mkdirSync(join(homeSymRoot, ".codex"), { recursive: true });
  mkdirSync(join(outside, "fake-sessions/2026/12/29"), { recursive: true });
  writeFileSync(join(outside, "fake-sessions/2026/12/29/a.jsonl"), readFileSync(outsideFile));
  symlinkSync(join(outside, "fake-sessions"), join(homeSymRoot, ".codex/sessions"));
  assert.equal(readCodexUsage({ home: homeSymRoot }, NOW), null);
});

test("janela vencida: remove só a que já renovou e vira none quando todas renovaram (inclusive do cache e do ponto claude)", async () => {
  const home = newDir();
  const bin = newDir();
  let currentNow = NOW;

  const soonSec = Math.floor((NOW + 30_000) / 1000);
  const weekSec = Math.floor((NOW + 4 * 86400_000) / 1000);
  const alreadyPastSec = Math.floor((NOW - 1_000) / 1000);

  putFile(
    home,
    ".codex/sessions/2026/12/29/parcial.jsonl",
    JSON.stringify({
      timestamp: new Date(NOW - 10_000).toISOString(),
      payload: {
        rate_limits: {
          primary: { used_percent: 80, window_minutes: 300, resets_at: alreadyPastSec },
          secondary: { used_percent: 25, window_minutes: 10080, resets_at: weekSec },
        },
      },
    }) + "\n",
  );

  const agySoonIso = new Date(soonSec * 1000).toISOString();
  const fakeAgy = makeExe(
    join(bin, "agy"),
    `#!/bin/sh
printf '{"command":{"data":{"groups":[{"buckets":[{"window":"5h","remaining_fraction":0.2,"reset_time":"%s"}]}]}}}\\n' "${agySoonIso}"
`,
  );

  const reader = createUsageReader({
    home,
    agyExecutable: fakeAgy,
    agyCacheMs: 300_000,
    claude: () => ({
      readAt: NOW - 5_000,
      windows: [{ label: "5 h", usedPercent: 45, resetsAt: soonSec * 1000 }],
    }),
    now: () => currentNow,
  });

  // Em NOW: primary do Codex já venceu (sai), secondary fica; claude e agy ainda valem.
  const atNow = await reader();
  assert.deepEqual(atNow.agents[0], {
    agent: "claude",
    state: "ok",
    readAt: NOW - 5_000,
    windows: [{ label: "5 h", usedPercent: 45, resetsAt: soonSec * 1000 }],
  });
  assert.deepEqual(atNow.agents[1]!.windows, [{ label: "7 dias", usedPercent: 25, resetsAt: weekSec * 1000 }]);
  assert.deepEqual(atNow.agents[2]!.windows, [{ label: "5 h", usedPercent: 80, resetsAt: soonSec * 1000 }]);

  // 31 s depois (ainda dentro do cache de 5 min do agy!): a janela de 30 s venceu e tem de sair!
  currentNow = soonSec * 1000;
  const afterSoon = await reader();
  assert.deepEqual(afterSoon.agents[0], { agent: "claude", state: "none", readAt: null, windows: [] });
  assert.deepEqual(afterSoon.agents[2], { agent: "agy", state: "none", readAt: null, windows: [] });
  assert.equal(afterSoon.agents[1]!.state, "ok");

  // Depois de 5 dias: a janela de 7 dias do Codex também venceu → Codex vira none.
  currentNow = weekSec * 1000 + 1;
  const afterWeek = await reader();
  assert.deepEqual(afterWeek.agents[1], { agent: "codex", state: "none", readAt: null, windows: [] });
});

test("comando travado e saída excessiva no agy: respeita prazo/limite, não deixa processo filho aberto e não afeta o Codex", async () => {
  const home = newDir();
  const bin = newDir();
  const futureSec = Math.floor((NOW + 3600_000) / 1000);
  putFile(
    home,
    ".codex/sessions/2026/12/29/vivo.jsonl",
    JSON.stringify({
      timestamp: new Date(NOW - 2_000).toISOString(),
      payload: { rate_limits: { primary: { used_percent: 12, window_minutes: 300, resets_at: futureSec } } },
    }) + "\n",
  );

  // 1) Comando travado que abre um subprocesso filho (como o language_server do agy).
  const parentPidFile = join(bin, "parent.pid");
  const childPidFile = join(bin, "child.pid");
  const hungAgy = makeExe(
    join(bin, "agy-travado"),
    `#!/bin/sh
echo "$$" > "${parentPidFile}"
sleep 30 &
echo "$!" > "${childPidFile}"
wait
`,
  );

  const t0 = Date.now();
  const hungReader = createUsageReader({
    home,
    agyExecutable: hungAgy,
    agyTimeoutMs: 250,
    now: () => NOW,
  });
  const hungReport = await hungReader();
  const elapsed = Date.now() - t0;
  assert.ok(elapsed < 4_000, `demorou demais: ${elapsed} ms`);
  assert.equal(hungReport.agents[1]!.state, "ok");
  assert.equal(hungReport.agents[2]!.state, "none");

  assert.ok(existsSync(parentPidFile) && existsSync(childPidFile));
  const parentPid = Number(readFileSync(parentPidFile, "utf8").trim());
  const childPid = Number(readFileSync(childPidFile, "utf8").trim());
  // Pequena folga para o kernel finalizar a limpeza do grupo de processos.
  for (let i = 0; i < 20 && (isPidAlive(parentPid) || isPidAlive(childPid)); i++) await pause(25);
  assert.equal(isPidAlive(parentPid), false, "processo pai do agy travado ficou aberto");
  assert.equal(isPidAlive(childPid), false, "processo filho do agy travado ficou aberto");

  // 2) Comando que despeja bytes além do limite também é encerrado e retorna none.
  const floodPidFile = join(bin, "flood.pid");
  const floodAgy = makeExe(
    join(bin, "agy-flood"),
    `#!/bin/sh
echo "$$" > "${floodPidFile}"
yes '{"lixo":1234567890}' | head -c 200000
sleep 10
`,
  );
  const floodReader = createUsageReader({
    home,
    agyExecutable: floodAgy,
    agyMaxOutputBytes: 4096,
    agyTimeoutMs: 3_000,
    now: () => NOW,
  });
  const floodReport = await floodReader();
  assert.equal(floodReport.agents[2]!.state, "none");
  const floodPid = Number(readFileSync(floodPidFile, "utf8").trim());
  for (let i = 0; i < 20 && isPidAlive(floodPid); i++) await pause(25);
  assert.equal(isPidAlive(floodPid), false, "processo flood do agy ficou aberto");
});

test("agy: login em arquivo que só a aba conhece (.bashrc) vale também para o relógio; sem a opção, não repete", async () => {
  for (const [rc, expected, calls] of [["export AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1\n", "ok", ["sem", "com", "com"]], ["", "none", ["sem", "sem"]]] as const) {
    const home = newDir();
    const log = join(home, "chamadas");
    writeFileSync(join(home, ".bashrc"), rc);
    const agy = join(home, "agy");
    writeFileSync(agy, `#!/bin/sh
if [ -n "$AGY_CLI_FORCE_FILE_TOKEN_STORAGE" ]; then echo com >> "${log}"; else echo sem >> "${log}"; exit 1; fi
printf '%s' '{"command":{"data":{"groups":[{"name":"Gemini Models","buckets":[{"name":"Weekly Limit Remaining","window":"weekly","remaining_fraction":0.88}]}]}}}'
`);
    chmodSync(agy, 0o755);
    const read = createUsageReader({ home, env: { PATH: "/usr/bin:/bin" }, shell: "/bin/bash", shellArgs: [], agyExecutable: agy, agyCacheMs: 0 });
    for (let i = 0; i < 2; i++) assert.equal((await read()).agents.find((a) => a.agent === "agy")!.state, expected);
    assert.deepEqual(readFileSync(log, "utf8").trim().split("\n"), calls);
  }
});

test("agy: opção tirada do .bashrc deixa de valer em até 1 hora, ou já na primeira falha", async () => {
  const home = newDir();
  const log = join(home, "chamadas");
  writeFileSync(join(home, ".bashrc"), "export AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1\n");
  const agy = join(home, "agy");
  writeFileSync(agy, `#!/bin/sh
if [ -z "$AGY_CLI_FORCE_FILE_TOKEN_STORAGE" ]; then echo sem >> "${log}"; exit 1; fi
echo com >> "${log}"; [ -e "${home}/quebrado" ] && exit 1
printf '%s' '{"command":{"data":{"groups":[{"name":"Gemini Models","buckets":[{"name":"Weekly Limit Remaining","window":"weekly","remaining_fraction":0.88}]}]}}}'
`);
  chmodSync(agy, 0o755);
  let now = 1_000_000;
  const read = createUsageReader({ home, env: { PATH: "/usr/bin:/bin" }, shell: "/bin/bash", shellArgs: [], agyExecutable: agy, agyCacheMs: 0, now: () => now });
  const state = async () => (await read()).agents.find((a) => a.agent === "agy")!.state;
  assert.equal(await state(), "ok");
  writeFileSync(join(home, ".bashrc"), "");
  now += 60 * 60_000;
  assert.equal(await state(), "none");
  writeFileSync(join(home, ".bashrc"), "export AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1\n");
  assert.equal(await state(), "ok");
  writeFileSync(join(home, "quebrado"), "");
  assert.equal(await state(), "none");
  rmSync(join(home, "quebrado"));
  assert.equal(await state(), "ok");
  assert.deepEqual(readFileSync(log, "utf8").trim().split("\n"), ["sem", "com", "sem", "sem", "com", "com", "sem", "com"]);
});
