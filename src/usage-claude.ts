/**
 * Quanto do plano do Claude já foi usado (roteiro 2.6, item 5). Quem responde é o próprio Claude Code, pelo comando
 * `/usage`: não chama modelo nenhum (0 rodadas, custo 0) e não gasta cota. Sai em inglês, em texto, e daqui só
 * saem números e horas.
 */
import type { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import { cachedCommand, execUsageCommand, findAgentExecutable, isExecutableFileFor, type UsageSource, type UsageWindow } from "./usage.ts";

/** Sem gravar conversa e sem carregar configurações, hooks nem MCP da pessoa: consultar não pode ter efeito nenhum. */
export const CLAUDE_USAGE_ARGS: readonly string[] = [
  "-p", "/usage", "--output-format", "json", "--no-session-persistence", "--setting-sources", "", "--strict-mcp-config",
];

const LABELS: readonly [RegExp, string, number][] = [
  [/^Current session$/i, "5 h", 5 * 3_600_000],
  [/^Current week \(all models\)$/i, "7 dias", 7 * 86_400_000],
];
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const HOUR = 3_600_000;

/** Quanto o relógio de parede de `zone` está adiantado em relação ao UTC neste instante (ms). */
function zoneOffset(at: number, zone: string): number {
  const p: Record<string, number> = {};
  const fmt = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" });
  for (const { type, value } of fmt.formatToParts(at)) p[type] = Number(value);
  return Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!) - Math.floor(at / 60_000) * 60_000;
}

/** "Dec 29 at 10:20pm (America/Sao_Paulo)" ou "Dec 29, 10:20pm (…)", conforme a versão → instante. O texto não traz o ano: vale o mais perto de agora. */
export function parseReset(text: string, now: number): number | null {
  const m = /^([A-Z][a-z]{2}) (\d{1,2})(?: at|,) (\d{1,2})(?::(\d{2}))?\s*(am|pm) \(([\w/+-]{1,40})\)$/i.exec(text.trim());
  if (!m) return null;
  const month = MONTHS.indexOf(m[1]!.toLowerCase());
  const day = Number(m[2]), hour = Number(m[3]), minute = Number(m[4] ?? 0);
  if (month < 0 || day < 1 || day > 31 || hour < 1 || hour > 12 || minute > 59) return null;
  const h24 = (hour % 12) + (m[5]!.toLowerCase() === "pm" ? 12 : 0);
  try {
    const year = new Date(now).getUTCFullYear();
    const at = [year - 1, year, year + 1].map((y) => {
      const wall = Date.UTC(y, month, day, h24, minute);
      return wall - zoneOffset(wall - zoneOffset(wall, m[6]!), m[6]!); // a 2ª conta acerta a virada do horário de verão
    });
    return at.reduce((a, b) => (Math.abs(b - now) < Math.abs(a - now) ? b : a));
  } catch {
    return null; // fuso desconhecido
  }
}

/** Saída JSON do comando → janelas. Vazio = sem informação (sem plano, sem login ou formato novo). */
export function parseClaudeUsage(output: string, now: number): UsageWindow[] {
  let text: unknown;
  try {
    const v: unknown = JSON.parse(output);
    const last = Array.isArray(v) ? v.findLast((x) => x?.type === "result") : v;
    if ((last as { is_error?: unknown } | null)?.is_error) return [];
    text = (last as { result?: unknown } | null)?.result;
  } catch {
    return [];
  }
  if (typeof text !== "string") return [];
  const out: UsageWindow[] = [];
  for (const line of text.split("\n").slice(0, 20)) {
    const m = /^([^:]{1,60}): (\d{1,3}(?:\.\d+)?)% used\b(.*)$/.exec(line.trim());
    const known = m && LABELS.find(([re]) => re.test(m[1]!));
    if (!known || out.some((w) => w.label === known[1])) continue;
    const reset = /· resets (.+)$/.exec(m[3]!);
    const resetsAt = reset ? parseReset(reset[1]!, now) : null;
    // Já renovou, ou renova depois do que a janela permite: a leitura não vale.
    if (resetsAt !== null && (resetsAt <= now || resetsAt > now + known[2] + HOUR)) continue;
    out.push({ label: known[1], usedPercent: Math.min(100, Number(m[2])), resetsAt });
  }
  return out;
}

/** O Claude Code abre um processo inteiro por consulta (~1,3 s): uma a cada 5 minutos basta. */
export const CLAUDE_CACHE_MS = 5 * 60_000 - 5_000;

export function createClaudeUsage(opts: {
  home?: string;
  env?: NodeJS.ProcessEnv;
  shell?: string;
  shellArgs?: string[];
  now?: () => number;
  timeoutMs?: number;
  platform?: NodeJS.Platform;
  isExecutable?: (path: string) => boolean;
  spawnImpl?: typeof spawn;
}): UsageSource {
  const platform = opts.platform ?? process.platform;
  return cachedCommand({
    clock: opts.now ?? Date.now,
    cacheMs: CLAUDE_CACHE_MS,
    errorCacheMs: 60_000,
    isExecutable: (p) => isExecutableFileFor(p, platform, opts.isExecutable),
    find: () => findAgentExecutable("claude", opts),
    // Fora de qualquer projeto: a consulta não lê o CLAUDE.md nem as regras da pasta do serviço.
    run: (executable) =>
      execUsageCommand({
        executable,
        args: CLAUDE_USAGE_ARGS,
        cwd: tmpdir(),
        env: opts.env,
        home: opts.home,
        timeoutMs: opts.timeoutMs ?? 15_000,
        platform,
        isExecutable: opts.isExecutable,
        spawnImpl: opts.spawnImpl,
      }),
    parse: (stdout, readAt) => {
      const windows = parseClaudeUsage(stdout, readAt);
      return windows.length > 0 ? { readAt, windows } : null;
    },
  });
}
