/** Perguntas do instalador do Mac em janelas: o percurso com um Mac de mentira e a conversa com a janela. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { PassThrough } from "node:stream";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { type Address, choiceScreen, ClosedError, demoSystem, firstParagraph, lineUi, pickTeam, runSetup, type Screen, servesFrom, signingConfig, type System, type Ui } from "../src/setup-janelas.ts";
import { buildPlistXml } from "../src/launchd.ts";

const CHOICE = choiceScreen();

/** Responde pelo título; o que não estiver no roteiro recebe o botão principal. */
function person(script: Record<string, string | string[]> = {}) {
  const seen: Screen[] = [];
  const answer = (s: Screen): string => {
    seen.push(s);
    const planned = script[s.title];
    const a = Array.isArray(planned) ? planned.shift() : planned;
    const id = a ?? s.cards?.[0]?.id ?? s.buttons.at(-1)!.id;
    assert.ok([...s.buttons, ...(s.cards ?? [])].some((x) => x.id === id), `"${id}" não está em "${s.title}"`);
    return id;
  };
  const ui: Ui = {
    ask: async (s) => answer(s),
    busy: async (s, work) => {
      if (script[s.title]) return answer(s) as "cancel";
      seen.push(s);
      return work;
    },
  };
  return { ui, seen, titles: () => seen.map((s) => s.title) };
}

function fakeMac(over: Partial<System> = {}) {
  const log: string[] = [];
  const sys: System = {
    otherInstall: () => false,
    tailscale: () => "connected",
    tailscaleIp: () => "100.64.0.9",
    open: (w) => void log.push(`open ${w}`),
    enableHttps: async () => (log.push("https"), { ok: true, url: "https://mac.exemplo.ts.net" }),
    drives: () => [],
    linkDrives: () => void log.push("drives"),
    agent: () => "missing",
    enableAgent: (n) => (log.push(`avisos ${n}`), { ok: true }),
    startServer: async (a, always) => (log.push(`servidor ${a.host} ${a.publicUrl} ${always}`), { ok: true }),
    xcodeReady: () => true,
    prepareSigning: () => true,
    installOnIpad: () => (log.push("ipad"), { done: Promise.resolve({ ok: true }), cancel: () => void log.push("cancelou") }),
    showQr: async (a: Address) => (log.push(`qr ${a.host}`), { ok: true }),
    ...over,
  };
  return { sys, log };
}

test("janelas: a primeira pergunta é Safari ou Xcode, explica os dois e recomenda o Safari", async () => {
  const p = person();
  await runSetup(p.ui, fakeMac().sys);
  assert.deepEqual(p.seen[0], CHOICE);
  assert.deepEqual(CHOICE.cards!.map((c) => c.id), ["safari", "xcode"]);
  assert.equal(CHOICE.cards![0]!.badge, "Recomendado");
  for (const c of CHOICE.cards!) assert.ok(c.text && c.items.length > 0 && c.button);
});

test("janelas: caminho do Safari, tudo sim, termina no QR e não fala de Xcode", async () => {
  const p = person();
  const { sys, log } = fakeMac({ drives: () => ["iCloud Drive", "Dropbox"], agent: () => "off" });
  await runSetup(p.ui, sys);
  assert.deepEqual(log, ["https", "drives", "avisos claude", "avisos codex", "servidor 127.0.0.1 https://mac.exemplo.ts.net true", "qr 127.0.0.1"]);
  assert.ok(!p.titles().some((t) => /Xcode|cabo/.test(t.replace(CHOICE.title, ""))));
  assert.match(p.seen.at(-1)!.lines.join(" "), /Preparar ícone/);
});

test("janelas: tudo não, nada é ligado nas contas da pessoa e o servidor fica só no Tailscale", async () => {
  const p = person({
    "Ativar a conexão segura?": "no", "Criar atalhos para a nuvem?": "no", "Receber avisos do Claude Code?": "no",
    "Receber avisos do Codex?": "no", "Abrir o TermPad junto com o Mac?": "no",
  });
  const { sys, log } = fakeMac({ drives: () => ["Dropbox"], agent: () => "off" });
  await runSetup(p.ui, sys);
  assert.deepEqual(log, ["servidor 100.64.0.9 null false", "qr 100.64.0.9"]);
  assert.doesNotMatch(p.seen.at(-1)!.lines.join(" "), /avisos/, "sem HTTPS não promete avisos");
});

test("janelas: sem Tailscale, só abre para o Wi-Fi se a pessoa pedir", async () => {
  const none = { tailscale: () => "missing" as const, tailscaleIp: () => null };
  const closed = fakeMac(none);
  const p = person({ "Falta instalar o Tailscale": ["get", "check", "skip"] });
  await runSetup(p.ui, closed.sys);
  assert.deepEqual(closed.log, ["open tailscale-site", "servidor 127.0.0.1 null true"], "o botão principal é o fechado, e não há QR inútil");
  const open = fakeMac(none);
  await runSetup(person({ "Falta instalar o Tailscale": "skip", "Usar pelo Wi-Fi de casa?": "wifi" }).ui, open.sys);
  assert.deepEqual(open.log, ["servidor 0.0.0.0 null true", "qr 0.0.0.0"]);
});

