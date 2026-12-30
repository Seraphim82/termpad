import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, renameSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { applyWindowsUpdate, discardLeftover, retryRename, UPDATE_TASK, UPDATE_WRAPPER } from '../src/package-windows.ts';
import { nodeArchive, hostProblem, keepInNodePty, belongsInPackage } from '../src/pacote.ts';
import { readMarker, serviceEnv } from '../src/package-update.ts';

test('Windows: ZIP oficial, pré-compilados com ConPTY e montagem cruzada', () => {
  assert.equal(nodeArchive('win32-x64').url, 'https://nodejs.org/dist/v24.24.0/node-v24.24.0-win-x64.zip');
  assert.equal(nodeArchive('win32-x64').sha256, '97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc');
  assert.equal(hostProblem('win32-x64', 'darwin', 'arm64'), null);
  assert.ok(belongsInPackage('termpad.cmd'));
  for (const f of ['conpty.node','pty.node','conpty_console_list.node','conpty/conpty.dll','conpty/OpenConsole.exe']) assert.ok(keepInNodePty('prebuilds/win32-x64/'+f, 'win32-x64'), f);
  for (const f of ['prebuilds/win32-arm64/conpty.node','prebuilds/darwin-x64/pty.node','build/Release/pty.node','prebuilds/win32-x64/conpty.pdb']) assert.ok(!keepInNodePty(f, 'win32-x64'), f);
  assert.ok(readMarker(JSON.stringify({version:'2.6.0',commit:'a'.repeat(40),alvo:'win32-x64'})));
});

test('Windows: bloqueio temporário por antivírus tem limite; erros permanentes não repetem', async () => {
  let calls=0, waits=0;
  await retryRename('a','b', {rename:()=>{if(++calls<3) throw Object.assign(Error(),{code:'EPERM'});},sleep:async()=>{waits++;}});
  assert.equal(calls,3); assert.equal(waits,2);
  calls=0;
  await assert.rejects(retryRename('a','b',{rename:()=>{calls++;throw Object.assign(Error(),{code:'EACCES'});},sleep:async()=>{}}));
  assert.equal(calls,40);
  calls=0;
  await assert.rejects(retryRename('a','b',{rename:()=>{calls++;throw Object.assign(Error(),{code:'ENOENT'});},sleep:async()=>{}}));
  assert.equal(calls,1);
});

async function world(fn:(p:string,w:string)=>Promise<void>) {
  const root=mkdtempSync(join(tmpdir(),'termpad-win-')); const p=join(root,'TermPad á & % !'); const w=join(root,'.termpad-instalando.test');
  mkdirSync(p); mkdirSync(join(w,'termpad'),{recursive:true});
  writeFileSync(join(p,'version'),'old'); writeFileSync(join(w,'termpad','version'),'new');
  try {await fn(p,w);} finally {rmSync(root,{recursive:true,force:true});}
}
test('Windows: para antes de renomear; falha de início para a nova antes de restaurar',async()=>world(async(p,w)=>{
  const calls:string[]=[];
  const service={stop:async()=>{calls.push('stop');},start:async()=>{const v=readFileSync(join(p,'version'),'utf8');calls.push(v); if(v==='new')throw Error();}};
  assert.equal(await applyWindowsUpdate(p,w,service,()=>{}),false);
  assert.deepEqual(calls,['stop','new','stop','old']);
  assert.equal(readFileSync(join(p,'version'),'utf8'),'old');
  assert.ok(existsSync(join(w,'termpad','version')),'candidata preservada');
}));
test('Windows: versão boa mantém backup e arquivos da pessoa',async()=>world(async(p,w)=>{
  writeFileSync(join(p,'notas'),'minhas');
  assert.equal(await applyWindowsUpdate(p,w,{stop:async()=>{},start:async()=>{}},()=>{}),true);
  assert.equal(readFileSync(join(p,'version'),'utf8'),'new');
  assert.equal(readFileSync(join(w,'anterior','notas'),'utf8'),'minhas');
}));
test('Windows: recuperação após queda entre renomeações restaura a anterior',async()=>world(async(p,w)=>{
  writeFileSync(join(w,'transaction.json'),JSON.stringify({project:p,phase:'switching'}));
  renameSync(p,join(w,'anterior'));
  const calls:string[]=[];
  assert.equal(await applyWindowsUpdate(p,w,{stop:async()=>{calls.push('stop');},start:async()=>{calls.push(readFileSync(join(p,'version'),'utf8'));}},()=>{}),false);
  assert.deepEqual(calls,['stop','old']);
  assert.ok(existsSync(join(w,'termpad','version')));
}));
test('Windows: trabalhador independente, oculto, limitado e com limpeza após Node sair',()=>{
  assert.match(UPDATE_TASK,/New-ScheduledTaskPrincipal/); assert.match(UPDATE_TASK,/Limited/);
  assert.match(UPDATE_TASK,/IgnoreNew/); assert.match(UPDATE_TASK,/ExecutionTimeLimit/);
  assert.match(UPDATE_WRAPPER,/finally/); assert.match(UPDATE_WRAPPER,/Unregister-ScheduledTask/);
  assert.doesNotMatch(UPDATE_TASK+UPDATE_WRAPPER,/ExecutionPolicy|cmd\.exe|Invoke-Expression/);
});
test('Windows: sem configuração de serviço não lê unit do Linux',()=>{
  assert.equal(serviceEnv('/inexistente','win32', '/inexistente'),null);
});

