/**
 * Idioma do instalador e do comando `termpad`: português ou inglês (para todos os outros idiomas).
 * O texto fica em pares no próprio lugar: tr("português", "inglês").
 *
 * Sem escolha, vale o português. Quem começa a conversa (setup, termpad, TermPad.app) descobre o idioma e passa
 * adiante por TERMPAD_LANG; o escolhido na instalação fica em ~/.termpad/idioma, porque uma aba do iPad não
 * herda o idioma do computador.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

export type Idioma = "pt" | "en";

let current: Idioma = process.env.TERMPAD_LANG === "en" ? "en" : "pt";

export function tr(pt: string, en: string): string {
  return current === "en" ? en : pt;
}

export function idioma(): Idioma {
  return current;
}

/** Vale para este processo e para os que ele abrir. */
export function setIdioma(lang: Idioma): void {
  current = lang;
  process.env.TERMPAD_LANG = lang;
}

/** "pt_BR.UTF-8" e "pt-PT" → pt; vazio, "C" e "C.UTF-8" (nenhum idioma escolhido) → null; o resto → en. */
export function idiomaFrom(locale: string | undefined): Idioma | null {
  const l = locale?.trim().toLowerCase();
  return !l || /^(c|posix)(\.|$)/.test(l) ? null : /^pt([-_.@]|$)/.test(l) ? "pt" : "en";
}

/** Ordem: escolha explícita, idioma da instalação, idioma do sistema, português. */
export function detectIdioma(
  env: NodeJS.ProcessEnv,
  saved: string | undefined,
  // O Windows não usa LANG: vale o idioma da conta.
  windowsLocale = process.platform === "win32" ? Intl.DateTimeFormat().resolvedOptions().locale : "",
): Idioma {
  const pick = (v: string | undefined) => (v === "pt" || v === "en" ? v : null);
  return pick(env.TERMPAD_LANG) ?? pick(saved?.trim()) ?? idiomaFrom(env.LC_ALL || env.LC_MESSAGES || env.LANG || windowsLocale) ?? "pt";
}

const fileFor = (home: string) => join(home, ".termpad", "idioma");

export function savedIdioma(home = homedir()): string | undefined {
  try {
    return readFileSync(fileFor(home), "utf8");
  } catch {
    return undefined;
  }
}

export function saveIdioma(lang: Idioma, home = homedir()): void {
  mkdirSync(dirname(fileFor(home)), { recursive: true, mode: 0o700 });
  writeFileSync(fileFor(home), `${lang}\n`, { mode: 0o600 });
}