test("janelas: conexão segura que falha explica, deixa tentar de novo e nunca abre para a rede", async () => {
  let n = 0;
  const { sys, log } = fakeMac({ enableHttps: async () => (n++ === 0 ? { ok: false, reason: "motivo do teste" } : { ok: true, url: "https://x.ts.net" }) });
  const p = person();
  await runSetup(p.ui, sys);
  assert.ok(p.seen.some((s) => s.lines.includes("motivo do teste")));
  assert.match(log[0]!, /servidor 127\.0\.0\.1 https:\/\/x\.ts\.net/);
  const cancelled = fakeMac();
  await runSetup(person({ "Ativando a conexão segura…": "cancel" }).ui, cancelled.sys);
  assert.ok(cancelled.log.includes("servidor 100.64.0.9 null true"));
});

test("janelas: caminho do Xcode, com as faltas resolvidas uma a uma", async () => {
  let xcode = 0;
  let account = 0;
  const p = person({ [CHOICE.title]: "xcode", "Falta instalar o Xcode": ["store", "check"], "Entre com a sua conta da Apple no Xcode": ["open", "check"] });
  const { sys, log } = fakeMac({ xcodeReady: () => xcode++ >= 2, prepareSigning: () => account++ >= 2 });
  await runSetup(p.ui, sys);
  assert.deepEqual(log.slice(2), ["open xcode-store", "open xcode", "ipad", "qr 127.0.0.1"]);
  assert.match(p.seen.at(-1)!.lines.join(" "), /Escanear QR Code do Mac/);
});

test("janelas: em qualquer ponto do Xcode dá para voltar ao Safari", async () => {
  for (const [title, over] of [
    ["Falta instalar o Xcode", { xcodeReady: () => false }],
    ["Entre com a sua conta da Apple no Xcode", { prepareSigning: () => false }],
    ["Ligue o iPad ao Mac com o cabo", {}],
    ["O app não foi instalado", { installOnIpad: () => ({ done: Promise.resolve({ ok: false as const, reason: "sem iPad" }), cancel: () => {} }) }],
  ] as const) {
    const p = person({ [CHOICE.title]: "xcode", [title]: "safari" });
    const { sys, log } = fakeMac(over);
    await runSetup(p.ui, sys);
    assert.equal(log.at(-1), "qr 127.0.0.1", title);
    assert.match(p.seen.at(-1)!.lines.join(" "), /Preparar ícone/, title);
  }
});

test("janelas: cancelar a instalação no iPad encerra o trabalho e deixa tentar de novo", async () => {
  const p = person({ [CHOICE.title]: "xcode", "Instalando no iPad…": ["cancel"], "Instalação cancelada": "safari" });
  const { sys, log } = fakeMac();
  await runSetup(p.ui, sys);
  assert.ok(log.includes("cancelou"));
});

test("janelas: servidor que não liga não leva a um QR que não funciona", async () => {
  const p = person({ "O TermPad não ligou": ["again", "quit"] });
  const { sys, log } = fakeMac({ startServer: async () => ({ ok: false, reason: "porta ocupada" }) });
  await runSetup(p.ui, sys);
  assert.deepEqual(log, ["https"]);
  assert.ok(p.seen.at(-1)!.lines.includes("porta ocupada"));
});

test("janelas: avisos já ligados ou agente ausente não perguntam; erro não derruba o resto", async () => {
  const p = person();
  const { sys, log } = fakeMac({ agent: (n) => (n === "claude" ? "off" : "on"), enableAgent: () => ({ ok: false, reason: "arquivo quebrado" }) });
  await runSetup(p.ui, sys);
  assert.ok(p.titles().includes("Não consegui ligar os avisos do Claude Code"));
  assert.ok(!p.titles().some((t) => t.includes("Codex")));
  assert.equal(log.at(-1), "qr 127.0.0.1");
});

test("janelas: 'Novo QR' gera outro", async () => {
  const { sys, log } = fakeMac();
  await runSetup(person({ "Tudo pronto!": ["again", "again", "done"] }).ui, sys);
  assert.equal(log.filter((l) => l.startsWith("qr")).length, 3);
});