test('Windows: falha ao mover candidata restaura sem apagar nenhuma versão',async()=>world(async(p,w)=>{
  let starts=0;
  assert.equal(await applyWindowsUpdate(p,w,{stop:async()=>{},start:async()=>{starts++;}},()=>{}, {
    rename:async(from,to)=>{if(from===join(w,'termpad'))throw Error('AV');renameSync(from,to);}
  }),false);
  assert.equal(starts,1);
  assert.equal(readFileSync(join(p,'version'),'utf8'),'old');
  assert.equal(readFileSync(join(w,'termpad','version'),'utf8'),'new');
}));

test('Windows: cópia independente e lançamento com binários absolutos; exclusão mútua CLI/app',async()=>{
  const {launchWindowsUpdate}=await import('../src/package-windows.ts');
  const {PowerShell}=await import('../src/windows-service-tools.ts');
  const {readdirSync}=await import('node:fs');
  const root=mkdtempSync(join(tmpdir(),'termpad-worker-test-'));
  const project=join(root,'app á & % !'), home=join(root,'home');
  for(const folder of ['src','node_modules/demo','runtime']) mkdirSync(join(project,folder),{recursive:true});
  writeFileSync(join(project,'src','worker.ts'),'source');
  writeFileSync(join(project,'node_modules','demo','index.js'),'dependency');
  writeFileSync(join(project,'runtime','node.exe'),'runtime');
  const calls:{file:string;script:string;data:any}[]=[];
  const ps=new PowerShell('C:\\Windows',(file,args,options)=>{
    calls.push({file,script:Buffer.from(args.at(-1)!,'base64').toString('utf16le'),data:JSON.parse(options.input)});
    assert.ok(options.windowsHide); assert.equal(options.shell,false);
    return {status:0,stdout:'true',stderr:''};
  });
  try {
    launchWindowsUpdate(project,{}, {home,ps});
    const worker=join(home,'.termpad',readdirSync(join(home,'.termpad'))[0]!);
    assert.equal(readFileSync(join(worker,'node.exe'),'utf8'),'runtime');
    rmSync(project,{recursive:true});
    assert.equal(readFileSync(join(worker,'node_modules','demo','index.js'),'utf8'),'dependency');
    assert.equal(readFileSync(join(worker,'src','worker.ts'),'utf8'),'source');
    const task=calls.find(c=>c.script.includes('Register-ScheduledTask'))!;
    assert.equal(task.file,'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe');
    assert.equal(task.data.conhost,'C:\\Windows\\System32\\conhost.exe');
    assert.equal(task.data.cwd,join(home,'.termpad'));
    assert.notEqual(task.data.cwd,worker);
    const wrapper=Buffer.from(task.data.arguments.match(/"([^"]+)"$/)[1],'base64').toString('utf16le');
    assert.match(wrapper,/finally/);
    assert.throws(()=>launchWindowsUpdate(project,{}, {home,ps}),/pendente/);
  } finally {rmSync(root,{recursive:true,force:true});}
});

test('Windows: queda após instalar candidata recupera; falha na recuperação mantém journal e ambas as versões',async()=>world(async(p,w)=>{
  renameSync(p,join(w,'anterior')); renameSync(join(w,'termpad'),p);
  writeFileSync(join(w,'transaction.json'),JSON.stringify({project:p,phase:'switching'}));
  await assert.rejects(applyWindowsUpdate(p,w,{stop:async()=>{throw Error();},start:async()=>{}},()=>{}));
  assert.equal(readFileSync(join(p,'version'),'utf8'),'new');
  assert.equal(readFileSync(join(w,'anterior','version'),'utf8'),'old');
  assert.equal(await applyWindowsUpdate(p,w,{stop:async()=>{},start:async()=>{}},()=>{}),false);
  assert.equal(readFileSync(join(p,'version'),'utf8'),'old');
  assert.equal(readFileSync(join(w,'termpad','version'),'utf8'),'new');
}));

