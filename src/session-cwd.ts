/**
 * Pasta inicial de uma aba nova (item 8, workspaces).
 *
 * O app pode pedir que uma sessão NOVA nasça numa pasta (`cwd` no /ws). A pasta só vale se estiver
 * dentro da raiz de arquivos (`filesDir`), fora dos itens protegidos e existir como diretório; a
 * checagem é a mesma do navegador de arquivos (léxica + realpath, bloqueia `..` e symlink que
 * escapa). Qualquer dúvida = recusa, e a aba abre na pasta padrão (fail-closed). Nada é digitado no
 * terminal: o shell só nasce naquela pasta.
 */
import { statSync } from "node:fs";
import { resolveInsideRoot } from "./safe-path.ts";

export type SessionCwd =
  /** Nada pedido: pasta padrão, sem aviso. */
  | { kind: "none" }
  | { kind: "ok"; cwd: string }
  /** Pediu e não pode (fora da raiz, protegida, não existe, não é pasta, sem raiz): pasta padrão + aviso. */
  | { kind: "refused" };

export function resolveSessionCwd(filesDir: string | undefined, raw: string | null | undefined): SessionCwd {
  if (raw === null || raw === undefined || raw === "") return { kind: "none" };
  if (!filesDir) return { kind: "refused" };
  const r = resolveInsideRoot(filesDir, raw, { allowRoot: true });
  if (!r.ok) return { kind: "refused" };
  try {
    if (!statSync(r.realTarget).isDirectory()) return { kind: "refused" };
  } catch {
    return { kind: "refused" };
  }
  return { kind: "ok", cwd: r.realTarget };
}
