/**
 * "Novo projeto" (roteiro 2.6, item 9, parte B): cria a pasta e põe nela as instruções da entrevista
 * (Grill me, de Matt Pocock, MIT) e da montagem da operação. Nada é instalado fora dessa pasta, e uma pasta
 * que já existe nunca é usada nem alterada.
 */
import { cpSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";

export const PROJECTS_FOLDER = "Projetos";
const MAX_NAME = 60;

export type NewProject = { ok: true; path: string; folder: string } | { ok: false; error: "invalid_name" | "exists" | "failed" };

/** "Loja da Ana" → "loja-da-ana". null = não sobrou nome (só símbolos, vazio, comprido demais). */
export function projectSlug(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.trim().length === 0 || raw.trim().length > MAX_NAME) return null;
  const slug = raw.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return slug || null;
}

/** `base`: pasta da pessoa; `kit`: pasta `projeto/` desta instalação. */
export function createProject(o: { base: string; kit: string }, name: unknown): NewProject {
  const slug = projectSlug(name);
  if (!slug) return { ok: false, error: "invalid_name" };
  const path = join(o.base, PROJECTS_FOLDER, slug);
  try {
    mkdirSync(join(o.base, PROJECTS_FOLDER), { recursive: true });
    mkdirSync(path); // sem `recursive`: falha se já existir, mesmo com dois pedidos juntos
  } catch (err) {
    return { ok: false, error: (err as NodeJS.ErrnoException).code === "EEXIST" ? "exists" : "failed" };
  }
  try {
    cpSync(o.kit, join(path, ".claude", "skills"), { recursive: true });
  } catch {
    // Só some a pasta que acabou de nascer aqui.
    rmSync(path, { recursive: true, force: true });
    return { ok: false, error: "failed" };
  }
  return { ok: true, path, folder: `~/${PROJECTS_FOLDER}/${slug}` };
}
