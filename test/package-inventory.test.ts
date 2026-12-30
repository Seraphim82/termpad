import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, copyFileSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { INVENTORY, measure, readInventory, writeInventory } from '../src/package-inventory.ts';
import { restorePrevious } from '../src/package-preserve.ts';
import { applyUpdate } from '../src/package-update.ts';
import { applyWindowsUpdate, discardLeftover } from '../src/package-windows.ts';
import { buildPackage, NODE_SHA256, nodeArchive } from '../src/pacote.ts';

const put = (p: string, s: string) => { mkdirSync(join(p,'..'),{recursive:true}); writeFileSync(p,s); };
const get = (p: string) => readFileSync(p,'utf8');
async function world(fn: (p:string,w:string,b:string)=>Promise<void> | void) {
  const b = mkdtempSync(join(tmpdir(),'termpad-inventory-')), p=join(b,'termpad'), w=join(b,'.termpad-instalando.test');
  try {
    put(join(p,'src','code'),'old'); put(join(p,'runtime','node'),'old runtime'); put(join(p,'pacote.json'),'{}');
    writeInventory(p);
    put(join(w,'termpad','src','code'),'new'); put(join(w,'termpad','runtime','node'),'new runtime'); put(join(w,'termpad','pacote.json'),'{}'); writeInventory(join(w,'termpad'));
    await fn(p,w,b);
  } finally { rmSync(b,{recursive:true,force:true}); }
}
for (const windows of [false,true]) test(`inventory: nested personal files return only after health check (${windows ? 'Windows':'Unix'})`,()=>world(async(p,w,b)=>{
  put(join(p,'src','personal','deep'),'notes'); chmodSync(join(p,'src','personal'),0o750); chmodSync(join(p,'src','personal','deep'),0o640);
  put(join(p,'collision'),'mine'); put(join(w,'termpad','collision'),'new package');
  put(join(p,'src','code'),'edited');
  put(join(p,'external','keep'),'external'); symlinkSync('../external',join(p,'src','link'),'dir'); symlinkSync('missing',join(p,'dangling'));
  put(join(p,'__pycache__','ignored'),'cache'); put(join(p,'node_modules','.cache','ignored'),'cache'); put(join(p,'.DS_Store'),'cache');
  const log:string[]=[];
  const healthy = async()=>{ assert.equal(existsSync(join(p,'src','personal','deep')),false); assert.equal(get(join(p,'src','code')),'new'); return true; };
  if(windows) { await applyWindowsUpdate(p,w,{stop:async()=>{},start:async()=>{await healthy();}},l=>log.push(l)); discardLeftover(p,w,l=>log.push(l)); }
  else await applyUpdate(p,w,healthy,l=>log.push(l));
  assert.equal(get(join(p,'src','personal','deep')),'notes');
  if(process.platform!=='win32') { assert.equal(lstatSync(join(p,'src','personal')).mode & 0o777,0o750); assert.equal(lstatSync(join(p,'src','personal','deep')).mode & 0o777,0o640); }
  assert.equal(readlinkSync(join(p,'src','link')).replaceAll('\\','/'),'../external'); assert.equal(readlinkSync(join(p,'dangling')),'missing');
  assert.equal(get(join(p+'-anterior','collision')),'mine'); assert.equal(get(join(p+'-anterior','src','code')),'edited');
  assert.equal(existsSync(join(p+'-anterior','runtime')),false); assert.equal(existsSync(join(p,'__pycache__')),false);
  assert.ok(log.some(l=>l.includes(p+'-anterior'))); assert.equal(existsSync(w),false);
  assert.deepEqual(readdirSync(b).sort(),['termpad','termpad-anterior']);
}));

