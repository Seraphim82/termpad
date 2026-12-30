/** Restore personal files using a content inventory; keep the complete tree whenever uncertain. */
import { chmodSync, copyFileSync, constants, lstatSync, mkdirSync, readlinkSync, renameSync, rmSync, symlinkSync } from 'node:fs';
import { join, resolve, dirname, relative, sep } from 'node:path';
import { INVENTORY, measure, readInventory, walk } from './package-inventory.ts';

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

/** Only called after the new service has answered. Until all copies verify, the old tree is untouched. False = whole tree kept aside. */
export function restorePrevious(project: string, previous: string, external: boolean, log: (line: string) => void,
  deps: { copy?: typeof copyFileSync } = {}): boolean {
  let kept: string | undefined;
  try {
    assertRealPath(project); assertRealPath(previous);
    const inventory = readInventory(previous);
    const paths = walk(previous);
    const parents = new Set(paths.map(p => p.split('/').slice(0,-1).join('/')));
    const selections: {path: string; backup: boolean; directory: boolean}[] = [];
    const collides = (path: string): boolean => {
      const parts = path.split('/'); let at = project;
      for (let i = 0; i < parts.length; i++) {
        at = join(at, parts[i]!);
        if (present(at) && (i === parts.length-1 || !lstatSync(at).isDirectory() || lstatSync(at).isSymbolicLink())) return true;
      }
      return false;
    };
    for (const path of paths) {
      if (path === INVENTORY || path === 'pacote.json') continue;
      const directory = lstatSync(join(previous,path)).isDirectory();
      if (directory) {
        // Package parent directories are structural; preserve personal empty directories too.
        if (!parents.has(path)) selections.push({path, backup:collides(path), directory:true});
        continue;
      }
      const old = inventory.get(path), current = measure(previous,path);
      if (old && old.kind === current.kind && old.size === current.size && old.sha256 === current.sha256) continue;
      selections.push({path, backup:!!old || collides(path), directory:false});
    }
    const backupBase = `${project}-anterior`;
    if (selections.some(s => s.backup)) {
      kept = backupBase;
      for (let i = 2; present(kept); i++) kept = `${backupBase}-${i}`;
      mkdirSync(kept);
    }
    const created = new Set<string>();
    const copy = (path: string, root: string, directory: boolean) => {
      const parts = path.split('/'); parts.pop(); let prefix = '';
      for (const part of parts) {
        prefix = prefix ? prefix+'/'+part : part;
        assertRealPath(join(root,prefix),root);
        if (!present(join(root,prefix))) { mkdirSync(join(root,prefix), {mode:0o700}); created.add(join(root,prefix)); }
      }
      const source = join(previous,path), dest = join(root,path), stat = lstatSync(source);
      assertRealPath(dirname(dest),root);
      if (present(dest)) throw Error('Copy collision: '+path);
      if (directory) mkdirSync(dest, {mode:0o700});
      else if (stat.isSymbolicLink()) symlinkSync(readlinkSync(source),dest);
      else (deps.copy ?? copyFileSync)(source,dest,constants.COPYFILE_EXCL);
      if (!stat.isSymbolicLink()) chmodSync(dest, stat.mode & 0o7777);
      if (!directory) {
        const a = measure(previous,path), b = measure(root,path);
        if (a.kind !== b.kind || a.size !== b.size || a.sha256 !== b.sha256 || (!stat.isSymbolicLink() && (lstatSync(dest).mode & 0o7777) !== (stat.mode & 0o7777))) throw Error('Copy verification failed');
      }
    };
    for (const s of selections) copy(s.path,s.backup ? kept! : project,s.directory);
    // Restore permissions of newly created personal parents after writing their children.
    for (const root of [project, ...(kept ? [kept] : [])]) {
      const parents = new Set<string>();
      for (const s of selections.filter(s => (s.backup ? kept : project) === root)) {
        const parts = s.path.split('/'); parts.pop();
        while (parts.length) { parents.add(parts.join('/')); parts.pop(); }
      }
      for (const path of [...parents].sort((a,b)=>b.length-a.length)) {
        // Existing package directories retain the new package permissions.
        if (created.has(join(root,path))) chmodSync(join(root,path),lstatSync(join(previous,path)).mode & 0o7777);
      }
    }
    if (kept) log(`Arquivos anteriores preservados / Previous files preserved: ${kept}`);
    rmSync(previous,{recursive:true});
    return true;
  } catch {
    // Partial destinations are harmless duplicates: never delete the source on an uncertain copy.
    if (present(previous)) preservePrevious(project,previous,external,log);
    if (kept) log(`Cópias parciais preservadas: ${kept}`);
    return false;
  }
}
