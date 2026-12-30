/** Troca no lugar: preserva .git, arquivos pessoais e dependências anteriores. */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { UpdateError } from './package-update.ts';
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_TERMINAL_PROMPT: '0' }, stdio: ['ignore','pipe','pipe'] }).trim();
export async function applyGitUpdate(project: string, work: string, restart: () => Promise<boolean>, step: (phase: string) => void = () => {}): Promise<boolean> {
 const next = join(work, 'termpad');
 const before = readFileSync(join(work, 'before'), 'utf8');
 const journal = join(project, '.git', 'termpad-update.json');
 const modules = join(project, 'node_modules'), old = join(project, '.git', 'termpad-node-modules');
 if (existsSync(journal)) throw new UpdateError('Uma atualização foi interrompida. No computador, confira .git/termpad-update.json e restaure o commit e as dependências indicados antes de tentar novamente.');
 let changed = false, moved = false, installed = false;
 try {
  if (git(project, 'rev-parse', 'HEAD') !== before || git(project, 'status', '--porcelain', '--untracked-files=no')) throw new Error('alterações locais');
  git(project, 'fetch', '--no-tags', next, 'HEAD'); step('fetch');
  writeFileSync(journal, JSON.stringify({ before, modules: 'termpad-node-modules' }), { mode: 0o600 });
  git(project, 'merge', '--ff-only', 'FETCH_HEAD'); changed = true; step('merge');
  if (existsSync(modules)) { renameSync(modules, old); moved = true; step('old-modules'); }
  if (existsSync(join(next, 'node_modules'))) { renameSync(join(next, 'node_modules'), modules); installed = true; step('new-modules'); }
  if (!await restart()) throw Error('serviço');
  rmSync(old, { recursive: true, force: true }); rmSync(journal, { force: true });
  return true;
 } catch {
  try {
   if (changed) git(project, 'reset', '--keep', before);
   if (installed) rmSync(modules, { recursive: true, force: true });
   if (moved) renameSync(old, modules);
   if (changed) await restart();
   rmSync(journal, { force: true });
  } catch { throw new UpdateError('A volta foi interrompida. Confira .git/termpad-update.json no computador antes de tentar novamente.'); }
  return false;
 } finally { rmSync(work, { recursive: true, force: true }); }
}