for(const bad of ['../escape','/absolute','C:/escape','dir/../../escape','dir\\escape','a/','a//b','CON','file:stream']) test(`inventory rejects entire unsafe manifest: ${bad}`,()=>world(async(p,w)=>{
  const data=JSON.parse(get(join(p,INVENTORY))); data.files.push({...data.files[0],path:bad}); put(join(p,INVENTORY),JSON.stringify(data));
  assert.throws(()=>readInventory(p)); await applyUpdate(p,w,async()=>true,()=>{});
  assert.equal(get(join(p,'.termpad-anterior','runtime','node')),'old runtime');
}));
test('invalid, missing and linked inventories keep the complete old tree',async()=>{
  for(const variant of ['invalid','missing','linked','duplicate','parent']) await world(async(p,w,b)=>{
    if(variant==='invalid') put(join(p,INVENTORY),'{broken');
    if(variant==='missing') rmSync(join(p,INVENTORY));
    if(variant==='linked') { cpSync(join(p,INVENTORY),join(b,'manifest')); rmSync(join(p,INVENTORY)); symlinkSync(join(b,'manifest'),join(p,INVENTORY)); }
    if(variant==='duplicate'||variant==='parent') { const data=JSON.parse(get(join(p,INVENTORY))); data.files.push({...data.files[0],path:variant==='duplicate'?data.files[0].path.toUpperCase():'runtime'}); put(join(p,INVENTORY),JSON.stringify(data)); }
    await applyUpdate(p,w,async()=>true,()=>{}); assert.equal(get(join(p,'.termpad-anterior','runtime','node')),'old runtime');
  });
});
test('copy failure after a successful copy retains every old file',()=>world((p,w)=>{
  put(join(p,'a-notes'),'one'); put(join(p,'b-notes'),'two');
  let copies=0; restorePrevious(join(w,'termpad'),p,true,()=>{}, {copy:(...args)=>{if(++copies===2)throw Error('disk failure'); return copyFileSync(...args);}});
  assert.equal(copies,2); assert.equal(get(join(w,'termpad-anterior','a-notes')),'one'); assert.equal(get(join(w,'termpad-anterior','b-notes')),'two'); assert.equal(get(join(w,'termpad-anterior','runtime','node')),'old runtime');
}));
for(const windows of [false,true]) test(`two updates do not accumulate runtime backups (${windows})`,()=>world(async(p,w,b)=>{
  put(join(p,'src','personal','deep'),'notes');
  const update = async(work:string)=>{ if(windows){await applyWindowsUpdate(p,work,null,()=>{});discardLeftover(p,work,()=>{});}else await applyUpdate(p,work,async()=>true,()=>{}); };
  await update(w);
  put(join(w,'termpad','src','code'),'third'); put(join(w,'termpad','runtime','node'),'third runtime');put(join(w,'termpad','pacote.json'),'{}');writeInventory(join(w,'termpad'));
  await update(w);
  assert.equal(get(join(p,'src','personal','deep')),'notes'); assert.deepEqual(readdirSync(b),['termpad']);
}));
test('new symlink parent is a collision and is never followed',()=>world(async(p,w,b)=>{
  put(join(p,'src','personal','deep'),'notes'); mkdirSync(join(b,'outside')); symlinkSync(join(b,'outside'),join(w,'termpad','src','personal'),'dir');
  await applyUpdate(p,w,async()=>true,()=>{});
  assert.equal(get(join(p+'-anterior','src','personal','deep')),'notes'); assert.deepEqual(readdirSync(join(b,'outside')),[]);
}));
test('inventory records symlink target bytes, independent of target contents',()=>world(p=>{
  symlinkSync('missing',join(p,'link'));writeInventory(p);
  const e=readInventory(p).get('link')!;assert.equal(e.size,7);assert.equal(e.sha256,createHash('sha256').update('missing').digest('hex')); assert.equal(e.kind,'symlink');
}));

test('pacote.ts builds an offline Windows zip with a complete verifiable inventory',async()=>{
  if(process.platform==='win32') return; // Unix fixture tools; Windows uses the same inventory writer.
  const b=mkdtempSync(join(tmpdir(),'termpad-build-inventory-')), oldPath=process.env.PATH, originalFetch=globalThis.fetch, originalHash=NODE_SHA256['win32-x64'];
  try {
    const project=join(b,'project'), bin=join(b,'bin'), node=nodeArchive('win32-x64');
    put(join(project,'package.json'),'{"type":"module","version":"3.1.0"}'); put(join(project,'src','fixture.ts'),'export {};'); symlinkSync('fixture.ts',join(project,'src','link.ts'));
    execFileSync('git',['init','-q',project]);execFileSync('git',['-C',project,'add','.']);execFileSync('git',['-C',project,'-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','-qm','fixture']);
    put(join(b,node.folder,'node.exe'),'fixture runtime');put(join(b,node.folder,'LICENSE'),'fixture license');
    const zip=join(b,'node.zip');execFileSync('/usr/bin/zip',['-qr',zip,node.folder],{cwd:b});const archive=readFileSync(zip);
    Object.assign(NODE_SHA256, {'win32-x64':createHash('sha256').update(archive).digest('hex')});
    globalThis.fetch=async()=>new Response(archive);
    put(join(bin,'npm'),'#!/bin/sh\nmkdir -p node_modules/node-pty/lib\nprintf "{}" > node_modules/node-pty/package.json\nprintf "fixture" > node_modules/node-pty/lib/index.js\n');chmodSync(join(bin,'npm'),0o755);process.env.PATH=bin+':'+oldPath;
    const out=await buildPackage(project,'win32-x64',join(b,'out'));execFileSync('/usr/bin/unzip',['-q',out,'-d',join(b,'unpacked')]);
    const app=join(b,'unpacked','termpad'), inventory=readInventory(app);
    assert.equal(readlinkSync(join(app,'src','link.ts')),'fixture.ts'); assert.ok(inventory.has('runtime/node.exe'));assert.ok(inventory.has('src/fixture.ts'));assert.ok(inventory.has('arquivos.json'));assert.equal(inventory.has('pacote.json'),false);assert.equal(inventory.has(INVENTORY),false);
    for(const [path,entry] of inventory) assert.deepEqual(measure(app,path),entry);
  } finally { globalThis.fetch=originalFetch; Object.assign(NODE_SHA256, {'win32-x64':originalHash}); process.env.PATH=oldPath;rmSync(b,{recursive:true,force:true}); }
});

