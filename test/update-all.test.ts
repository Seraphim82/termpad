import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { Maintenance } from '../src/maintenance.ts';
import { prepareGitUpdate, performUpdateAll, updateAllCommand } from '../src/update-all.ts';

function temp() { return mkdtempSync(join(tmpdir(), 'termpad-all-')); }
const quiet = () => {};
test('bloqueio compartilhado persiste no reinício, espera e entrega resultado uma vez em 0600', () => {
 const dir = temp();
 try {
  let now = 1000;
  const a = new Maintenance(dir, () => now);
  assert.deepEqual(a.acquire(), { started: true });
  const b = new Maintenance(dir, () => now);
  assert.equal(b.acquire().started, false);
  a.finish('Tudo certo');
  assert.equal(statSync(join(dir, 'maintenance.json')).mode & 0o777, 0o600);
  assert.equal(b.acquire().started, false);
  assert.equal(a.takeResult()?.message, 'Tudo certo');
  assert.equal(b.takeResult(), null);
  now += 61000;
  assert.equal(a.acquire().started, true);
 } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('comando Linux sai do cgroup; Mac usa processo independente', () => {
 const linux = updateAllCommand('linux', '/node', '/worker', '/state');
 assert.equal(linux[0], 'systemd-run');
 assert.ok(linux[1].includes('--user'));
 assert.ok(linux[1].includes('/worker'));
 assert.deepEqual(updateAllCommand('darwin', '/node', '/worker', '/state'), ['/node', ['/worker', '--worker', '/state']]);
});

for (const platform of ['darwin', 'linux'] as const) test(`orquestra atualização e app: ${platform}`, async () => {
 let deployments = 0;
 const message = await performUpdateAll('/fake', {
  platform, prepare: async () => null, apply: async () => true,
  deploy: () => { deployments++; }, log: quiet,
 });
 assert.match(message, /versão mais nova/);
 assert.equal(deployments, platform === 'darwin' ? 1 : 0);
 if (platform === 'linux') assert.match(message, /Mac/);
});
test('servidor atualizado mas app falhou é resultado diferente; rollback não reinstala', async () => {
 const message = await performUpdateAll('/fake', { platform: 'darwin', prepare: async () => '/work', apply: async () => true, deploy: () => { throw Error('token privado'); }, log: quiet });
 assert.match(message, /servidor atualizado.*app.*falhou/i);
 assert.doesNotMatch(message, /token privado/);
 const rollback = await performUpdateAll('/fake', { platform: 'darwin', prepare: async () => '/work', apply: async () => false, deploy: () => assert.fail('não reinstalar'), log: quiet });
 assert.match(rollback, /anterior/);
});

function git(dir: string, ...args: string[]) { return execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim(); }
function repo() {
 const dir = temp();
 git(dir, 'init', '-b', 'main'); git(dir, 'config', 'user.name', 'Teste'); git(dir, 'config', 'user.email', 'teste@example.invalid');
 writeFileSync(join(dir, 'package.json'), '{}'); git(dir, 'add', '.'); git(dir, 'commit', '-m', 'base');
 const local = dir + '-local'; git(dir, 'clone', dir, local);
 return { dir, local, clean() { rmSync(dir, { recursive: true, force: true }); rmSync(local, { recursive: true, force: true }); } };
}
test('git prepara ao lado, mantém original, não toca quando já é atual; bloqueia alterações locais', async () => {
 const r = repo();
 try {
  assert.equal(await prepareGitUpdate(r.local, quiet, () => {}), null);
  writeFileSync(join(r.dir, 'novo'), 'novo'); git(r.dir, 'add', '.'); git(r.dir, 'commit', '-m', 'novo');
  const work = await prepareGitUpdate(r.local, quiet, () => {});
  assert.ok(work); assert.equal(existsSync(join(r.local, 'novo')), false);
  assert.equal(readFileSync(join(work!, 'termpad', 'novo'), 'utf8'), 'novo');
  rmSync(work!, { recursive: true, force: true });
  writeFileSync(join(r.local, 'pessoal'), 'preservar');
  const extra = await prepareGitUpdate(r.local, quiet, () => {});
  assert.ok(extra); rmSync(extra, { recursive: true, force: true });
  writeFileSync(join(r.local, 'package.json'), 'alterado');
  await assert.rejects(prepareGitUpdate(r.local, quiet, () => {}), /alterações locais/);
  assert.equal(readFileSync(join(r.local, 'pessoal'), 'utf8'), 'preservar');
 } finally { r.clean(); }
});
test('falha de download/dependências e histórico divergente preservam cópia Git', async () => {
 const r = repo();
 try {
  const head = git(r.local, 'rev-parse', 'HEAD');
  writeFileSync(join(r.dir, 'novo'), 'novo'); git(r.dir, 'add', '.'); git(r.dir, 'commit', '-m', 'novo');
  await assert.rejects(prepareGitUpdate(r.local, quiet, () => { throw Error('npm'); }), /dependências/);
  assert.equal(git(r.local, 'rev-parse', 'HEAD'), head);
  git(r.local, 'config', 'user.name', 'Teste'); git(r.local, 'config', 'user.email', 'teste@example.invalid');
  writeFileSync(join(r.local, 'local'), 'local'); git(r.local, 'add', '.'); git(r.local, 'commit', '-m', 'local');
  await assert.rejects(prepareGitUpdate(r.local, quiet, () => {}), /histórico/);
  git(r.local, 'remote', 'set-url', 'origin', '/nao-existe-termpad');
  await assert.rejects(prepareGitUpdate(r.local, quiet, () => {}), /baixar/);
 } finally { r.clean(); }
});

test('troca Git: falha/exception no serviço restaura código e dependências anteriores', async () => {
 const { applyGitUpdate: applyUpdate } = await import('../src/git-update.ts');
 for (const throws of [false, true]) {
  const r = repo();
  try {
   const head = git(r.local, 'rev-parse', 'HEAD');
   writeFileSync(join(r.dir, 'novo'), 'novo'); git(r.dir, 'add', '.'); git(r.dir, 'commit', '-m', 'novo');
   const work = await prepareGitUpdate(r.local, quiet, () => {});
   let starts = 0;
   assert.equal(await applyUpdate(r.local, work!, async () => {
    starts++;
    if (starts === 1) { if (throws) throw Error('falha'); return false; }
    assert.equal(git(r.local, 'rev-parse', 'HEAD'), head);
    return true;
   }), false);
   assert.equal(starts, 2);
   assert.equal(git(r.local, 'rev-parse', 'HEAD'), head);
  } finally { r.clean(); }
 }
});

test('rotas autenticadas não aceitam comando da página e consomem resultado uma vez', async () => {
 const { createServer } = await import('../src/server.ts');
 const { FakePty } = await import('./helpers.ts');
 const dir = temp();
 const maintenance = new Maintenance(dir);
 let calls = 0;
 const server = createServer({ token: 'teste-de-autorizacao', spawn: (c, r) => new FakePty(c, r), sessionTtlMs: 1000, scrollbackChars: 1000,
  updateAll: { start: async () => { calls++; return maintenance.acquire(); }, takeResult: () => maintenance.takeResult() },
 });
 await new Promise<void>((r) => server.http.listen(0, '127.0.0.1', r));
 const address = server.http.address() as import('node:net').AddressInfo;
 const base = `http://127.0.0.1:${address.port}`;
 const headers = { Authorization: 'Bearer teste-de-autorizacao' };
 try {
  for (const path of ['/api/update-all', '/api/update-all/result']) {
   assert.equal((await fetch(base + path, { method: 'POST' })).status, 401);
   assert.equal((await fetch(base + path, { method: 'POST', headers: { Authorization: 'Bearer errado' } })).status, 401);
  }
  assert.equal(calls, 0);
  const statuses = await Promise.all([1, 2].map(() => fetch(base + '/api/update-all', { method: 'POST', headers, body: '{"command":"nunca-executar"}' }).then((r) => r.status)));
  assert.deepEqual(statuses.sort(), [202, 409]);
  maintenance.finish('Tudo certo');
  const result = () => fetch(base + '/api/update-all/result', { method: 'POST', headers }).then((r) => r.json());
  assert.equal((await result()).result.message, 'Tudo certo');
  assert.equal((await result()).result, null);
  assert.equal((await fetch(base + '/api/update-all', { method: 'POST', headers })).status, 429);
 } finally { await server.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('reinstalação e atualização disputam o mesmo bloqueio e cooldown', async () => {
 const { createRedeployRunner } = await import('../src/redeploy.ts');
 const { EventEmitter } = await import('node:events');
 const dir = temp();
 let clock = 100000;
 const maintenance = new Maintenance(dir, () => clock);
 const child = new EventEmitter();
 const runner = createRedeployRunner({ command: '/fake', args: [], cwd: dir, logPath: join(dir, 'deploy.log'), maintenance,
  now: () => clock, spawn: (() => child) as never });
 try {
  assert.equal(maintenance.acquire().started, true);
  assert.equal(runner.start().started, false);
  maintenance.finish(); clock += 61000;
  assert.equal(runner.start().started, true);
  assert.equal(new Maintenance(dir, () => clock).acquire().started, false);
  child.emit('exit', 0);
  assert.equal(maintenance.acquire().started, false);
  clock += 61000;
  assert.equal(maintenance.acquire().started, true);
 } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('página explica servidor antigo, Linux e confirmação; arquivo está na lista fechada', async () => {
 // @ts-ignore módulo do navegador
 const { updateStartMessage, updatePrompt } = await import('../public/update-all.js');
 assert.match(updateStartMessage(404), /computador/);
 assert.match(updateStartMessage(409), /reinstalação/);
 assert.match(updatePrompt('linux'), /abas vão fechar.*Mac/);
 assert.match(updatePrompt('darwin'), /reinstalar.*abas vão fechar/);
 const { ROUTES } = await import('../src/static.ts');
 assert.ok(ROUTES['/update-all.js']);
});

test('trabalhador real em pasta temporária conclui depois que seu processo pai terminou', { skip: process.platform !== 'darwin' }, async () => {
 const { cpSync, symlinkSync } = await import('node:fs');
 const { fileURLToPath } = await import('node:url');
 const r = repo();
 const state = temp();
 try {
  cpSync(new URL('../src', import.meta.url), join(r.dir, 'src'), { recursive: true });
  writeFileSync(join(r.dir, '.gitignore'), 'node_modules\n');
  writeFileSync(join(r.dir, 'package.json'), '{"type":"module"}');
  writeFileSync(join(r.dir, 'src', 'ios-deploy.ts'), `
   import { realpathSync, writeFileSync } from 'node:fs';
   import { fileURLToPath } from 'node:url';
   export function readDeployResult() { return null; }
   if (realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
    await new Promise(r => setTimeout(r, 500));
    writeFileSync(${JSON.stringify(join(state, 'app-falso'))}, 'instalador falso executado');
   }
  `);
  git(r.dir, 'add', '.'); git(r.dir, 'commit', '-m', 'trabalhador de teste');
  git(r.local, 'pull', '--ff-only');
  symlinkSync(fileURLToPath(new URL('../node_modules', import.meta.url)), join(r.local, 'node_modules'), 'dir');
  const parent = join(state, 'parent.mjs');
  writeFileSync(parent, `import { createUpdateAllRunner } from ${JSON.stringify(new URL('../src/update-all.ts', import.meta.url).href)};
   const result = await createUpdateAllRunner(${JSON.stringify(r.local)}, ${JSON.stringify(state)}).start();
   if (!result.started) process.exitCode = 1;
  `);
  const { execFile } = await import('node:child_process');
  await new Promise<void>((resolve, reject) => execFile(process.execPath, [parent], { timeout: 5000 }, (err) => err ? reject(err) : resolve()));
  // O pai já saiu; a conclusão ainda depende do instalador falso que espera 500 ms.
  let result: { message: string } | null = null;
  const maintenance = new Maintenance(state);
  for (let i = 0; i < 150 && !result; i++) {
   result = maintenance.takeResult();
   if (!result) await new Promise(r => setTimeout(r, 50));
  }
  assert.ok(result, readFileSync(join(state, 'update-all.log'), 'utf8'));
  assert.match(result.message, /versão mais nova.*app reinstalado/);
  assert.equal(readFileSync(join(state, 'app-falso'), 'utf8'), 'instalador falso executado');
  assert.equal(maintenance.takeResult(), null);
 } finally { r.clean(); rmSync(state, { recursive: true, force: true }); }
});

test('npm falso executa na candidata; alterações feitas durante a preparação impedem a troca', async () => {
 const { chmodSync, mkdirSync } = await import('node:fs');
 const r = repo();
 const bin = temp();
 const oldPath = process.env.PATH;
 try {
  writeFileSync(join(r.dir, 'novo'), 'novo'); git(r.dir, 'add', '.'); git(r.dir, 'commit', '-m', 'novo');
  const npm = join(bin, 'npm');
  writeFileSync(npm, '#!/bin/sh\nprintf candidato > npm-falso\n'); chmodSync(npm, 0o700);
  process.env.PATH = bin + ':' + oldPath;
  const work = await prepareGitUpdate(r.local, quiet);
  assert.ok(work);
  assert.equal(readFileSync(join(work, 'termpad', 'npm-falso'), 'utf8'), 'candidato');
  assert.equal(existsSync(join(r.local, 'npm-falso')), false);
  rmSync(work, { recursive: true, force: true });
  await assert.rejects(prepareGitUpdate(r.local, quiet, () => { writeFileSync(join(r.local, 'pessoal'), 'texto novo'); writeFileSync(join(r.local, 'package.json'), 'alterado'); }), /durante a atualização/);
  assert.equal(readFileSync(join(r.local, 'pessoal'), 'utf8'), 'texto novo');
 } finally { process.env.PATH = oldPath; r.clean(); rmSync(bin, { recursive: true, force: true }); }
});

test('sucesso Git preserva dados ignorados no lugar', async () => {
 const { applyGitUpdate: applyUpdate } = await import('../src/git-update.ts');
 const r = repo();
 try {
  writeFileSync(join(r.dir, '.gitignore'), 'pessoal\n'); git(r.dir, 'add', '.'); git(r.dir, 'commit', '-m', 'ignorar dado pessoal');
  git(r.local, 'pull', '--ff-only');
  writeFileSync(join(r.local, 'pessoal'), 'preservar');
  writeFileSync(join(r.dir, 'novo'), 'novo'); git(r.dir, 'add', '.'); git(r.dir, 'commit', '-m', 'nova versão');
  const work = await prepareGitUpdate(r.local, quiet, () => {});
  assert.equal(await applyUpdate(r.local, work!, async () => true), true);
  assert.equal(readFileSync(join(r.local, 'pessoal'), 'utf8'), 'preservar');
  assert.equal(readFileSync(join(r.local, 'novo'), 'utf8'), 'novo');
 } finally { r.clean(); rmSync(r.local + '-anterior', { recursive: true, force: true }); }
});

test('falha ao abrir log da reinstalação libera bloqueio; resultado usa redação privada', async () => {
 const { createRedeployRunner } = await import('../src/redeploy.ts');
 const dir = temp(); let clock = 100000;
 const maintenance = new Maintenance(dir, () => clock);
 try {
  const runner = createRedeployRunner({ command: '/fake', args: [], cwd: dir, logPath: join(dir, 'inexistente', 'log'), maintenance });
  assert.deepEqual(runner.start(), { started: false, reason: 'spawn_failed' });
  clock += 61000;
  assert.equal(maintenance.acquire().started, true);
  maintenance.finish('Contato pessoa@example.invalid em /Users/pessoa/projeto');
  const raw = readFileSync(join(dir, 'update-all-result.json'), 'utf8');
  assert.doesNotMatch(raw, /pessoa@example|\/Users\/pessoa/);
  assert.match(raw, /<e-mail>.*~\/projeto/);
 } finally { rmSync(dir, { recursive: true, force: true }); }
});
