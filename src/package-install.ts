/** Shared entry point for downloaded shell/.pkg payloads; runs with the NEW runtime. */
import { realpathSync, renameSync } from 'node:fs';
import { resolve, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertRealPath, present } from './package-preserve.ts';
import { finishUpdate, isWorkDir } from './package-update.ts';

export async function installPrepared(project: string, work: string): Promise<boolean> {
  project = resolve(project); work = resolve(work);
  if (process.env.TERMPAD) throw new Error("Execute o instalador fora de uma aba do TermPad.");
  assertRealPath(project); assertRealPath(work); assertRealPath(join(work, 'termpad'));
  if (!isWorkDir(work, project)) throw new Error('Invalid package work directory');
  if (present(project)) return finishUpdate(project, work, console.log);
  renameSync(join(work, 'termpad'), project);
  return true;
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [project, work] = process.argv.slice(2);
  if (!project || !work || dirname(resolve(project)) !== dirname(resolve(work))) process.exitCode = 1;
  else try { if (!(await installPrepared(project, work))) process.exitCode = 1; }
  catch { console.error('Não foi possível instalar. Pastas preservadas para recuperação.'); process.exitCode = 1; }
}