test('Windows: download pede ZIP, confere soma antes de extrair e usa runtime/node.exe',async()=>{
  const {createServer}=await import('node:http');
  const {createHash}=await import('node:crypto');
  const {downloadUpdate}=await import('../src/package-update.ts');
  const root=mkdtempSync(join(tmpdir(),'termpad-win-download-')), project=join(root,'TermPad'); mkdirSync(project);
  const marker=(commit:string)=>JSON.stringify({version:'2.6.0',alvo:'win32-x64',commit:commit.repeat(40)});
  writeFileSync(join(project,'pacote.json'),marker('a'));
  const data=Buffer.from('zip data'); let bad=false, mismatch=false, extracted=0, probes=0;
  const asked:string[]=[];
  const server=createServer((req,res)=>{
    asked.push(req.url!);
    if(req.url!.endsWith('.json'))res.end(marker('b'));
    else if(req.url!.endsWith('.sha256'))res.end(bad?'0'.repeat(64):createHash('sha256').update(data).digest('hex'));
    else res.end(data);
  });
  await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));
  const addr=server.address() as import('node:net').AddressInfo;
  const deps={extract:(archive:string,w:string,windows:boolean)=>{
    extracted++; assert.equal(windows,true); assert.match(archive,/termpad-win32-x64\.zip$/);
    mkdirSync(join(w,'termpad')); writeFileSync(join(w,'termpad','pacote.json'),marker(mismatch?'c':'b'));
  },probe:(node:string,next:string)=>{probes++;assert.equal(node,join(next,'runtime','node.exe'));}};
  try {
    const base=`http://127.0.0.1:${addr.port}`;
    const work=await downloadUpdate(project,base,()=>{},deps); assert.ok(work);
    assert.deepEqual(asked.sort(),['/termpad-win32-x64.json','/termpad-win32-x64.zip','/termpad-win32-x64.zip.sha256']);
    assert.equal(probes,1);
    bad=true;
    await assert.rejects(downloadUpdate(project,base,()=>{},deps),/SHA-256/);
    assert.equal(extracted,1); assert.equal(probes,1);
    bad=false; mismatch=true;
    await assert.rejects(downloadUpdate(project,base,()=>{},deps),/não abre/); assert.equal(probes,1);
  } finally {server.close();rmSync(root,{recursive:true,force:true});}
});

test('Windows real: termpad.cmd em pasta com espaço, acento, &, % e !; versão, alias e erro', {skip:process.platform!=='win32'},async()=>{
  const {cpSync}=await import('node:fs');
  const {fileURLToPath}=await import('node:url');
  const {PowerShell}=await import('../src/windows-service-tools.ts');
  const root=mkdtempSync(join(tmpdir(),'termpad-cmd-')), app=join(root,'á & % !');
  mkdirSync(join(app,'src'),{recursive:true});mkdirSync(join(app,'runtime'));
  const source=fileURLToPath(new URL('..',import.meta.url));
  try {
    for(const file of ['termpad.cmd','package.json','src/cli.ts','src/idioma.ts'])cpSync(join(source,file),join(app,file));
    cpSync(process.execPath,join(app,'runtime','node.exe'));
    const ps=new PowerShell();
    const run=(arg:string)=>ps.json<{output:string[];code:number}>(`$ErrorActionPreference='Continue'; $out=@(& $d.command $d.arg 2>$null); @{output=$out;code=$LASTEXITCODE} | ConvertTo-Json -Compress`,{command:join(app,'termpad.cmd'),arg});
    assert.equal(run('version').code,0); assert.match(run('version').output.join('\n'),/^termpad \d/);
    assert.equal(run('ajuda').code,0);
    assert.equal(run('comando-inexistente').code,1);
  } finally {rmSync(root,{recursive:true,force:true});}
});

