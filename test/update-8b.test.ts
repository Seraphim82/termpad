import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Maintenance } from '../src/maintenance.ts';
test('retoma bloqueio sem pid vencido sem permitir finish do dono anterior', () => {
 const dir = mkdtempSync(join(tmpdir(), '8b-')); let now = 1000;
 try {
 const a = new Maintenance(dir, () => now); assert.equal(a.acquire().started, true);
 now += 121000;
 const b = new Maintenance(dir, () => now); assert.equal(b.acquire().started, true);
 a.finish(); assert.equal(new Maintenance(dir, () => now).acquire().started, false);
 } finally { rmSync(dir, { recursive: true, force: true }); }
});

import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, existsSync, readdirSync } from 'node:fs';
import { prepareGitUpdate } from '../src/update-all.ts';
import { applyGitUpdate } from '../src/git-update.ts';
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore','pipe','pipe'] }).trim();
for (const failure of ['', 'fetch', 'merge', 'old-modules', 'new-modules', 'service']) test(`preserva stash, ramo, configuração, hook e ignorados: ${failure || 'sucesso'}`, async () => {
 const root = mkdtempSync(join(tmpdir(), '8b-git-')); const remote = join(root, 'remote'), local = join(root, 'local'); mkdirSync(remote);
 try {
 git(remote, 'init', '-b', 'main'); git(remote, 'config', 'user.name', 'Teste'); git(remote, 'config', 'user.email', 'teste@example.invalid');
 writeFileSync(join(remote, 'tracked'), 'antigo'); writeFileSync(join(remote, '.gitignore'), 'node_modules\nignored\n'); git(remote, 'add', '.'); git(remote, 'commit', '-m', 'base'); git(root, 'clone', remote, local);
 git(local, 'config', 'user.name', 'Teste'); git(local, 'config', 'user.email', 'teste@example.invalid');
 writeFileSync(join(local, 'tracked'), 'stash'); git(local, 'stash', 'push'); const stash = git(local, 'rev-parse', 'refs/stash');
 git(local, 'branch', 'ramo-pessoal'); git(local, 'config', 'custom.pessoal', 'preservar'); writeFileSync(join(local, '.git', 'hooks', 'pessoal'), 'hook');
 writeFileSync(join(local, 'ignored'), 'ignorado'); writeFileSync(join(local, 'untracked'), 'novo pessoal'); mkdirSync(join(local, 'node_modules')); writeFileSync(join(local, 'node_modules', 'value'), 'antigo');
 const before = git(local, 'rev-parse', 'HEAD'); writeFileSync(join(remote, 'tracked'), 'novo'); git(remote, 'commit', '-am', 'novo');
 const work = await prepareGitUpdate(local, () => {}, (next) => { mkdirSync(join(next, 'node_modules')); writeFileSync(join(next, 'node_modules', 'value'), 'novo'); });
 let restarts = 0;
 const ok = await applyGitUpdate(local, work!, async () => { restarts++; return failure !== 'service' || restarts > 1; }, phase => { if (phase === failure) throw Error('falha simulada'); });
 assert.equal(ok, !failure);
 assert.equal(readFileSync(join(local, 'tracked'), 'utf8'), failure ? 'antigo' : 'novo');
 assert.equal(readFileSync(join(local, 'node_modules', 'value'), 'utf8'), failure ? 'antigo' : 'novo');
 assert.equal(git(local, 'rev-parse', 'refs/stash'), stash); assert.equal(git(local, 'rev-parse', 'ramo-pessoal'), before);
 assert.equal(git(local, 'config', 'custom.pessoal'), 'preservar'); assert.equal(readFileSync(join(local, '.git', 'hooks', 'pessoal'), 'utf8'), 'hook');
 assert.equal(readFileSync(join(local, 'ignored'), 'utf8'), 'ignorado'); assert.equal(readFileSync(join(local, 'untracked'), 'utf8'), 'novo pessoal');
 assert.deepEqual(readdirSync(root).sort(), ['local','remote']);
 } finally { rmSync(root, { recursive: true, force: true }); }
});

