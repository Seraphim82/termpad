/** All trees and command environments are disposable. No real services or network. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyUpdate, stopPackageService } from '../src/package-update.ts';
import { applyWindowsUpdate, discardLeftover } from '../src/package-windows.ts';

const repo = fileURLToPath(new URL('..', import.meta.url));
const put = (p: string, s: string, mode = 0o644) => { mkdirSync(dirname(p), {recursive:true}); writeFileSync(p, s, {mode}); };
const get = (p: string) => readFileSync(p, 'utf8');
async function world(fn: (p:string,w:string,box:string) => Promise<void>) {
  const box = mkdtempSync(join(tmpdir(), 'termpad-preserve-'));
  const p = join(box, 'home', 'termpad'), w = join(box, 'home', '.termpad-instalando.test');
  put(join(p, 'src', 'same'), 'edited by owner');
  put(join(p, 'src', 'personal', 'deep.txt'), 'my notes');
  put(join(p, 'src', 'empty', '.keep'), '');
  mkdirSync(join(p, 'empty-dir'));
  put(join(w, 'termpad', 'src', 'same'), 'new package');
  put(join(w, 'termpad', 'src', 'personal'), 'new package collision');
  put(join(p, 'arquivos.json'), '["src/same","arquivos.json"]');
  try { await fn(p,w,box); } finally { rmSync(box,{recursive:true,force:true}); }
}

for (const windows of [false,true]) test(`complete preservation, collisions, edited files, links (${windows ? 'Windows' : 'Unix'})`, () => world(async (p,w,box) => {
  const outside = join(box, 'outside'); put(join(outside, 'untouched'), 'outside');
  symlinkSync(outside, join(p, 'src', 'link'), 'dir');
  symlinkSync(join(box, 'missing'), join(p, 'dangling'));
  const events: string[] = [], log: string[] = [];
  const stop = async () => { events.push('stop'); };
  const start = async () => { events.push('start'); assert.equal(get(join(p,'src','same')), 'new package'); return true; };
  if (windows) {
    assert.equal(await applyWindowsUpdate(p,w,{stop,start:async()=>{await start();}},l=>log.push(l)),true);
    discardLeftover(p,w,l=>log.push(l));
  } else assert.equal(await applyUpdate(p,w,start,l=>log.push(l),()=>null,stop),true);
  const backup = log.map(l=>l.split('Previous files preserved: ')[1]).find(Boolean)!;
  assert.ok(backup);
  assert.equal(get(join(backup,'src','same')), 'edited by owner');
  assert.equal(get(join(backup,'src','personal','deep.txt')), 'my notes');
  assert.ok(existsSync(join(backup,'empty-dir')));
  assert.ok(lstatSync(join(backup,'src','link')).isSymbolicLink());
  assert.ok(lstatSync(join(backup,'dangling')).isSymbolicLink());
  assert.equal(get(join(outside,'untouched')),'outside');
  assert.equal(get(join(p,'src','personal')), 'new package collision');
  assert.deepEqual(events, ['stop','start']);
}));

test('listed files still receive a full backup when modified; occupied backup names survive', () => world(async(p,w)=>{
  rmSync(join(p,'src','personal'),{recursive:true}); rmSync(join(p,'empty-dir'),{recursive:true}); rmSync(join(p,'arquivos.json'));
  put(join(w,'termpad','.termpad-anterior','old-notes'),'existing backup');
  const log:string[]=[];
  await applyUpdate(p,w,async()=>true,l=>log.push(l));
  assert.equal(get(join(p,'.termpad-anterior','old-notes')),'existing backup');
  assert.equal(get(join(p,'.termpad-anterior-2','src','same')),'edited by owner');
}));

test('Unix: failure stops candidate before rollback and restarts old service', () => world(async(p,w)=>{
  const events:string[]=[];
  assert.equal(await applyUpdate(p,w,async()=>{
    const v=get(join(p,'src','same')); events.push(v); return v==='edited by owner';
  },()=>{},()=>null,async()=>{events.push('stop');}),false);
  assert.deepEqual(events,['stop','new package','stop','edited by owner']);
  assert.equal(get(join(p,'src','personal','deep.txt')),'my notes');
}));

test('Unix: failed directory rename restores service and leaves original data intact', () => world(async(p,w)=>{
  mkdirSync(join(w,'anterior')); put(join(w,'anterior','occupied'),'keep');
  let starts=0;
  assert.equal(await applyUpdate(p,w,async()=>{starts++;return true;},()=>{},()=>null,async()=>{}),false);
  assert.equal(starts,1); assert.equal(get(join(p,'src','same')),'edited by owner');
  // An occupied transaction must not be deleted, including the recovery tree.
  assert.equal(get(join(w,'anterior','occupied')),'keep');
}));

test('Unix: stop failure never moves installation; linked signing paths never followed', () => world(async(p,w,box)=>{
  await applyUpdate(p,w,async()=>true,()=>{},()=>null,async()=>{throw Error('stop failed');});
  assert.equal(get(join(p,'src','same')),'edited by owner');
  // Separate candidate after the failed attempt.
  put(join(w,'termpad','src','same'),'new package');
  put(join(box,'outside','Config','Local.xcconfig'),'outside secret');
  symlinkSync(join(box,'outside'),join(p,'ios'),'dir');
  assert.equal(await applyUpdate(p,w,async()=>true,()=>{}),false);
  assert.equal(get(join(box,'outside','Config','Local.xcconfig')),'outside secret');
}));

test('Unix service stop adapters issue stop before confirming unloaded/inactive', async()=>{
  const calls:string[][]=[];
  const run = ((file:string,args:string[])=>{calls.push([file,...args]);return Buffer.from('inactive\n');}) as typeof execFileSync;
  await stopPackageService({platform:'linux',run});
  assert.deepEqual(calls.map(c=>c.slice(1)),[['--user','stop','termpad.service'],['--user','show','termpad.service','-p','ActiveState','--value']]);
  calls.length=0;
  await stopPackageService({platform:'darwin',uid:123,run:((file:string,args:string[])=>{
    calls.push([file,...args]); if(args[0]==='print')throw Error('not loaded'); return Buffer.from('');
  }) as typeof execFileSync});
  assert.deepEqual(calls.map(c=>c[1]),['bootout','print']);
  await assert.rejects(stopPackageService({platform:'linux',run:((..._args:unknown[])=>Buffer.from('active')) as typeof execFileSync}));
});

for (const entry of ['install.sh','install-linux.sh','instalador/mac/scripts/postinstall']) {
  test(`${entry}: real shell/new runtime preserves nested collisions and edited shipped files`, {skip:process.platform==='win32' && 'instalador de Mac/Linux'}, () => world(async(p,_w,box)=>{
    rmSync(_w,{recursive:true});
    const home=dirname(p), bin=join(box,'bin'), payload=join(box,'payload','termpad');
    put(join(p,'pacote.json'),JSON.stringify({version:'3.0.0',commit:'a'.repeat(40),alvo:'darwin-x64'}));
    cpSync(join(repo,'src'),join(payload,'src'),{recursive:true});
    put(join(payload,'package.json'),'{"type":"module"}');
    symlinkSync(join(repo,'node_modules'),join(payload,'node_modules'),'dir');
    put(join(payload,'pacote.json'),JSON.stringify({version:'3.1.0',commit:'b'.repeat(40),alvo:'darwin-x64'}));
    put(join(payload,'src','same'),'new package');
    put(join(payload,'src','personal'),'new package collision');
    put(join(payload,'termpad'),'#!/bin/sh\nexit 0\n',0o755);
    put(join(payload,'runtime','bin','node'),`#!/bin/bash\nif [ "$1" = -e ]; then exit 0; fi\nexec '${process.execPath}' "$@"\n`,0o755);
    put(join(bin,'id'),'#!/bin/sh\necho 501\n',0o755);
    put(join(bin,'uname'),'#!/bin/sh\necho x86_64\n',0o755);
    put(join(bin,'sysctl'),'#!/bin/sh\necho 0\n',0o755);
    put(join(bin,'sha256sum'),'#!/bin/sh\nexec /usr/bin/shasum -a 256 "$@"\n',0o755);
    const site=join(home,'Library','Caches','termpad-instalador');mkdirSync(site,{recursive:true});
    const name=`termpad-${entry==='install-linux.sh'?'linux':'darwin'}-x64.tar.gz`;
    execFileSync('tar',['-czf',join(site,name),'-C',dirname(payload),'termpad']);
    const {createHash}=await import('node:crypto');
    put(join(site,name+'.sha256'),createHash('sha256').update(readFileSync(join(site,name))).digest('hex')+'  '+name+'\n');
    put(join(bin,'curl'),`#!/bin/bash\ncp '${site}/'"$(basename "$4")" "$3"\n`,0o755);
    const original=get(join(repo,entry));
    const input=entry.endsWith('postinstall') ? original : original.replace(/\nmain "\$@"\n$/,`\ninstall_package '${p}'\n`);
    const result=spawnSync('/bin/bash',[],{input,encoding:'utf8',env:{PATH:`${bin}:/usr/bin:/bin`,HOME:home,COMMAND_LINE_INSTALL:'1',TERMPAD_LANG:'pt'}});
    assert.equal(result.status,0,result.stdout+result.stderr);
    assert.equal(get(join(p,'src','same')),'new package');
    const backup=result.stdout.split('\n').map(l=>l.split('Previous files preserved: ')[1]).find(Boolean)!;
    assert.ok(backup,result.stdout);
    assert.equal(get(join(backup,'src','personal','deep.txt')),'my notes');
    assert.equal(get(join(backup,'src','same')),'edited by owner');
    assert.equal(get(join(p,'src','personal')),'new package collision');
    assert.equal(readdirSync(home).filter(n=>n.startsWith('.termpad-instalando.')).length,0);
  }));
}

test('Windows: path manifest alone never discards edited shipped files', () => world(async(p,w)=>{
  rmSync(p,{recursive:true}); put(join(p,'version'),'owner changed this');
  put(join(p,'arquivos.json'),'["version","arquivos.json"]');
  const service={stop:async()=>{},start:async()=>{}};
  await applyWindowsUpdate(p,w,service,()=>{});
  discardLeftover(p,w,()=>{});
  assert.equal(get(join(p,'.termpad-anterior','version')),'owner changed this');
  assert.ok(!existsSync(w));
}));

test('Windows: linked manifest is preserved, not read as inventory', () => world(async(p,w,box)=>{
  rmSync(join(p,'arquivos.json')); put(join(box,'external-list'),'["src/same"]');
  symlinkSync(join(box,'external-list'),join(p,'arquivos.json'));
  await applyWindowsUpdate(p,w,null,()=>{});
  discardLeftover(p,w,()=>{});
  assert.ok(lstatSync(join(p+'-anterior','arquivos.json')).isSymbolicLink());
  assert.equal(get(join(box,'external-list')),'["src/same"]');
}));

test('Mac installer never delegates to the updater shipped before safe preservation', {skip:process.platform==='win32' && 'instalador de Mac/Linux'}, () => world(async(p,_w,box)=>{
  put(join(p,'pacote.json'),'{}');
  put(join(p,'src','package-update.ts'),'old updater without preservation');
  put(join(p,'runtime','bin','node'),'#!/bin/sh\nexit 0\n',0o755);
  put(join(p,'termpad'),'#!/bin/sh\necho UNSAFE-UPDATE-RAN\nexit 0\n',0o755);
  const input=get(join(repo,'install.sh')).replace(/\nmain "\$@"\n$/,`\nif update_package '${p}'; then echo UPDATED; else echo NEED-NEW-PAYLOAD; fi\n`);
  const r=spawnSync('/bin/bash',[],{input,encoding:'utf8',env:{PATH:'/usr/bin:/bin',HOME:box}});
  assert.equal(r.status,0,r.stderr);
  assert.equal(r.stdout.trim(),'NEED-NEW-PAYLOAD');
}));

test('.pkg legacy: full backup and signing survive; configured service prevents an offline-only swap', {skip:process.platform==='win32' && 'instalador de Mac/Linux'}, () => world(async(p,_w,box)=>{
  const home=dirname(p), bin=join(box,'bin'), payload=join(box,'legacy','termpad');
  put(join(p,'pacote.json'),'{"version":"old"}');
  put(join(p,'ios','Config','Local.xcconfig'),'owner signing');
  put(join(payload,'pacote.json'),'{"version":"new"}');
  put(join(payload,'runtime','bin','node'),'#!/bin/sh\nexit 0\n',0o755);
  put(join(payload,'termpad'),'#!/bin/sh\nexit 0\n',0o755);
  put(join(bin,'id'),'#!/bin/sh\necho 501\n',0o755);
  put(join(bin,'sysctl'),'#!/bin/sh\necho 0\n',0o755);
  const site=join(home,'Library','Caches','termpad-instalador'), name='termpad-darwin-x64.tar.gz';
  const pack=async()=>{
    mkdirSync(site,{recursive:true});
    execFileSync('tar',['-czf',join(site,name),'-C',dirname(payload),'termpad']);
    const {createHash}=await import('node:crypto');
    put(join(site,name+'.sha256'),createHash('sha256').update(readFileSync(join(site,name))).digest('hex')+'  '+name+'\n');
  };
  const run=()=>spawnSync('/bin/bash',[join(repo,'instalador/mac/scripts/postinstall')],{encoding:'utf8',env:{PATH:`${bin}:/usr/bin:/bin`,HOME:home,COMMAND_LINE_INSTALL:'1'}});
  await pack(); const ok=run(); assert.equal(ok.status,0,ok.stdout+ok.stderr);
  assert.equal(get(join(p+'-anterior','src','personal','deep.txt')),'my notes');
  assert.equal(get(join(p,'ios','Config','Local.xcconfig')),'owner signing');
  put(join(home,'Library','LaunchAgents','com.termpad.server.plist'),'test service, never loaded');
  put(join(p,'personal-after-install'),'keep this');
  await pack(); const refused=run(); assert.equal(refused.status,1,refused.stdout+refused.stderr);
  assert.match(refused.stderr,/pacote antigo sem troca segura/);
  assert.equal(get(join(p,'personal-after-install')),'keep this');
}));
