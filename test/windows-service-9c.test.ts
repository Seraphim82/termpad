import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {WindowsService} from '../src/service-windows.ts';
import * as tools from '../src/windows-service-tools.ts';
import {restartDelay} from '../src/windows-supervisor.ts';
const source=(name:string)=>readFileSync(new URL('../src/'+name,import.meta.url),'utf8');
test('9C.1 validate previous exact action before stop, restore previous registration on failure',()=>{
 const s=source('service-windows.ts');
 assert.ok(s.indexOf('TASK_VALIDATE,{')<s.indexOf('await this.stop(false)',s.indexOf('async install(')));
 assert.match(tools.TASK_REGISTER,/previousArguments/);
 assert.match(s,/TASK_RESTORE/);
});
test('9C.2 absent pipe without runtime allows removal; existing silent pipe fails closed',async()=>{
 const home=mkdtempSync(join(tmpdir(),'termpad-9c-'));let calls=0;
 const svc=new WindowsService({home,ps:new tools.PowerShell('C:\\Windows',()=>{calls++;return {status:0,stdout:'true',stderr:''};})});
 svc.config=()=>({pipe:join(home,'absent'),secret:'fixture',taskName:'fixture'} as any);
 try {await svc.stop(true);assert.equal(calls,1);}finally{rmSync(home,{recursive:true,force:true});}
});
test('9C.3 retry indefinitely at five minutes with scheduled recovery',()=>{
 assert.equal(restartDelay(8,10),300000);assert.equal(restartDelay(100,10),300000);
 assert.match(tools.TASK_REGISTER,/RepetitionInterval/);assert.match(tools.TASK_REGISTER,/Minutes 5/);
 assert.doesNotMatch(source('windows-supervisor.ts'),/delay === null/);
});
test('9C.4 emergency native waits fit the outer PowerShell deadline',()=>{
 const native=Number(/WaitForExit\((\d+)\)/.exec(tools.STOP_TREE)![1]);
 let timeout=0;
 new tools.PowerShell('C:\\Windows',(_f,_a,o)=>{timeout=o.timeout;return {status:0,stdout:'true',stderr:''};}).json(tools.STOP_TREE,{});
 assert.ok(timeout>native*2,`${timeout} vs ${native} (two processes)`);
});
test('9C.5 probe uses server config resolver, including empty host and Tailscale',()=>{
 const s=source('windows-supervisor.ts');assert.match(s,/loadConfig\(/);assert.doesNotMatch(s,/c.env.TERMPAD_HOST \|\| '127.0.0.1'/);
});
test('9C.6 obsolete primitives and job comment removed',()=>{
 const s=source('windows-service-tools.ts');for(const name of ['QUERY_LISTENER','CURRENT_SID','TASK_DISABLE','TASK_DELETE','stopOwnedTree']) assert.ok(!s.includes(name),name);
 assert.doesNotMatch(source('windows-supervisor.ts'),/Windows job/);
});

import {createServer} from 'node:net';
import {once} from 'node:events';
import {mkdirSync,writeFileSync} from 'node:fs';
test('9C.2 silent existing pipe without identity refuses removal',async()=>{
 const home=mkdtempSync(join(tmpdir(),'termpad-9c-silent-'));
 const path=process.platform==='win32'?'\\\\.\\pipe\\termpad-silent-'+process.pid:join(home,'pipe');
 const server=createServer(socket=>{socket.on('error',()=>{});socket.resume();});server.listen(path);await once(server,'listening');
 const svc=new WindowsService({home,ps:new tools.PowerShell('C:\\Windows',()=>assert.fail('must not remove'))});
 svc.config=()=>({pipe:path,secret:'fixture',taskName:'fixture'} as any);
 try{await assert.rejects(svc.stop(true),/identidade indisponível|identity unavailable/);}finally{server.close();rmSync(home,{recursive:true,force:true});}
});
test('9C.1 real controller keeps service on collision and rolls config back after registration failure',async()=>{
 const home=mkdtempSync(join(tmpdir(),'termpad-9c-rollback-'));let collision=false;const actions:string[]=[];
 const ps=new tools.PowerShell('C:\\Windows',(_file,args)=>{
  const script=Buffer.from(args.at(-1)!,'base64').toString('utf16le');
  if(script.endsWith(tools.TASK_VALIDATE)) {actions.push('validate'); if(collision)return{status:1,stdout:'',stderr:''};return {status:0,stdout:JSON.stringify({xml:'fixture-xml',name:'fixture'}),stderr:''};}
  if(script.endsWith(tools.TASK_REGISTER)){actions.push('register');writeFileSync(svc.configPath,JSON.stringify({partiallyWritten:true}));return {status:1,stdout:'',stderr:''};}
  if(script.endsWith(tools.TASK_RESTORE)){actions.push('restore');return {status:0,stdout:'true',stderr:''};}
  assert.fail('unexpected operation');
 });
 const svc=new WindowsService({home,project:'C:\\B & João',node:'C:\\new\\node.exe',ps});
 mkdirSync(svc.dir,{recursive:true});const previous={node:'C:\\old\\node.exe',supervisor:'C:\\A\\src\\windows-supervisor.ts',env:{},secret:'fixture'};
 writeFileSync(svc.configPath,JSON.stringify(previous));svc.stop=async()=>{actions.push('stop');};
 try{
  collision=true;await assert.rejects(svc.install({}));assert.deepEqual(actions,['validate']);
  collision=false;actions.length=0;await assert.rejects(svc.install({}));assert.deepEqual(actions,['validate','stop','register','restore']);assert.deepEqual(svc.config(),previous);
 }finally{rmSync(home,{recursive:true,force:true});}
});