test('pid morto e prazo máximo liberam o bloqueio, mesmo com pid vivo', () => {
 const dir = mkdtempSync(join(tmpdir(), '8b-lock-')); let now = 1000;
 try {
 const a = new Maintenance(dir, () => now); a.acquire();
 const file = join(dir, 'maintenance.json');
 const deadPid = Number(execFileSync(process.execPath, ['-e', 'console.log(process.pid)'], { encoding: 'utf8' }));
 writeFileSync(file, JSON.stringify({ owner: a.owner, startedAt: now, pid: deadPid }));
 const b = new Maintenance(dir, () => now); assert.equal(b.acquire().started, true); b.claim();
 a.finish(); assert.equal(new Maintenance(dir, () => now).acquire().started, false);
 now += 3600001; const c = new Maintenance(dir, () => now); assert.equal(c.acquire().started, true);
 b.finish(); assert.equal(new Maintenance(dir, () => now).acquire().started, false);
 } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('página escondida não consome resultado; polling exige pedido local válido', async (t) => {
 // @ts-ignore módulo do navegador
 const { createUpdateAllUI } = await import('../public/update-all.js');
 const savedDoc = Object.getOwnPropertyDescriptor(globalThis, 'document');
 const savedStore = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
 const doc = { hidden: true, addEventListener() {} }; const store = new Map(); let poll: () => void = () => {}; let calls = 0;
 Object.defineProperty(globalThis, 'document', { configurable: true, value: doc });
 Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (k: string) => store.get(k), removeItem: (k: string) => store.delete(k) } });
 t.mock.method(globalThis, 'setInterval', (fn: () => void) => { poll = fn; return 0 as never; });
 try {
 const ui = createUpdateAllUI(async () => { calls++; return { ok: true, json: async () => ({ result: null }) }; });
 await ui.checkResult(); assert.equal(calls, 0);
 doc.hidden = false; poll(); assert.equal(calls, 0);
 store.set('termpad-update-pending', String(Date.now() - 1200001)); poll(); assert.equal(calls, 0);
 store.set('termpad-update-pending', String(Date.now())); poll(); await new Promise(r => setImmediate(r)); assert.equal(calls, 1);
 doc.hidden = true; poll(); assert.equal(calls, 1);
 } finally {
 if (savedDoc) Object.defineProperty(globalThis, 'document', savedDoc); else Reflect.deleteProperty(globalThis, 'document');
 if (savedStore) Object.defineProperty(globalThis, 'localStorage', savedStore); else Reflect.deleteProperty(globalThis, 'localStorage');
 }
});

test('arquivo novo que colide é preservado e impede troca; journal interrompido explica recuperação', async () => {
 const root = mkdtempSync(join(tmpdir(), '8b-collision-')); const remote = join(root,'remote'), local = join(root,'local'); mkdirSync(remote);
 try {
 git(remote,'init','-b','main'); git(remote,'config','user.name','Teste'); git(remote,'config','user.email','teste@example.invalid');
 writeFileSync(join(remote,'base'),'base'); git(remote,'add','.'); git(remote,'commit','-m','base'); git(root,'clone',remote,local);
 const before=git(local,'rev-parse','HEAD'); writeFileSync(join(remote,'pessoal'),'publicado'); git(remote,'add','.'); git(remote,'commit','-m','novo');
 writeFileSync(join(local,'pessoal'),'meu arquivo');
 const work=await prepareGitUpdate(local,()=>{},()=>{});
 assert.equal(await applyGitUpdate(local,work!,async()=>{assert.fail('não deve reiniciar');}),false);
 assert.equal(git(local,'rev-parse','HEAD'),before); assert.equal(readFileSync(join(local,'pessoal'),'utf8'),'meu arquivo');
 writeFileSync(join(local,'.git','termpad-update.json'),JSON.stringify({before}));
 await assert.rejects(prepareGitUpdate(local,()=>{},()=>{}),/interrompida.*reset --keep/);
 } finally { rmSync(root,{recursive:true,force:true}); }
});

test('dois processos retomando bloqueio vencido: só um ganha', async () => {
 const { execFile } = await import('node:child_process');
 const dir = mkdtempSync(join(tmpdir(), '8b-race-'));
 try {
 writeFileSync(join(dir,'maintenance.json'),JSON.stringify({owner:'antigo',startedAt:1}));
 const source = `import { Maintenance } from ${JSON.stringify(new URL('../src/maintenance.ts',import.meta.url).href)}; console.log(JSON.stringify(new Maintenance(${JSON.stringify(dir)}).acquire()));`;
 const run = () => new Promise<string>((resolve,reject)=>execFile(process.execPath,['--input-type=module','-e',source],(err,out)=>err?reject(err):resolve(out)));
 const results = (await Promise.all([run(),run()])).map(s=>JSON.parse(s));
 assert.equal(results.filter(r=>r.started).length,1);
 } finally { rmSync(dir,{recursive:true,force:true}); }
});
