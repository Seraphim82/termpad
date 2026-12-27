/**
 * Cópia pelo programa da aba (OSC 52) e cópia com trackpad no app nativo (2.5, item 2).
 * Relato do usuário: "no ipad ele não reconhece o selecionar copiar e colar" (trackpad, app nativo).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
// @ts-ignore: módulo JS do navegador, testado direto no Node.
import { MAX_PROGRAM_COPY_CHARS, bindProgramCopy, parseProgramCopy } from "../public/keys.js";

const app = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64");

test("OSC 52: texto copiado como veio, com acento, emoji e várias linhas", () => {
  for (const text of ["git status", "ação\nlinha 2\n", "🚀 ok", "\ufeffcom BOM"]) {
    assert.deepEqual(parseProgramCopy(`c;${b64(text)}`), { text });
  }
  assert.deepEqual(parseProgramCopy(`;${b64("x")}`), { text: "x" }, "sem destino = área de transferência");
  assert.deepEqual(parseProgramCopy(`pc;${b64("x")}`), { text: "x" });
});

test("OSC 52: pedido de leitura, vazio e formato estranho não fazem nada", () => {
  const bad = ["c;?", "c;", "c", "", ";", "p;" + b64("x"), "z;" + b64("x"), "c;não é base64", "c;abc", "c;" + b64("x") + ";y",
    "c;" + Buffer.from([0xff, 0xfe, 0x00]).toString("base64"), "cccccccccccccccc;" + b64("x")];
  for (const data of bad) assert.equal(parseProgramCopy(data), null, data);
  assert.equal(parseProgramCopy(undefined), null);
});

test("OSC 52: no limite passa; acima avisa, sem copiar", () => {
  const max = "a".repeat(MAX_PROGRAM_COPY_CHARS);
  assert.deepEqual(parseProgramCopy(`c;${b64(max)}`), { text: max });
  const wide = "€".repeat(MAX_PROGRAM_COPY_CHARS); // 3 bytes por caractere: o pior caso do base64
  assert.deepEqual(parseProgramCopy(`c;${b64(wide)}`), { text: wide });
  assert.deepEqual(parseProgramCopy(`c;${b64(max + "a")}`), { tooBig: true });
  assert.deepEqual(parseProgramCopy(`c;${"A".repeat(MAX_PROGRAM_COPY_CHARS * 5)}`), { tooBig: true });
  const appMax = Number(/const MAX_APP_COPY_CHARS = ([\d_]+);/.exec(app)![1]!.replace(/_/g, ""));
  assert.equal(MAX_PROGRAM_COPY_CHARS, appMax, "mesmo limite do app nativo");
});

function bind(allowed: () => boolean) {
  const got: string[] = [];
  let big = 0;
  let id = 0;
  let handler: (d: string) => boolean = () => false;
  bindProgramCopy(
    { parser: { registerOscHandler: (n: number, cb: (d: string) => boolean) => { id = n; handler = cb; } } },
    { allowed, onCopy: (t: string) => got.push(t), onTooBig: () => big++ },
  );
  return { got, big: () => big, id, send: (d: string) => handler(d) };
}

test("bindProgramCopy: copia quando pode e sempre consome a sequência", () => {
  const b = bind(() => true);
  assert.equal(b.id, 52);
  assert.equal(b.send(`c;${b64("oi")}`), true);
  assert.equal(b.send("c;?"), true);
  assert.equal(b.send(`c;${"A".repeat(MAX_PROGRAM_COPY_CHARS * 5)}`), true);
  assert.deepEqual(b.got, ["oi"]);
  assert.equal(b.big(), 1);
});

test("bindProgramCopy: sem permissão (outra aba, histórico) não copia nem avisa", () => {
  const b = bind(() => false);
  assert.equal(b.send(`c;${b64("antigo")}`), true);
  assert.equal(b.send(`c;${"A".repeat(MAX_PROGRAM_COPY_CHARS * 5)}`), true);
  assert.deepEqual(b.got, []);
  assert.equal(b.big(), 0);
});

test("app.js: só a aba ativa, na tela e fora do histórico reenviado; nunca responde ao programa", () => {
  const start = app.indexOf("bindProgramCopy(term, {");
  const section = app.slice(start, app.indexOf("});", start));
  assert.match(section, /allowed: \(\) => tab === activeTab && !document\.hidden && Date\.now\(\) >= tab\.idleWarmUntil/);
  assert.ok(!/send\(|readText|term\.(input|paste)/.test(section));
  assert.ok(!app.includes("clipboard.readText"), "a página nunca lê a área de transferência sozinha");
});

test("app nativo: a cópia com mouse/trackpad vai pelo canal do app, e o navegador fica de reserva", () => {
  const start = app.indexOf("const terminalClipboard = createTerminalClipboard({");
  assert.match(app.slice(start, start + 500), /if \(!sendCopyToApp\(text\)\) await navigator\.clipboard\.writeText\(text\);/);
  const fn = app.slice(app.indexOf("function sendCopyToApp"), app.indexOf("async function copyFromProgram"));
  assert.match(fn, /appCopy\.postMessage\(\{ text \}\);\s*return true;/);
  assert.match(fn, /return false;\s*\}/);
});

test("aviso: diz que foi o programa que copiou, e só quando copiou mesmo", () => {
  const fn = app.slice(app.indexOf("async function copyFromProgram"), app.indexOf("// pointerdown só segura o foco"));
  assert.match(fn, /await copyTouchSelection\(text\);[\s\S]*if \(touchCopyBtn\.hidden\) flashStatus\("copiado pelo programa da aba", 1500\)/);
});