test('Windows: Atualizar tudo entrega o bloqueio ao trabalhador externo sem symlink nem Node em uso',async()=>{
  const {createUpdateAllRunner}=await import('../src/update-all.ts');
  const {Maintenance}=await import('../src/maintenance.ts');
  const {readdirSync}=await import('node:fs');
  const root=mkdtempSync(join(tmpdir(),'termpad-win-runner-')), project=join(root,'app'),state=join(root,'state');
  mkdirSync(project);
  writeFileSync(join(project,'pacote.json'),JSON.stringify({version:'2.6.0',commit:'a'.repeat(40),alvo:'win32-x64'}));
  const maintenance=new Maintenance(state);
  let called=0;
  try {
    const runner=createUpdateAllRunner(project,state,maintenance,{platform:'win32',launchWindows:(p,opts)=>{
      called++; assert.equal(p,project);assert.equal(opts?.state,state);assert.equal(opts?.owner,maintenance.owner);
    }});
    assert.deepEqual(await runner.start(),{started:true});
    assert.equal(called,1);assert.equal(new Maintenance(state).acquire().started,false);
    assert.ok(!readdirSync(state).some(n=>n.startsWith('update-worker-')));
    maintenance.finish();
  } finally {rmSync(root,{recursive:true,force:true});}
});

test('Windows: CI monta, testa o cmd e bloqueia rascunho transitivamente; gates Mac/Linux mantidos',()=>{
  const text=readFileSync(new URL('../.github/workflows/instalador.yml',import.meta.url),'utf8');
  assert.match(text,/montar-windows:[\s\S]*?runs-on: windows-latest/);
  assert.match(text,/npm run pacote -- win32-x64 pacotes/);
  assert.match(text,/node --test test\/package-windows.test.ts test\/pacote.test.ts/);
  assert.match(text,/testar-mac:\n\s*#[^\n]*\n\s*needs: \[montar-mac, montar-windows\]/);
  assert.match(text,/needs: \[testar-linux, testar-mac\]/);
});

test('Windows: sobra apagada só depois do fim; arquivo da pessoa fica ao lado; troca pendente não é tocada', async () => {
  const good={stop:async()=>{},start:async()=>{}};
  await world(async(p,w)=>{ writeFileSync(join(p,'arquivos.json'),'["version","arquivos.json"]'); await applyWindowsUpdate(p,w,good,()=>{}); discardLeftover(p,w,()=>{}); assert.equal(existsSync(w),false); assert.equal(existsSync(p+'-anterior'),false); });
  await world(async(p,w)=>{ await applyWindowsUpdate(p,w,good,()=>{}); discardLeftover(p,w,()=>{}); assert.equal(readFileSync(join(p+'-anterior','version'),'utf8'),'old','sem a lista do pacote antigo, guarda'); });
  await world(async(p,w)=>{ writeFileSync(join(p,'notas'),'minhas'); await applyWindowsUpdate(p,w,good,()=>{}); discardLeftover(p,w,()=>{});
    assert.equal(readFileSync(join(p+'-anterior','notas'),'utf8'),'minhas'); assert.equal(existsSync(w),false); });
  await world(async(p,w)=>{ writeFileSync(join(w,'transaction.json'),JSON.stringify({project:p,phase:'switching'})); discardLeftover(p,w,()=>{}); assert.ok(existsSync(join(w,'termpad','version'))); });
  await world(async(p,w)=>{ discardLeftover(p,w,()=>{}); assert.ok(existsSync(w),'sem registro da troca'); });
});
test('Windows: guias no pacote e termpad.cmd com fim de linha do Windows', () => {
  for (const f of ['INSTALL-WINDOWS.md','INSTALL-WINDOWS.en.md']) assert.ok(belongsInPackage(f), f);
  assert.match(readFileSync(new URL('../.gitattributes', import.meta.url),'utf8'), /^\*\.cmd text eol=crlf$/m);
});

test('Windows: arquivo da pessoa em subpasta também conta; arquivo que a versão nova deixou de trazer, não', async () => {
  const good={stop:async()=>{},start:async()=>{}};
  const both=(p:string,w:string)=>{ for (const d of [p,join(w,'termpad')]) { mkdirSync(join(d,'projeto')); writeFileSync(join(d,'projeto','modelo'),'x'); } writeFileSync(join(p,'velho'),'x'); writeFileSync(join(p,'arquivos.json'),JSON.stringify(['version','velho','arquivos.json','projeto/modelo'])); };
  await world(async(p,w)=>{ both(p,w); await applyWindowsUpdate(p,w,good,()=>{}); discardLeftover(p,w,()=>{}); assert.equal(existsSync(w),false); assert.equal(existsSync(p+'-anterior'),false); });
  await world(async(p,w)=>{ both(p,w); writeFileSync(join(p,'projeto','notas.txt'),'minhas'); await applyWindowsUpdate(p,w,good,()=>{}); discardLeftover(p,w,()=>{});
    assert.equal(readFileSync(join(p+'-anterior','projeto','notas.txt'),'utf8'),'minhas'); });
});