for (const entry of ['install.sh','install-linux.sh','instalador/mac/scripts/postinstall']) test(`${entry}: new payload restores personal files via package-install`,{skip:process.platform==='win32' && 'instalador de Mac/Linux'},()=>world(async(p,w,b)=>{
  const repo=process.cwd(), home=join(b,'home'), bin=join(b,'bin'), payload=join(b,'payload','termpad');
  mkdirSync(home); const dest=join(home,'termpad'); cpSync(p,dest,{recursive:true});
  put(join(dest,'pacote.json'),JSON.stringify({version:'3.1.0',commit:'a'.repeat(40),alvo:'darwin-x64'}));
  put(join(dest,'notes','deep'),'personal');
  cpSync(join(repo,'src'),join(payload,'src'),{recursive:true});
  put(join(payload,'package.json'),' {"type":"module"}'); symlinkSync(join(repo,'node_modules'),join(payload,'node_modules'),'dir');
  put(join(payload,'pacote.json'),JSON.stringify({version:'3.2.0',commit:'b'.repeat(40),alvo:'darwin-x64'}));
  put(join(payload,'runtime','bin','node'),`#!/bin/bash
if [ "$1" = -e ]; then exit 0; fi
exec '${process.execPath}' "$@"
`); chmodSync(join(payload,'runtime','bin','node'),0o755);
  put(join(payload,'termpad'),'#!/bin/sh\nexit 0\n');chmodSync(join(payload,'termpad'),0o755);
  writeInventory(payload);
  for(const [name,body] of Object.entries({id:'echo 501',uname:'echo x86_64',sysctl:'echo 0',sha256sum:'exec /usr/bin/shasum -a 256 "$@"'})) {put(join(bin,name),'#!/bin/sh\n'+body+'\n');chmodSync(join(bin,name),0o755);}
  const site=join(home,'Library','Caches','termpad-instalador'), name=`termpad-${entry==='install-linux.sh'?'linux':'darwin'}-x64.tar.gz`;
  mkdirSync(site,{recursive:true});execFileSync('tar',['-czf',join(site,name),'-C',join(b,'payload'),'termpad']);
  put(join(site,name+'.sha256'),createHash('sha256').update(readFileSync(join(site,name))).digest('hex')+'  '+name+'\n');
  put(join(bin,'curl'),`#!/bin/bash
cp '${site}/'"$(basename "$4")" "$3"
`);chmodSync(join(bin,'curl'),0o755);
  const original=get(join(repo,entry)), input=entry.endsWith('postinstall')? original : original.replace(/\nmain "\$@"\n$/,`\ninstall_package '${dest}'\n`);
  const r=spawnSync('/bin/bash',[],{input,encoding:'utf8',env:{PATH:bin+':/usr/bin:/bin',HOME:home,COMMAND_LINE_INSTALL:'1'}});
  assert.equal(r.status,0,r.stdout+r.stderr);assert.equal(get(join(dest,'notes','deep')),'personal');
  assert.equal(existsSync(dest+'-anterior'),false);assert.equal(existsSync(join(dest,'.termpad-anterior')),false);
}));

test('corrupted copy fails verification and preserves the full source',()=>world((p,w)=>{
  put(join(p,'notes'),'irreplaceable');
  restorePrevious(join(w,'termpad'),p,true,()=>{}, {copy:(_from,to)=>{writeFileSync(to,'corrupted');}});
  assert.equal(get(join(w,'termpad-anterior','notes')),'irreplaceable');
  assert.equal(get(join(w,'termpad-anterior','runtime','node')),'old runtime');
}));
test('collision backups choose a free name without changing earlier backups',()=>world(async(p,w)=>{
  put(join(p+'-anterior','old-notes'),'keep');put(join(p,'src','code'),'edited');
  await applyUpdate(p,w,async()=>true,()=>{});
  assert.equal(get(join(p+'-anterior','old-notes')),'keep');assert.equal(get(join(p+'-anterior-2','src','code')),'edited');
  assert.equal(existsSync(join(p+'-anterior-2','runtime')),false);
}));
test('inventoried signing returns after health check and creates no repeated backup',()=>world(async(p,w)=>{
  put(join(p,'ios','Config','Local.xcconfig'),'owner setting');
  await applyUpdate(p,w,async()=>{assert.equal(existsSync(join(p,'ios','Config','Local.xcconfig')),false);return true;},()=>{});
  assert.equal(get(join(p,'ios','Config','Local.xcconfig')),'owner setting');assert.equal(existsSync(p+'-anterior'),false);
}));
