/** Instalador em português e inglês: escolha do idioma e nenhum texto esquecido. */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { COMMANDS, COMMANDS_EN, helpText } from "../src/cli.ts";
import { detectIdioma, idiomaFrom, savedIdioma, saveIdioma, setIdioma } from "../src/idioma.ts";
import { buildQrWindowHtml } from "../src/qr-window.ts";
import { ipadNextSteps } from "../src/setup.ts";
import { demoSystem, runSetup, type Screen, type System } from "../src/setup-janelas.ts";
import { STEP_TEXT, STEP_TEXT_EN } from "../src/uninstall.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
/** Letras e palavras que só aparecem em português. */
const PT = /[ãõçáéíóúâêôà]|\b(não|para|com|uma|você|rode|nada|abra|sem|pelo|pela)\b/i;
/** Botões do app do iPad, que ainda é só em português: o inglês cita o nome e explica ao lado. */
const APP = /“[^”]+”/g;
after(() => setIdioma("pt"));

test("idioma: português para pt, inglês para os outros, português quando não dá para saber", () => {
  for (const pt of ["pt_BR.UTF-8", "pt-PT", "pt", "PT_BR"]) assert.equal(idiomaFrom(pt), "pt", pt);
  for (const en of ["en_US.UTF-8", "es_ES", "fr", "cs_CZ", "ptx"]) assert.equal(idiomaFrom(en), "en", en);
  for (const none of ["C", "C.UTF-8", "POSIX", "", undefined]) assert.equal(idiomaFrom(none), null, none);
  assert.equal(detectIdioma({}, undefined), "pt");
  assert.equal(detectIdioma({ LANG: "en_US.UTF-8" }, undefined), "en");
  assert.equal(detectIdioma({ LANG: "pt_BR.UTF-8", LC_ALL: "en_GB" }, undefined), "en");
  assert.equal(detectIdioma({ LANG: "pt_BR.UTF-8" }, "en\n"), "en", "numa aba do iPad vale o da instalação");
  assert.equal(detectIdioma({ LANG: "pt_BR.UTF-8", TERMPAD_LANG: "en" }, "pt"), "en");
  assert.equal(detectIdioma({ TERMPAD_LANG: "../x" }, "xx"), "pt");
});

