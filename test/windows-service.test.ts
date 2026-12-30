import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, createConnection } from 'node:net';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { validRequest, readFrame, controlRequest, portAccepts, MAX_CONTROL_BYTES } from '../src/windows-control.ts';
import { windowsQuote, matchesIdentity, PowerShell, TASK_REGISTER, ACL_SCRIPT, STOP_TREE, windowsPowerShellEnv } from '../src/windows-service-tools.ts';
import { restartDelay, servicePlatform } from '../src/windows-supervisor.ts';
import { shellEnv } from '../src/pty.ts';
import { buildUninstallPlan } from '../src/uninstall.ts';

test('control authenticates exact secrets and rejects malformed requests',()=>{
 for(const r of [null,{}, {secret:'bad',command:'stop'},{secret:'good',command:'exec'}]) assert.equal(validRequest(r,'good'),false);
 assert.equal(validRequest({secret:'good',command:'status'},'good'),true);
});
test('bounded protocol tolerates invalid clients and handles next authenticated request',async()=>{
 const server=createServer(socket=>readFrame(socket,r=>{ if(!validRequest(r,'good')) socket.destroy(); else socket.end(JSON.stringify({ok:true})+'\n'); }));
 server.listen(0,'127.0.0.1'); await once(server,'listening');
 const port=(server.address() as {port:number}).port;
 try {
  for(const text of ['broken\n',JSON.stringify({secret:'bad',command:'stop'})+'\n','x'.repeat(MAX_CONTROL_BYTES+1)]) {
   const socket=createConnection(port,'127.0.0.1');socket.on('error',()=>{});socket.write(text); await once(socket,'close');
  }
  assert.equal(await portAccepts('127.0.0.1',port),true);
  const socket=createConnection(port,'127.0.0.1');socket.write('{');await once(socket,'close');
 } finally { server.close(); }
});
test('authenticated client receives status using real local socket',async()=>{
 const path=process.platform==='win32'?'\\\\.\\pipe\\termpad-test-'+process.pid:join(tmpdir(),'termpad-control-'+process.pid);
 const server=createServer(socket=>readFrame(socket,r=>socket.end(JSON.stringify({ok:validRequest(r,'fixture')})+'\n')));
 server.listen(path);await once(server,'listening');
 try {assert.deepEqual(await controlRequest(path,'fixture','status'),{ok:true});}finally{server.close();}
});
test('IPC import exits after parent disconnect, without keeping a child alive',async()=>{
 const url=new URL('../src/windows-parent.ts',import.meta.url).href;
 const child=spawn(process.execPath,['--import',url,'--input-type=module','-e',"process.send('ready'); setInterval(()=>{},100);"],{stdio:['ignore','ignore','ignore','ipc']});
 await once(child,'message'); child.disconnect(); const [code]=await once(child,'exit');assert.equal(code,1);
});
test('IPC import is harmless without a channel and in worker threads',async()=>{
 const url=new URL('../src/windows-parent.ts',import.meta.url).href;
 const child=spawn(process.execPath,['--import',url,'--input-type=module','-e',`import {Worker} from 'node:worker_threads'; const w=new Worker('process.exit(0)',{eval:true});`]);
 const [code]=await once(child,'exit');assert.equal(code,0);
});
test('conhost action has no persistent PowerShell, VBS, C# or suspended process',()=>{
 const service=readFileSync(new URL('../src/service-windows.ts',import.meta.url),'utf8');
 const supervisor=readFileSync(new URL('../src/windows-supervisor.ts',import.meta.url),'utf8');
 assert.match(service,/conhost.exe/);assert.match(service,/--headless/);
 assert.doesNotMatch(supervisor,/EncodedCommand|jobCommand|Add-Type/);
 assert.match(supervisor,/'ipc'/);assert.match(supervisor,/USERPROFILE/);
 assert.match(TASK_REGISTER,/-AllowStartIfOnBatteries/);assert.match(TASK_REGISTER,/-DontStopIfGoingOnBatteries/);assert.match(TASK_REGISTER,/ExecutionTimeLimit/);
 assert.match(ACL_SCRIPT,/unsafe.Count -gt 0/);assert.match(ACL_SCRIPT,/S-1-5-18/);
 assert.match(STOP_TREE,/\$held.Handle/);assert.match(STOP_TREE,/\/T \/F/);
});
test('quote paths, PID reuse and bounded restart budget',()=>{
 assert.equal(windowsQuote('C:\\João & Maria\\'),'"C:\\João & Maria\\\\"');
 const id={pid:123,executable:'C:\\node.exe',started:'first'};
 assert.ok(matchesIdentity(id,id));assert.equal(matchesIdentity(id,{...id,started:'second'}),false);
 assert.deepEqual([0,1,2,8].map(n=>restartDelay(n,10)),[1000,2000,4000,300000]);assert.equal(restartDelay(8,120000),1000);
});
test('PowerShell bootstrap carries private data on stdin only; localized errors fail closed',()=>{
 const ps=new PowerShell('C:\\Windows',(_file,args,o)=>{
  assert.ok(!args.join(' ').includes('fixture-secret'));assert.equal(JSON.parse(o.input).secret,'fixture-secret');return {status:0,stdout:'true',stderr:''};
 });assert.equal(ps.json('$true | ConvertTo-Json',{secret:'fixture-secret'}),true);
 assert.throws(()=>new PowerShell('C:\\Windows',()=>({status:1,stdout:'SUCESSO',stderr:''})).json('',{}));
});
test('passo do Windows: prazo folgado e motivo da falha sem caminhos nem dados',()=>{
 let timeout=0;
 const fail=(r:object)=>()=>new PowerShell('C:\\Windows',(_f,_a,o)=>{timeout=o.timeout;return {status:1,stdout:'',stderr:'',...r};}).json('$true',{});
 assert.throws(fail({status:null,error:Object.assign(new Error('x'),{code:'ETIMEDOUT'})}),/passou de 20 s|took over 20 s/);
 assert.ok(timeout>=20000);
 assert.throws(fail({stderr:'TPERR:HRESULT 0x80070005,Register-ScheduledTask:42\r\n'}),/HRESULT 0x80070005,Register-ScheduledTask, (linha|line) 42/);
 assert.throws(fail({stderr:'TPERR:C:\\Users\\pessoa\\segredo:3'}),(e:Error)=>!/pessoa|segredo/.test(e.message)&&/1\)/.test(e.message));
 assert.throws(fail({stderr:'C:\\Users\\pessoa'}),(e:Error)=>!/pessoa/.test(e.message));
});
test('pasta privada: nunca usa Set-Acl, que sem administrador falha numa pasta já fechada',()=>{
 assert.doesNotMatch(ACL_SCRIPT,/Set-Acl/);assert.match(ACL_SCRIPT,/\.SetAccessControl\(/);
});
test('Windows real: tira da pasta e dos arquivos a conta que não é da pessoa',{skip:process.platform!=='win32'},()=>{
 const ps=new PowerShell();const dir=mkdtempSync(join(tmpdir(),'termpad-acl-'));const file=join(dir,'token');writeFileSync(file,'x');
 const who=()=>ps.json<string[]>(`$r=@(foreach($p in $d.paths){ (Get-Item -LiteralPath $p -Force).GetAccessControl('Access').GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier]) | ForEach-Object { $_.IdentityReference.Value } }); ConvertTo-Json -InputObject @($r)`,{paths:[dir,file]});
 try {
  // S-1-5-32-545 = grupo Usuários, no papel das contas do Codex.
  ps.json(`$i=Get-Item -LiteralPath $d.dir -Force; $a=$i.GetAccessControl('Access'); $a.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new([Security.Principal.SecurityIdentifier]'S-1-5-32-545','Modify','ContainerInherit,ObjectInherit','None','Allow')); $i.SetAccessControl($a); $true | ConvertTo-Json`,{dir});
  assert.ok(who().filter(s=>s==='S-1-5-32-545').length>=2,'a pasta e o arquivo ficaram abertos');
  ps.json(ACL_SCRIPT+'$true | ConvertTo-Json',{paths:[dir,file]});
  assert.ok(!who().includes('S-1-5-32-545'));assert.ok(who().length>=2);
 } finally { rmSync(dir,{recursive:true,force:true}); }
});
test('PowerShell 7: os módulos dele não chegam ao PowerShell do Windows nem às abas; o resto do ambiente fica',()=>{
 const env={Path:'C:\\x',PSMODULEPATH:'C:\\Program Files\\PowerShell\\7\\Modules'};
 assert.deepEqual(windowsPowerShellEnv(env),{Path:'C:\\x'});assert.ok(env.PSMODULEPATH,'não mexe no original');
 assert.equal(shellEnv(env,undefined,'win32').PSMODULEPATH,undefined);
 assert.ok(shellEnv(env,undefined,'darwin').PSMODULEPATH,'Mac e Linux não mudam');
 const before=process.env.PSModulePath;process.env.PSModulePath='C:\\Program Files\\PowerShell\\7\\Modules';
 try { let seen:NodeJS.ProcessEnv={};new PowerShell('C:\\Windows',(_f,_a,o)=>{seen=o.env;return {status:0,stdout:'true',stderr:''};}).json('',{});
  assert.ok(!Object.keys(seen).some(k=>k.toLowerCase()==='psmodulepath'));
 } finally { if(before===undefined) delete process.env.PSModulePath; else process.env.PSModulePath=before; }
});
test('PowerShell de verdade: o motivo chega ao texto do erro',{skip:process.platform!=='win32'},()=>{
 const ps=new PowerShell();
 assert.throws(()=>ps.json("throw 'Task collision'",{}),/Task collision, /);
 assert.throws(()=>ps.json("Get-Item -LiteralPath 'C:\\nao-existe-pessoa'",{}),(e:Error)=>/PathNotFound|ItemNotFound/.test(e.message)&&!/pessoa/.test(e.message));
 assert.throws(()=>ps.json('Start-Sleep 5',{},1000),/passou de 1 s|took over 1 s/);
 assert.equal(ps.json("try { throw 'x' } catch { } ; $true | ConvertTo-Json",{}),true);
});
test('Mac/Linux dispatch and uninstall remain unchanged',()=>{
 assert.equal(servicePlatform('darwin'),'mac');assert.equal(servicePlatform('linux'),'linux');
 const base={isMac:false,hasServicePlist:false,tailscaleServeUrl:null,hooksInstalled:false,stateDirExists:true};
 assert.deepEqual(buildUninstallPlan({...base,hasWindowsService:true}),['service','state']);
 assert.deepEqual(buildUninstallPlan({...base,isMac:true,hasWindowsService:true}),['state']);
});

import { WindowsService } from '../src/service-windows.ts';
test('status over authenticated pipe performs zero PowerShell calls',async()=>{
 const path=process.platform==='win32'?'\\\\.\\pipe\\termpad-status-'+process.pid:join(tmpdir(),'termpad-status-'+process.pid);
 const server=createServer(socket=>readFrame(socket,r=>{assert.ok(validRequest(r,'fixture'));socket.end(JSON.stringify({installed:true,running:true,state:'running',pid:123})+'\n');}));
 server.listen(path);await once(server,'listening');
 try {
  const service=new WindowsService({ps:new PowerShell('C:\\Windows',()=>{assert.fail('status launched PowerShell');})});
  service.config=()=>({pipe:path,secret:'fixture'} as any);
  assert.equal((await service.status()).pid,123);
 }finally{server.close();}
});
test('registration accepts only owned current or exact legacy action, before writing config',()=>{
 assert.match(TASK_REGISTER,/\$uid -ne \$sid/);
 assert.match(TASK_REGISTER,/Arguments -ceq \$d.legacyArgs/);
 assert.ok(TASK_REGISTER.indexOf('Task collision')<TASK_REGISTER.indexOf('WriteAllText'));
});

import { rotateWindowsToken } from '../src/service-windows.ts';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readJson } from '../src/windows-supervisor.ts';
test('rotation stops before generating, protects token and starts; fixed tokens and stuck service fail closed',async()=>{
 const home=mkdtempSync(join(tmpdir(),'termpad-9b-'));
 try {
  const service=new WindowsService({home});const actions:string[]=[];
  service.config=()=>({env:{}} as any); service.preparePrivateState=()=>{actions.push('prepare');};
  service.stop=async()=>{actions.push('stop');};service.private=()=>{actions.push('private');};service.start=async()=>{actions.push('start');};
  await rotateWindowsToken(service,()=>{actions.push('generate');return 'fixture';},{});
  assert.deepEqual(actions,['prepare','stop','generate','private','start']);
  await assert.rejects(rotateWindowsToken(service,()=>assert.fail(),{TERMPAD_TOKEN:'fixture'}));
  service.config=()=>({env:{TERMPAD_TOKEN:'fixture'}} as any);
  await assert.rejects(rotateWindowsToken(service,()=>assert.fail(),{}));
  service.config=()=>({env:{}} as any);service.stop=async()=>{throw new Error('stuck');};
  await assert.rejects(rotateWindowsToken(service,()=>assert.fail(),{}),/stuck/);
  const file=join(home,'broken');writeFileSync(file,'{"secret":"fixture-private", broken');
  assert.throws(()=>readJson(file),e=>!String(e).includes('fixture-private'));
 }finally{rmSync(home,{recursive:true,force:true});}
});
