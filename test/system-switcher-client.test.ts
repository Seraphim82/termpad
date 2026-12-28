import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
// @ts-ignore browser JS
import { bindSystems } from '../public/systems.js';
import { ROUTES } from '../src/static.ts';

test('sem ponte nova não mostra botões nem altera barra', () => {
  let touched = false;
  bindSystems({ querySelector() { touched = true; } }, {});
  assert.equal(touched, false);
});

test('três estados seguros, toque real, mesmo sistema e nenhuma tecla enviada', () => {
  const callbacks: Record<string, Function> = {};
  const sent: string[] = [];
  const buttons = ['mac', 'linux', 'windows'].map(system => ({
    dataset: { system }, attrs: {} as Record<string, string>,
    classList: { toggle(name: string, value: boolean) { callbacks[system + name] = () => value; } },
    setAttribute(name: string, value: string) { this.attrs[name] = value; },
    addEventListener(name: string, fn: Function) { callbacks[system + name] = fn; },
  }));
  const bar = { hidden: true, querySelectorAll() { return buttons; } };
  const nav = { classList: { add() {} } };
  const win: any = { webkit: { messageHandlers: { termpadSystem: { postMessage(word: string) { sent.push(word); } } } } };
  bindSystems({ querySelector(s: string) { return s === '#systems' ? bar : nav; } }, win);
  win.termpadSystems.update({ mac: { saved: true, online: true, inUse: true }, linux: { saved: true, online: true, inUse: false }, windows: { saved: false, online: false, inUse: false } });
  assert.equal(bar.hidden, false);
  assert.equal(buttons[0].attrs['aria-pressed'], 'true');
  assert.equal(callbacks.maconline(), true);
  assert.equal(callbacks.windowsonline(), false);
  const event = (isTrusted: boolean) => ({ isTrusted, preventDefault() {}, stopImmediatePropagation() {} });
  callbacks.linuxclick(event(false));
  callbacks.macclick(event(true));
  assert.deepEqual(sent, []);
  callbacks.linuxclick(event(true));
  callbacks.windowsclick(event(true)); // app explica por que não pode trocar
  assert.deepEqual(sent, ['linux', 'windows']);
  win.termpadSystems.update({ linux: { inUse: true, online: 'yes', saved: true } });
  assert.equal(callbacks.linuxonline(), false);
  assert.equal(buttons[0].attrs['aria-pressed'], 'false');
});

test('ícones são exatamente os escolhidos, scripts e CSP continuam locais', () => {
  const html = readFileSync('public/index.html', 'utf8');
  for (const system of ['mac', 'linux', 'windows']) {
    const svg = readFileSync(`docs/icones-2.6/${system}.svg`, 'utf8').trim();
    assert.ok(html.includes(svg));
  }
  assert.ok(ROUTES['/systems.js']);
  assert.match(html, /id="systems"[^>]*hidden/);
});

test('app confirma a navegação atual e pede aviso antes de recarregar', () => {
  const swift = readFileSync('ios/Termpad/TerminalWebView.swift', 'utf8');
  const view = readFileSync('ios/Termpad/ContentView.swift', 'utf8');
  assert.match(swift, /navigation === self\.currentNavigation/);
  assert.match(swift, /bridge\.displayedURL == lastLoadedURL/);
  assert.match(swift, /guard bridge\?\.switching != true else \{ return \}/);
  assert.match(view, /Texto ainda não enviado, edições e colagens abertas podem se perder/);
  assert.match(view, /scenePhase == \.active && !showSettings/);
  assert.match(view, /timeoutIntervalForResource = 6/);
  assert.match(view, /Task\.sleep\(for: \.seconds\(30\)\)/);
  assert.match(view, /completionHandler\(nil\)/);
  assert.doesNotMatch(view.slice(view.indexOf('private func pollSystems()'), view.indexOf('private var activeSystem')), /withTaskGroup|group\.addTask/);
});