test("idioma: o da instalação fica guardado", () => {
  const home = mkdtempSync(join(tmpdir(), "termpad-idioma-"));
  try {
    assert.equal(savedIdioma(home), undefined);
    saveIdioma("en", home);
    assert.equal(savedIdioma(home), "en\n");
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("janelas em inglês: nenhuma tela com português esquecido, em todos os caminhos", async () => {
  const seen = new Map<string, Screen>();
  const fail = async () => ({ ok: false as const, reason: "x" });
  const run = async (over: Partial<System>, choice: string, wrong: boolean) => {
    const times = new Map<string, number>();
    const answer = (s: Screen) => {
      seen.set(s.title, s);
      const n = (times.get(s.title) ?? 0) + 1;
      times.set(s.title, n);
      // Depois de repetir, sai pelo primeiro botão: passa também pelas telas de erro.
      return s.cards ? choice : (wrong && n > 1) || n > 3 ? s.buttons[0]!.id : s.buttons.at(-1)!.id;
    };
    await runSetup({ ask: async (s) => answer(s), busy: async (s, work) => (seen.set(s.title, s), work) }, { ...demoSystem(0), ...over });
  };
  for (const lang of ["pt", "en"] as const) {
    setIdioma(lang);
    seen.clear();
    await run({}, "safari", false);
    await run({}, "xcode", false);
    await run({ otherInstall: () => true }, "safari", false);
    await run({ tailscale: () => "disconnected", tailscaleIp: () => null }, "safari", true);
    await run({ enableHttps: fail, enableAgent: () => ({ ok: false, reason: "x" }), installOnIpad: () => ({ done: fail(), cancel: () => {} }), showQr: fail }, "xcode", true);
    await run({ startServer: fail }, "safari", true);
    assert.ok(seen.size > 22, `${lang}: ${seen.size} telas`);
    for (const s of seen.values()) {
      const texts = [s.title, ...s.lines, ...s.buttons.map((b) => b.label), ...(s.cards ?? []).flatMap((c) => [c.title, c.badge, c.text, c.button, ...c.items])];
      if (lang === "en") for (const t of texts) assert.doesNotMatch(t.replace(APP, ""), PT);
    }
    if (lang === "pt") assert.ok([...seen.keys()].some((t) => PT.test(t)), "o detector de português funciona");
  }
});

test("terminal em inglês: passos no iPad, ajuda, desinstalação e janela do QR", () => {
  setIdioma("en");
  const qr = buildQrWindowHtml({ svg: "<svg></svg>", label: "x", expiresAt: 1 }).replace(/<style>[^]*?<\/style>|<script>[^]*?<\/script>/g, "");
  for (const t of [...ipadNextSteps(true), ...ipadNextSteps(false), helpText(), ...Object.values(STEP_TEXT_EN), qr]) {
    assert.doesNotMatch(t.replace(APP, "").replace("Escanear", ""), PT);
  }
  assert.match(qr, /lang="en"/);
  assert.deepEqual(Object.keys(STEP_TEXT_EN), Object.keys(STEP_TEXT));
  for (const [name, text] of Object.entries(COMMANDS)) assert.equal(Boolean(text), Object.hasOwn(COMMANDS_EN, name), name);
});

test("install.sh e install-linux.sh: seguem o idioma do sistema", () => {
  for (const file of ["install.sh", "install-linux.sh"]) {
    const script = readFileSync(join(root, file), "utf8").replace(/\nmain "\$@"\n$/, '\nask_yes "Pergunta" "Question" || true; fail "Não deu." "It failed."\n');
    const run = (env: Record<string, string>) => spawnSync("/bin/bash", [], { input: script, encoding: "utf8", env: { PATH: "/usr/bin:/bin", ...env } }).stderr;
    assert.match(run({ LANG: "en_US.UTF-8" }), /❌ It failed\./, file);
    assert.match(run({ LANG: "pt_BR.UTF-8" }), /❌ Não deu\./, file);
    assert.match(run({}), /❌ Não deu\./, file);
    assert.match(run({ LANG: "C.UTF-8" }), /❌ Não deu\./, file);
    assert.match(run({ LANG: "cs_CZ.UTF-8" }), /❌ It failed\./, file);
    assert.match(run({ LANG: "pt_BR.UTF-8", TERMPAD_LANG: "en" }), /It failed/, file);
    // Todo texto com português tem o par em inglês, e o par não tem português.
    for (const m of script.matchAll(/\b(?:say|fail|ask_yes) "((?:[^"\\$]|\\.|\$(?!\()|\$\([^)]*\))*)"(?: "((?:[^"\\$]|\\.|\$(?!\()|\$\([^)]*\))*)")?/g)) {
      if (PT.test(m[1]!)) assert.ok(m[2], `${file}: sem inglês: ${m[1]}`);
      if (m[2]) assert.doesNotMatch(m[2], PT, file);
    }
  }
});

test("pkg: mesmos textos nos dois idiomas", () => {
  const dir = join(root, "instalador", "mac", "recursos");
  const pt = readdirSync(join(dir, "pt.lproj")).sort();
  assert.deepEqual(readdirSync(join(dir, "en.lproj")).sort(), pt);
  const keys = (l: string) => [...readFileSync(join(dir, `${l}.lproj`, "Localizable.strings"), "utf8").matchAll(/^"([^"]+)" = "[^"]+";$/gm)].map((m) => m[1]);
  assert.equal(keys("pt").length, 6);
  assert.deepEqual(keys("en"), keys("pt"));
  for (const f of pt) assert.doesNotMatch(readFileSync(join(dir, "en.lproj", f), "utf8").replace(/^"[^"]+"/gm, ""), PT, f);
});
