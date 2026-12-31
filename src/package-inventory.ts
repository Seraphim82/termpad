/** Portable package inventory. Links are measured by their literal target, never followed. */
import { createHash } from 'node:crypto';
import { lstatSync, readdirSync, readFileSync, readlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { assertRealPath } from './package-preserve.ts';

export const INVENTORY = 'inventario.json';
export type Entry = { path: string; size: number; sha256: string; kind: 'file' | 'symlink' };
export function ignored(path: string): boolean {
  return path.split('/').some(p => p === '.DS_Store' || p === '__pycache__') || /(^|\/)node_modules\/\.cache(\/|$)/.test(path);
}
export function measure(root: string, path: string): Entry {
  const file = join(root, path), stat = lstatSync(file);
  if (!stat.isFile() && !stat.isSymbolicLink()) throw Error('Unsupported file: '+path);
  const data = stat.isSymbolicLink() ? Buffer.from(readlinkSync(file)) : readFileSync(file);
  return { path, size: data.length, sha256: createHash('sha256').update(data).digest('hex'), kind: stat.isSymbolicLink() ? 'symlink' : 'file' };
}
export function walk(root: string, prefix = ''): string[] {
  return readdirSync(join(root, prefix), {withFileTypes:true}).flatMap(e => {
    const path = prefix ? `${prefix}/${e.name}` : e.name;
    if (ignored(path)) return [];
    return e.isDirectory() ? [path, ...walk(root, path)] : [path];
  });
}
export function writeInventory(root: string): void {
  const files = walk(root).filter(p => p !== INVENTORY && p !== 'pacote.json' && !lstatSync(join(root,p)).isDirectory()).sort().map(p => measure(root,p));
  writeFileSync(join(root, INVENTORY), JSON.stringify({version:1, files}, null, 2)+'\n');
}
export function readInventory(root: string): Map<string, Entry> {
  assertRealPath(join(root, INVENTORY), root);
  const value = JSON.parse(readFileSync(join(root, INVENTORY), 'utf8'));
  if (value?.version !== 1 || !Array.isArray(value.files)) throw Error('Invalid inventory');
  const result = new Map<string, Entry>(), folded = new Set<string>();
  for (const e of value.files) {
    // Reject Windows drive/UNC, traversal, alternate streams and ambiguous Windows names on every host.
    if (!e || typeof e.path !== 'string' || e.path.split('/').some((p: string) => !p || p === '.' || p === '..' || /[\\:\x00-\x1f<>"|?*]/.test(p) || /[. ]$/.test(p) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(p)) ||
        e.path === INVENTORY || e.path === 'pacote.json' || ignored(e.path) || typeof e.sha256 !== 'string' || !Number.isSafeInteger(e.size) || e.size < 0 || !/^[a-f0-9]{64}$/.test(e.sha256) || !['file','symlink'].includes(e.kind) || folded.has(e.path.toLowerCase())) throw Error('Invalid inventory entry');
    folded.add(e.path.toLowerCase()); result.set(e.path, e);
  }
  for (const path of result.keys()) {
    const parts = path.split('/'); parts.pop();
    while (parts.length) { if (folded.has(parts.join('/').toLowerCase())) throw Error('Inventory file used as directory'); parts.pop(); }
  }
  return result;
}
