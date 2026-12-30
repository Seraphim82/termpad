/** Keep the complete old tree: path-only manifests cannot detect edited shipped files.
 * Renaming never dereferences links, including dangling links and Windows junctions. */
import { lstatSync, renameSync } from 'node:fs';
import { join, resolve, dirname, relative, sep } from 'node:path';

export function present(path: string): boolean {
  try { lstatSync(path); return true; } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw e;
  }
}

/** Refuse a linked root and, when a root is supplied, every link inside that tree. */
export function assertRealPath(path: string, root: string = path): void {
  const absolute = resolve(path);
  let current = dirname(resolve(root));
  for (const part of relative(current, absolute).split(sep).filter(Boolean)) {
    current = join(current, part);
    if (present(current) && lstatSync(current).isSymbolicLink()) throw new Error('Linked installation path: '+current);
  }
}

export function preservePrevious(project: string, previous: string, external: boolean, log: (line: string) => void): string {
  const base = external ? `${project}-anterior` : join(project, '.termpad-anterior');
  let kept = base;
  for (let i = 2; present(kept); i++) kept = `${base}-${i}`;
  renameSync(previous, kept);
  log(`Arquivos anteriores preservados / Previous files preserved: ${kept}`);
  return kept;
}
