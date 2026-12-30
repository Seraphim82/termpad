import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
// @ts-ignore módulo puro do navegador
import { offlineInputDecision, applyCtrl, isUserKeystroke } from '../public/keys.js';

const discarded = ['', '\x1b[I', '\x1b[O', '\x1b[M !!', '\x1b[<0;12;4M', '\x1b[12;3R', '\x1b[?1;2c', '\x1b]10;rgb:ffff/ffff/ffff\x1b\\', '\x1b[A', '\x1bOD', '\r', '\n', '\r\n', '\t', '\x1b', '\x03', '\x00', '\x7f', '\u009b12;3R'];

test('7C: foco, mouse, respostas automáticas e controles não viram texto offline', () => {
  for (const data of discarded) assert.deepEqual(offlineInputDecision(data, false, false), { kind:'discard' }, JSON.stringify(data));
});

test('7C: letras e colagem preservam só texto; outra aba fica protegida', () => {
  for (const [data,text] of [['a','a'],['ação 👋','ação 👋'],[' ',' '],['linha 1\nlinha 2','linha 1\nlinha 2'],['\x1b[200~um\ndois\x1b[201~','um\ndois']]) {
    assert.deepEqual(offlineInputDecision(data,false,false), {kind:'open',text});
    assert.deepEqual(offlineInputDecision(data,true,true), {kind:'append',text});
    assert.deepEqual(offlineInputDecision(data,true,false), {kind:'blocked'});
  }
  for (const data of ['\x1b[200~incompleto','\x1b[200~x\x1b[A\x1b[201~','\x1b[200~\x1b[201~']) assert.deepEqual(offlineInputDecision(data,false,false),{kind:'discard'});
});

const app=readFileSync('public/app.js','utf8');
const start=app.indexOf('function sendInput(');
const source=app.slice(start, app.indexOf('\n}',start)+2);
function fixture(connected=false) {
  const sent:string[]=[], notices:string[]=[];
  const c:any={offlineInputDecision,applyCtrl,isUserKeystroke,systemSwitchFrozen:false,WebSocket:{OPEN:1},composerState:null,composerTextEl:{value:''},composerNote:{textContent:''},noticeTab:null,ctrlArmed:true,
    send(_tab:any,msg:any){sent.push(msg.d);},setStatus(text:string){notices.push(text);},setCtrl(on:boolean){c.ctrlArmed=on;},hideNotice(){},
  };
  c.openComposer=(tab:any,text:string)=>{c.composerState={tab};c.composerTextEl.value=text;};
  c.tab={ws:{readyState:connected?1:3}};
  const send=(data:string)=>{c.data=data;runInNewContext(`${source};sendInput(tab,data);`,c);};
  return {c,sent,notices,send};
}

test('7C: sendInput offline descarta códigos, mantém Ctrl e o rascunho de outra aba', () => {
  const f=fixture();
  for(const data of discarded) f.send(data);
  assert.equal(f.c.composerState,null);
  assert.equal(f.c.ctrlArmed,true);
  assert.deepEqual(f.sent,[]);
  f.send('\x1b[200~texto\ncolado\x1b[201~');
  assert.equal(f.c.composerTextEl.value,'texto\ncolado');
  f.send('!'); assert.equal(f.c.composerTextEl.value,'texto\ncolado!');
  const other={}; f.c.composerState={tab:other}; f.c.composerTextEl.value='rascunho de outra aba';
  f.send('novo');
  assert.equal(f.c.composerState.tab,other);
  assert.equal(f.c.composerTextEl.value,'rascunho de outra aba');
  assert.match(f.notices.at(-1)!,/Sem conexão/);
  assert.match(f.c.composerNote.textContent,/outra aba.*rascunho foi mantido/);
  assert.equal(f.c.ctrlArmed,true);
});

test('7C: conectado envia os dados como antes, inclusive controles e colagem', () => {
  const f=fixture(true); f.c.ctrlArmed=false;
  for(const data of [...discarded.filter(Boolean),'abc','\x1b[200~texto\x1b[201~']) f.send(data);
  assert.deepEqual(f.sent,[...discarded.filter(Boolean),'abc','\x1b[200~texto\x1b[201~']);
  assert.equal(f.c.composerState,null);
  f.c.ctrlArmed=true; f.send('c');
  assert.equal(f.sent.at(-1),'\x03'); assert.equal(f.c.ctrlArmed,false);
});
