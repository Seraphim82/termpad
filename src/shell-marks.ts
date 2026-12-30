/**
 * O que o PowerShell da aba conta ao TermPad (roteiro 3.0, item 1): se está parado, que programa roda e em que pasta está.
 *
 * O Windows não tem "programa em primeiro plano no terminal" nem um jeito simples de ler a pasta de outro processo. Quem conta
 * é o próprio shell, pelos marcadores OSC 133 dos blocos, sempre com a chave da sessão: texto impresso por um programa ou por
 * um `Get-Content` não tem a chave e é ignorado. Sem marcador (cmd, Git Bash, modo restrito), a aba nunca é dada como parada.
 */
import { win32 } from "node:path";
import { createOscReader } from "./osc-status.ts";

const MAX_MARK_LEN = 8 * 1024;

type Mark = { kind: "A" | "C"; ready: boolean; cwd: string | null; cmd: string };

function parseMark(body: string, key: string): Mark | null {
  const parts = body.split(";");
  const kind = parts.shift();
  if (kind !== "A" && kind !== "C") return null;
  const fields = new Map<string, string>();
  for (const p of parts) {
    const eq = p.indexOf("=");
    if (eq <= 0 || fields.has(p.slice(0, eq))) return null;
    fields.set(p.slice(0, eq), p.slice(eq + 1));
  }
  if (fields.get("k") !== key) return null;
  const d = fields.get("d") ?? "";
  const cwd = /^[A-Za-z0-9+/]+={0,2}$/.test(d) ? Buffer.from(d, "base64").toString("utf8") : "";
  // eslint-disable-next-line no-control-regex
  const badCwd = !cwd || /[\u0000-\u001f]/.test(cwd) || !win32.isAbsolute(cwd);
  const cmd = (fields.get("cmd") ?? "").replace(/%([0-9A-Fa-f]{2})/g, (_m, h: string) => String.fromCharCode(parseInt(h, 16)));
  return { kind, ready: fields.get("r") === "1", cwd: badCwd ? null : cwd, cmd };
}

/** `& 'C:\\x\\claude.exe' --model opus` → `claude --model opus`. Numa linha com vários comandos, vale o que abre uma IA. */
export function normalizeCommand(line: string, isAgent: (name: string) => boolean): string {
  const all = line.split(/&&|\|\||[;|\r\n]/).map((part) => {
    const m = /^\s*(?:[&.]\s*)?(?:'([^']*)'|"([^"]*)"|(\S+))(.*)$/s.exec(part);
    if (!m) return "";
    const name = win32.basename(m[1] ?? m[2] ?? m[3] ?? "").replace(/\.(exe|cmd|bat|ps1)$/i, "").toLowerCase();
    return (name + (m[4] ?? "")).trim();
  }).filter(Boolean);
  return all.find((c) => isAgent(c.split(/\s/)[0]!)) ?? all[0] ?? "";
}

export class ShellMarks {
  private readonly reader: { feed(chunk: string): Mark[] };
  private readonly isAgent: (name: string) => boolean;
  /** Parado no prompt, esperando um comando. */
  idle = false;
  /** Última pasta informada; null = nunca informou ou não é uma pasta do disco (registro, certificados). */
  cwd: string | null = null;
  /** Comando em andamento, já sem caminho nem ".exe". Pode conter o pedido da pessoa: nunca registrar. */
  command = "";
  /** A linha tem um comando só. Em `claude; cmd`, a IA pode já ter dado lugar a outro terminal sem o PowerShell contar. */
  single = true;

  constructor(key: string, isAgent: (name: string) => boolean) {
    this.isAgent = isAgent;
    this.reader = createOscReader("\x1b]133;", MAX_MARK_LEN, (body) => parseMark(body, key));
  }

  get program(): string | undefined {
    return this.command.split(/\s/)[0] || undefined;
  }

  feed(chunk: string): void {
    for (const m of this.reader.feed(chunk)) {
      if (m.kind === "C") {
        this.idle = false;
        this.command = normalizeCommand(m.cmd, this.isAgent);
        this.single = !/&&|\|\||[;|\r\n]/.test(m.cmd.trim());
      } else {
        this.idle = m.ready;
        this.cwd = m.cwd;
        this.command = "";
      }
    }
  }
}