test("conversa: só aceita resposta da tela atual e com botão que existe", async () => {
  const input = new PassThrough();
  const out: string[] = [];
  const ui = lineUi(input, (l) => out.push(l));
  const reply = ui.ask({ title: "t", lines: [], buttons: [{ id: "no", label: "Não" }, { id: "yes", label: "Sim" }] });
  assert.equal(out.length, 1);
  assert.ok(!out[0]!.includes("\n"));
  for (const bad of ["lixo", "null", '{"id":9,"answer":"yes"}', '{"id":1,"answer":"apagar"}', '{"id":1,"answer":5}', '{"id":1}']) input.write(`${bad}\n`);
  input.write('{"id":1,"answer":"no"}\n');
  assert.equal(await reply, "no");
});

test("conversa: janela fechada para tudo, sem responder pela pessoa", async () => {
  const input = new PassThrough();
  const ui = lineUi(input, () => {});
  const { sys, log } = fakeMac();
  const run = runSetup(ui, sys);
  input.end();
  await assert.rejects(run, ClosedError);
  assert.deepEqual(log, []);
  await assert.rejects(ui.ask({ title: "", lines: [], buttons: [] }), ClosedError);
});

test("conversa: espera termina sozinha ou por cancelamento", async () => {
  const input = new PassThrough();
  const ui = lineUi(input, () => {});
  assert.equal(await ui.busy({ title: "", lines: [], buttons: [] }, Promise.resolve(7)), 7);
  const r = ui.busy({ title: "", lines: [], buttons: [{ id: "cancel", label: "Cancelar" }] }, new Promise<number>(() => {}));
  input.write('{"id":2,"answer":"cancel"}\n');
  assert.equal(await r, "cancel");
});

test("demonstração: passa por todas as janelas dos dois caminhos", async () => {
  const p = person({ [CHOICE.title]: "xcode" });
  await runSetup(p.ui, demoSystem(0));
  for (const t of ["Falta instalar o Tailscale", "Ativar a conexão segura?", "Criar atalhos para a nuvem?", "Receber avisos do Claude Code?", "Receber avisos do Codex?", "Abrir o TermPad junto com o Mac?", "Falta instalar o Xcode", "Entre com a sua conta da Apple no Xcode", "Instalando no iPad…", "O app está no iPad", "Tudo pronto!"]) {
    assert.ok(p.titles().includes(t), t);
  }
});

test("programa de verdade em --demo: só JSON no stdout e sai limpo quando a janela fecha", async () => {
  const child = spawn(process.execPath, [fileURLToPath(new URL("../src/setup-janelas.ts", import.meta.url)), "--demo"], { stdio: ["pipe", "pipe", "pipe"], env: { ...process.env, TERMPAD_LANG: "pt" } });
  const first = await new Promise<string>((r) => createInterface({ input: child.stdout }).once("line", r));
  child.stdin.end(); // antes de conferir: uma falha não pode deixar o programa aberto
  assert.equal(await new Promise((r) => child.on("exit", r)), 0);
  assert.equal((JSON.parse(first) as Screen).title, CHOICE.title);
});

test("Xcode: acha o time da conta sozinho e recusa valor estranho", () => {
  const teams = { a: [{ teamID: "AAAAA11111" }], b: [{ teamID: "BBBBB22222" }] };
  assert.equal(pickTeam(JSON.stringify({ teams })), "AAAAA11111");
  assert.equal(pickTeam(JSON.stringify({ teams, last: "BBBBB22222" })), "BBBBB22222");
  assert.equal(pickTeam(JSON.stringify({ teams, last: "ZZZZZ99999" })), "AAAAA11111");
  for (const bad of ["", "{}", "null", '{"teams":{"a":[{"teamID":"x\\nOUTRA = 1"}]}}', '{"teams":{"a":[null]}}']) assert.equal(pickTeam(bad), null, bad);
  assert.match(signingConfig("AAAAA11111"), /DEVELOPMENT_TEAM = AAAAA11111\nPRODUCT_BUNDLE_IDENTIFIER = io\.termpad\.aaaaa11111\n/);
});

test("mensagem de erro longa mostra só o começo, sem comandos de Terminal", () => {
  assert.equal(firstParagraph("iPad está longe\nagora.\n\nRode npm run ios:deploy"), "iPad está longe agora.");
});

test("outro TermPad funcionando neste Mac: avisa e para, sem tocar em nada", async () => {
  const p = person();
  const { sys, log } = fakeMac({ otherInstall: () => true });
  await runSetup(p.ui, sys);
  assert.deepEqual(p.titles(), ["O TermPad já está neste Mac"]);
  assert.deepEqual(log, []);
  const plist = (dir: string) => buildPlistXml({ nodePath: "/n", entryPath: `${dir}/src/main.ts`, workingDir: dir, homeDir: "/Users/ana", logDir: "/l", keepAwake: true, env: {} });
  assert.equal(servesFrom(plist("/Users/ana/termpad"), "/Users/ana/termpad"), true);
  assert.equal(servesFrom(plist("/Users/ana & cia/termpad"), "/Users/ana & cia/termpad"), true);
  assert.equal(servesFrom(plist("/Users/ana/termpad"), "/Users/ana/termpad2"), false);
});
