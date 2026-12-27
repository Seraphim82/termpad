/** Executa as funções reais do cliente com DOM/rede controlados, sem push ou serviço em uso. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";
// @ts-ignore: módulo JS do navegador.
import { nativeNoticeStep } from "../public/keys.js";

const app = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
function source(name: string) {
  const found = new RegExp(`^(?:async )?function ${name}\\([^]*?^}`, "m").exec(app);
  assert.ok(found, name);
  return found[0];
}

function client(shared = new Map<string, string>()) {
  let timer: (() => void) | undefined;
  const panels = [{ hidden: true }, { hidden: true }, { hidden: true }];
  const state = {
    shown: 0, text: "", actions: [] as { label: string; run: () => Promise<void> | void }[],
    focused: 0, opened: [] as string[], copied: [] as string[], api: [] as string[], ntfy: 0, enabled: 0,
  };
  const context = createContext({
    nativeNoticeStep, isNativeApp: true, token: "fixture", WebSocket: { OPEN: 1 },
    tabs: [{ ws: { readyState: 1 } }, { ws: { readyState: 1 } }, { ws: { readyState: 1 } }],
    loginForm: panels[0], pushPanel: { hidden: true },
    document: { querySelectorAll: () => panels, visibilityState: "visible" },
    navigator: {
      locks: { request: async (_: string, __: unknown, cb: (lock: object) => void) => cb({}) },
      clipboard: { writeText: async (text: string) => { state.copied.push(text); } },
    },
    window: {
      setTimeout: (cb: () => void) => { timer = cb; return 1; },
      open: (url: string, target: string) => { assert.equal(target, "_blank"); state.opened.push(url); },
    },
    clearTimeout: () => { timer = undefined; }, AbortSignal, URL,
    activeTab: { term: { focus: () => { state.focused++; } } },
    STORE: { nativeNotice: "seen", ntfyHere: "here" },
    store: { get: (key: string) => shared.get(key) ?? null, set: (key: string, value: string) => shared.set(key, value) },
    showPushPanel: (text: string, _: unknown, actions: typeof state.actions) => {
      state.shown++; state.text = text; state.actions = actions;
      runInContext("nativeNoticeActive = false; pushPanel.hidden = false", context);
    },
    pushApi: async (path: string) => {
      state.api.push(path);
      return { ntfy: { enabled: false, topic: null, server: "https://ntfy.sh" } };
    },
    renderNotifyBtn: () => {}, flashStatus: () => {}, notifyBtn: {}, mode: "ntfy",
    location: { protocol: "https:", origin: "https://server.example", pathname: "/", search: "?old=1", hash: "#t=fixture" },
    showNtfyPanel: () => { state.ntfy++; }, turnOnNtfy: async () => { state.enabled++; },
    apiFetch: async (path: string) => {
      state.api.push(path);
      return { ok: true, json: async () => ({ code: "a".repeat(22) }) };
    },
  });
  runInContext(`
    let pushConfig = null, pushConfigReady = false, pushConfigLoading = false, pushOn = false, pushBusy = false;
    let nativeNoticeTimer, nativeNoticeActive = false, nativeNoticePending = false, nativeNoticeSeen = false;
    ${["nativeNoticeBlocked", "scheduleNativeNotice", "maybeNativeNotice", "showNativeNoticeChoice", "openNativeInstallGuide", "hidePushPanel", "refreshPush"].map(source).join("\n")}
  `, context);
  return {
    context, state, panels, shared,
    run: (code: string) => runInContext(code, context),
    tick: async () => { const cb = timer; timer = undefined; cb?.(); await Promise.resolve(); },
    ready: () => runInContext('pushConfigReady = true; pushConfig = { ntfy: { enabled: false, topic: null } }', context),
  };
}

test("cliente nativo: falha/503/timeout não marca visto; próxima leitura boa oferece", async () => {
  for (const error of [new Error("503"), new DOMException("timeout", "TimeoutError")]) {
    const c = client();
    c.context.pushApi = async () => { throw error; };
    await c.run("refreshPush()");
    c.run("maybeNativeNotice()");
    assert.equal(c.state.shown, 0);
    assert.equal(c.shared.has("seen"), false);
    c.context.pushApi = async () => ({ ntfy: { enabled: false, topic: null } });
    await c.run("refreshPush()"); await c.tick();
    assert.equal(c.state.shown, 1);
  }
});

test("cliente nativo: leitura lenta e leituras simultâneas não antecipam nem duplicam escolha", async () => {
  const c = client();
  let finish!: (value: unknown) => void;
  let calls = 0;
  c.context.pushApi = () => { calls++; return new Promise((resolve) => { finish = resolve; }); };
  const pending = c.run("refreshPush()");
  await c.run("refreshPush()");
  c.run("maybeNativeNotice()");
  assert.equal(c.state.shown, 0); assert.equal(c.shared.has("seen"), false); assert.equal(calls, 1);
  finish({ ntfy: { enabled: false, topic: null } });
  await pending; await c.tick();
  assert.equal(c.state.shown, 1);
});

test("cliente nativo: três abas, reconexão, reabertura e outra página da mesma origem = uma escolha", async () => {
  const c = client(); c.ready();
  c.run("scheduleNativeNotice(); scheduleNativeNotice(); scheduleNativeNotice()"); await c.tick();
  assert.equal(c.state.shown, 1);
  c.run("hidePushPanel(); scheduleNativeNotice()"); await c.tick();
  assert.equal(c.state.shown, 1); assert.equal(c.state.focused, 0);
  const reopened = client(c.shared); reopened.ready(); reopened.run("maybeNativeNotice()");
  assert.equal(reopened.state.shown, 0);
  const otherServer = client(); otherServer.ready(); otherServer.run("maybeNativeNotice()");
  assert.equal(otherServer.state.shown, 1);
});

test("cliente nativo: espera cada painel e suspende escolha quando chega aprovação", async () => {
  for (let i = 0; i < 3; i++) {
    const c = client(); c.ready(); c.panels[i].hidden = false;
    c.run("maybeNativeNotice()");
    assert.equal(c.state.shown, 0); assert.equal(c.shared.has("seen"), false);
    c.panels[i].hidden = true; c.run("maybeNativeNotice()"); assert.equal(c.state.shown, 1);
    c.panels[1].hidden = false; c.run("scheduleNativeNotice()");
    assert.equal(c.run("pushPanel.hidden"), true);
    await c.tick(); assert.equal(c.state.shown, 1);
    c.panels[1].hidden = true; c.run("scheduleNativeNotice()"); await c.tick();
    assert.equal(c.state.shown, 2, "retoma só a escolha interrompida");
  }
});

test("cliente nativo: não aparece offline, oculto ou para canal já confirmado", () => {
  for (const change of [
    "tabs.forEach(t => t.ws.readyState = 3)",
    "document.visibilityState = 'hidden'",
    "pushConfig.ntfy = { enabled: true, topic: 'ficticio' }; store.set('here', 'ficticio')",
  ]) {
    const c = client(); c.ready(); c.run(change); c.run("maybeNativeNotice()");
    assert.equal(c.state.shown, 0); assert.equal(c.shared.has("seen"), false);
  }
});

test("cliente nativo: escolha não liga/desliga nem testa push; ntfy ligado reaproveita canal", async () => {
  const c = client(); c.ready(); c.run("showNativeNoticeChoice()");
  assert.deepEqual(c.state.api, []); assert.equal(c.state.enabled, 0);
  c.context.pushApi = async () => ({ ntfy: { enabled: true, topic: "ficticio" } });
  await c.state.actions.find((a) => a.label === "Usar app ntfy")!.run();
  assert.equal(c.state.ntfy, 1); assert.equal(c.state.enabled, 0);
  const off = client(); off.ready(); off.run("showNativeNoticeChoice()");
  await off.state.actions.find((a) => a.label === "Usar app ntfy")!.run();
  assert.equal(off.state.enabled, 1, "só liga depois do toque");
});

test("cliente nativo: navegador recebe só código efêmero, direto no toque; desistência volta à escolha", async () => {
  const c = client(); c.ready();
  await c.run("openNativeInstallGuide()");
  assert.deepEqual(c.state.api, ["/api/pair/new"]);
  assert.deepEqual(c.state.opened, [], "preparar não abre janela antes do toque");
  await c.state.actions.find((a) => a.label === "Abrir Safari conectado")!.run();
  assert.deepEqual(c.state.opened, ["https://server.example/?install=1#p=" + "a".repeat(22)]);
  await c.state.actions.find((a) => a.label === "Copiar link para o Safari")!.run();
  assert.deepEqual(c.state.copied, c.state.opened, "só o link de uso único, sem token");
  assert.equal([...c.shared.values()].includes("a".repeat(22)), false);
  await c.state.actions.find((a) => a.label === "Voltar à escolha")!.run();
  assert.match(c.state.text, /Como receber avisos/);
});

test("cliente nativo: HTTP e código inválido não tentam abrir Safari", async () => {
  const http = client(); http.run("location.protocol = 'http:'"); await http.run("openNativeInstallGuide()");
  assert.deepEqual(http.state.api, []); assert.deepEqual(http.state.opened, []);
  assert.match(http.state.text, /HTTPS/);
  const c = client();
  c.context.apiFetch = async () => ({ ok: true, json: async () => ({ code: "invalid" }) });
  await c.run("openNativeInstallGuide()");
  assert.deepEqual(c.state.opened, []); assert.match(c.state.text, /Não consegui/);
});

test("cliente nativo: link vencido não abre nem é copiado; pode gerar outro", async () => {
  const c = client();
  c.context.apiFetch = async () => ({ ok: true, json: async () => ({ code: "a".repeat(22), expiresInSec: -1 }) });
  await c.run("openNativeInstallGuide()");
  await c.state.actions.find((a) => a.label === "Abrir Safari conectado")!.run();
  assert.deepEqual(c.state.opened, []); assert.match(c.state.text, /expirou/);
  assert.ok(c.state.actions.some((a) => a.label === "Preparar de novo"));
});

test("persistência nativa: WKWebView usa armazenamento padrão, sem limpeza do localStorage", () => {
  const swift = readFileSync(new URL("../ios/Termpad/TerminalWebView.swift", import.meta.url), "utf8");
  assert.match(swift, /let config = WKWebViewConfiguration\(\)/);
  assert.doesNotMatch(swift, /nonPersistent\(|removeData\(|localStorage\.clear/);
  const blank = swift.slice(swift.indexOf("createWebViewWith configuration:"), swift.indexOf("/// `url` é a URL lógica"));
  assert.match(blank, /scheme == "http" \|\| scheme == "https"/);
  assert.match(blank, /UIApplication\.shared\.open\(url\)/, "app existente abre _blank inclusive da mesma origem");
  assert.doesNotMatch(blank, /url\.host/, "não restringe a endereços de outro servidor");
  assert.match(app, /AbortSignal\.timeout\(5000\)/);
});
