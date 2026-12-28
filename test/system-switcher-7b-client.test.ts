import { test } from 'node:test';
import assert from 'node:assert/strict';
// @ts-ignore browser JS
import { bindSystems, pageHasUnsaved } from '../public/systems.js';
// @ts-ignore módulo puro do navegador
import { offlineInputDecision } from '../public/keys.js';

test('7B: risco só de dados locais; terminal enviado não conta, dúvida conta', () => {
  const clean = { fileDirty:false, composerText:'', commitText:'', transfers:0, busy:false, draft:false, composing:false, inputAtRisk:false };
  assert.equal(pageHasUnsaved(clean), false);
  for (const risk of [{fileDirty:true}, {composerText:'x'}, {commitText:'mensagem'}, {transfers:1}, {busy:true}, {draft:true}, {composing:true}, {inputAtRisk:true}]) assert.equal(pageHasUnsaved({...clean,...risk}), true);
  assert.equal(pageHasUnsaved(null), true);
});

test('7B: ponte nova só recebe sistema e booleano; update igual não escreve e resize só uma vez', () => {
  let writes = 0, resizes = 0;
  const sent: any[] = [], callbacks: Record<string, Function> = {};
  const buttons = ['mac','linux','windows'].map(system => ({dataset:{system}, classList:{toggle(){writes++;}}, setAttribute(){writes++;}, addEventListener(name:string,fn:Function){callbacks[system+name]=fn;}}));
  const bar = { hidden:true, querySelectorAll(){return buttons;} };
  const win: any = { dispatchEvent(){resizes++;}, termpadBridge:{hasUnsavedPageState:()=>false}, webkit:{messageHandlers:{termpadSystemRequest:{postMessage(body:any){sent.push(body);}}}} };
  bindSystems({querySelector(s:string){return s==='#systems'?bar:{classList:{add(){writes++;}}};}},win);
  const states = {mac:{saved:true,online:true,inUse:true},linux:{saved:true,online:true,inUse:false},windows:{saved:false,online:false,inUse:false}};
  win.termpadSystems.update(states);
  const initial = writes;
  win.termpadSystems.update(JSON.parse(JSON.stringify(states)));
  assert.equal(writes,initial); assert.equal(resizes,1);
  const event={isTrusted:true,preventDefault(){},stopImmediatePropagation(){}};
  callbacks.linuxclick(event);
  assert.deepEqual(sent,[{system:'linux',hasUnsaved:false}]);
  win.termpadBridge.hasUnsavedPageState=()=>true; callbacks.linuxclick(event);
  delete win.termpadBridge; callbacks.linuxclick(event);
  assert.deepEqual(sent.slice(1),[{system:'linux',hasUnsaved:true},{system:'linux',hasUnsaved:true}]);
});

test('7B: função real da página detecta editor, colagem, commit, operação e composição', async () => {
  const { readFileSync } = await import('node:fs');
  const { runInNewContext } = await import('node:vm');
  const app = readFileSync('public/app.js','utf8');
  const start = app.indexOf('function hasUnsavedPageState()');
  const fn = app.slice(start, app.indexOf('\n}',start)+2);
  const context: any = {
    pageHasUnsaved, filesDirty:()=>false, composerState:null, composerTextEl:{value:''}, gitMessageEl:{value:''},
    systemTransfers:0, systemMutations:0, renameForm:{hidden:true}, renameInput:{value:''}, renamingTab:null,
    snippetLabelInput:{value:''}, snippetCmdInput:{value:''}, paletteEl:{hidden:true}, paletteMode:null, paletteInput:{value:''},
    downloadModal:{hidden:true}, downloadPathInput:{value:''}, composingFields:new Set(),
    tabs:[{inputFilter:{hasPending:()=>false},ws:{bufferedAmount:0}}],
  };
  const check = () => runInNewContext(`(${fn})()`,context);
  assert.equal(check(),false);
  context.filesDirty=()=>true; assert.equal(check(),true); context.filesDirty=()=>false;
  context.composerState={}; context.composerTextEl.value='rascunho'; assert.equal(check(),true); context.composerState=null;
  context.gitMessageEl.value='commit'; assert.equal(check(),true); context.gitMessageEl.value='';
  context.systemTransfers=1; assert.equal(check(),true); context.systemTransfers=0;
  context.systemMutations=1; assert.equal(check(),true); context.systemMutations=0;
  context.composingFields.add({}); assert.equal(check(),true); context.composingFields.clear();
  context.tabs[0].ws.bufferedAmount=1; assert.equal(check(),true); context.tabs[0].ws.bufferedAmount=0;
  context.tabs[0].inputFilter.hasPending=()=>true; assert.equal(check(),true);
});

test('7B: texto desconectado fica na colagem e nunca é reenviado ao reconectar', async () => {
  const { readFileSync } = await import('node:fs');
  const { runInNewContext } = await import('node:vm');
  const app = readFileSync('public/app.js','utf8');
  const start = app.indexOf('function sendInput(');
  const fn = app.slice(start, app.indexOf('\n}',start)+2);
  let sent=0;
  const context: any = { offlineInputDecision, systemSwitchFrozen:false, WebSocket:{OPEN:1}, composerState:null, composerTextEl:{value:''}, composerNote:{textContent:''},
    noticeTab:null, ctrlArmed:false, send(){sent++;}, isUserKeystroke(){return true;},
  };
  context.openComposer=(tab:any,text:string)=>{context.composerState={tab};context.composerTextEl.value=text;};
  context.tab={ws:{readyState:3}};
  runInNewContext(`${fn}; sendInput(tab,'abc'); sendInput(tab,'def');`,context);
  assert.equal(context.composerTextEl.value,'abcdef');
  assert.match(context.composerNote.textContent,/sem envio automático/);
  context.tab.ws.readyState=1;
  assert.equal(sent,0);
  context.systemSwitchFrozen=true;
  runInNewContext(`${fn}; sendInput(tab,'bloqueado');`,context);
  assert.equal(sent,0);
});

test('7B: risco encontrado ao preparar não consome caracteres antes da confirmação', async () => {
  const { readFileSync } = await import('node:fs');
  const { runInNewContext } = await import('node:vm');
  const app=readFileSync('public/app.js','utf8');
  const source=app.match(/prepareSystemSwitch: (\(discard = false\) => \{[^\n]*\})/)!;
  assert.ok(source);
  const context:any={hasUnsavedPageState:()=>true,systemSwitchFrozen:false};
  assert.equal(runInNewContext(`(${source[1]})(false)`,context),true);
  assert.equal(context.systemSwitchFrozen,false,'ao cancelar, o filtro de composição continua intacto');
  runInNewContext(`(${source[1]})(true)`,context);
  assert.equal(context.systemSwitchFrozen,true,'descarte só depois de consentir');
  context.systemSwitchFrozen=false; context.hasUnsavedPageState=()=>false;
  runInNewContext(`(${source[1]})(false)`,context);
  assert.equal(context.systemSwitchFrozen,true,'sem risco, congela antes da navegação direta');
});
