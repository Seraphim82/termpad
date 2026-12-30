/** Link inteiro (roteiro 2.6, item 6): junção das linhas, login local e regras da tela. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ROUTES } from "../src/static.ts";
// @ts-ignore: módulo JS do navegador, testado direto no Node.
import { findLinkAt, isLocalLogin, linksOnRow, rowText, doubtIfCut } from "../public/links.js";
// @ts-ignore: idem.
import { resolveClickableUrl } from "../public/keys.js";

type Row = { text: string; wrapped: boolean };
const row = (text: string, wrapped = false): Row => ({ text: text.trimEnd(), wrapped });
const hard = (...lines: string[]) => lines.map((l) => row(l));
const LOGIN = "https://claude.ai/oauth/authorize?code=true&client_id=9d1c250a-e61b-44d9&response_type=code&scope=org%3Acreate_api_key+user%3Aprofile&state=Zk3_x-9aQ";
const chunks = (s: string, n: number) => s.match(new RegExp(`.{1,${n}}`, "g"))!;
/** Toca em todas as posições do link e exige sempre a mesma resposta. */
function whole(rows: Row[], uri: string, cols: number, doubtful: boolean, at = 0) {
  const first = findLinkAt(rows, at, rows[at]!.text.indexOf("http"), cols);
  assert.equal(first?.uri, uri);
  assert.equal(first.doubtful, doubtful);
  for (let r = first.start.row; r <= first.end.row; r++) {
    const spots = linksOnRow(rows, r, cols).filter((l: any) => l.link.uri === uri);
    assert.equal(spots.length, 1, `linha ${r}`);
    for (const c of [spots[0].from, spots[0].to - 1]) assert.deepEqual(findLinkAt(rows, r, c, cols), first, `toque em ${r},${c}`);
  }
  return first;
}

// ---------- 1 e 2: juntar ----------

test("quebrado pelo terminal: qualquer linha devolve o link inteiro, sem dúvida", () => {
  const rows = chunks(`Abra ${LOGIN} e volte`, 40).map((t, i) => row(t, i > 0));
  const l = whole(rows, LOGIN, 40, false);
  assert.deepEqual(l.start, { row: 0, col: 5 });
  const end = 5 + LOGIN.length;
  assert.deepEqual(l.end, { row: Math.floor(end / 40), col: end % 40 });
  assert.equal(findLinkAt(rows, l.end.row, l.end.col, 40), null, "fim exclusivo");
});

test("quebrado pelo programa: junta com aviso, com e sem recuo", () => {
  whole(hard(...chunks(LOGIN, 40)), LOGIN, 40, true);
  whole(hard("Abra no navegador:", "", ...chunks(LOGIN, 36).map((t) => `  ${t}`), "", "Cole o código:"), LOGIN, 40, true, 2);
  const [a, ...rest] = chunks(LOGIN, 38);
  whole(hard(`${a!}${rest[0]!.slice(0, 2)}`, ...chunks(rest.join("").slice(2), 36).map((t) => `    ${t}`)), LOGIN, 40, true);
});

test("dentro de moldura: a barra e o recuo não entram", () => {
  const frame = (t: string) => `│ ${t.padEnd(36)} │`;
  const rows = hard(`╭${"─".repeat(38)}╮`, frame("Entre com a sua conta:"), ...chunks(LOGIN, 36).map(frame), frame(""), `╰${"─".repeat(38)}╯`);
  whole(rows, LOGIN, 40, true, 2);
  assert.equal(findLinkAt(rows, 3, 0, 40), null, "a barra não é link");
  assert.equal(findLinkAt(rows, 3, 1, 40), null, "nem a margem");
});

test("\"https://\" cortado no meio também junta", () => {
  whole([row("veja em https:"), row("//exemplo.com/", true), row("abc", true)], "https://exemplo.com/abc", 14, false);
  assert.equal(findLinkAt([row("na praia com h"), row("oje vai chover", true)], 0, 13, 14), null);
});

test("texto depois do link não entra", () => {
  const full = "https://exemplo.com/aaaaaaaaaaaaaaaaaaaa"; // 40 colunas exatas
  assert.equal(full.length, 40);
  for (const next of ["Depois volte aqui", "ana@mac-mini ~ % ls", "$ ls", "- item", "2. segundo", "---", "Atenção: leia", "src/app.ts:12: erro", "", "              muito recuado"])
    assert.deepEqual(findLinkAt(hard(full, next), 0, 5, 40), { uri: full, start: { row: 0, col: 0 }, end: { row: 0, col: 40 }, doubtful: false }, next);
  // O fim do link e o texto na mesma linha: só o fim entra.
  assert.equal(findLinkAt(hard(full, "b1&state=x9 e cole o código"), 0, 5, 40)?.uri, `${full}b1&state=x9`);
  // Palavra solta sem pista: não junta, mas pede conferência.
  const vague = findLinkAt(hard(full, "e cole o código"), 0, 5, 40);
  assert.deepEqual([vague?.uri, vague?.doubtful], [full, true]);
  // Quebra do terminal num espaço.
  assert.equal(findLinkAt([row(full), row(" depois", true)], 0, 5, 40)?.uri, full);
  assert.equal(findLinkAt([row(full.slice(0, 39)), row("depois", true)], 0, 5, 40)?.uri, full.slice(0, 39));
});

test("linha que não encheu a largura não junta", () => {
  const l = findLinkAt(hard("https://exemplo.com/abc", "def/ghi=1"), 0, 3, 40);
  assert.deepEqual([l?.uri, l?.doubtful], ["https://exemplo.com/abc", false]);
  const box = (t: string) => `│ ${t.padEnd(36)} │`;
  assert.equal(findLinkAt(hard(box("https://exemplo.com/abc"), box("def=1")), 0, 5, 40)?.uri, "https://exemplo.com/abc");
  // Recuo que muda no meio, ou última linha curta: o link acabou ali.
  const [a, b] = chunks(LOGIN, 36);
  assert.equal(findLinkAt(hard(`  ${a}`, `  ${b}`, "x=1"), 0, 5, 40)?.uri, a! + b!);
  assert.equal(findLinkAt(hard(`  ${a}`, "  b=1", "  c=2"), 0, 5, 40)?.uri, `${a}b=1`);
});

test("dois links seguidos continuam dois", () => {
  const a = "https://exemplo.com/aaaaaaaaaaaaaaaaaaaa", b = "https://exemplo.com/b";
  for (const wrapped of [false, true]) {
    const rows = [row(a), row(b, wrapped)];
    assert.equal(findLinkAt(rows, 0, 3, 40)?.uri, a);
    assert.equal(findLinkAt(rows, 1, 3, 40)?.uri, b);
  }
  const one = hard(`${b} ${b}2`);
  assert.equal(findLinkAt(one, 0, 3, 80)?.uri, b);
  assert.equal(findLinkAt(one, 0, 30, 80)?.uri, `${b}2`);
  assert.equal(findLinkAt(one, 0, b.length, 80), null, "o espaço entre eles");
  // Endereço de retorno sem codificar, quebrado logo depois do "=": é o mesmo link.
  const back = "https://exemplo.com/entrar?redirect_uri=";
  assert.deepEqual([findLinkAt(hard(back, "http://localhost:1455/cb"), 1, 3, 40)?.uri, back.length], [`${back}http://localhost:1455/cb`, 40]);
});

test("revisão: o ~ do fim faz parte do endereço", () => {
  const rows = [row("https://example.com/"), row("?token=abc~", true)];
  assert.deepEqual(findLinkAt(rows, 1, 2, 20), { uri: "https://example.com/?token=abc~", start: { row: 0, col: 0 }, end: { row: 1, col: 11 }, doubtful: false });
});

test("revisão: última linha só com sinais do link junta com aviso, ou pelo menos avisa", () => {
  const start = "https://auth.example.com/oauth?state=abc"; // 40 colunas exatas
  for (const tail of ["_", "-", "__", "-_", "="]) whole(hard(start, tail), start + tail, 40, true);
  // Pode ser o fim do link ou o prompt: não junta, mas não abre calado.
  for (const next of ["~", "%", "$", "&", "_ e cole o código"]) {
    const l = findLinkAt(hard(start, next), 0, 5, 40);
    assert.deepEqual([l?.uri, l?.doubtful], [start, true], next);
  }
  // Separador, item de lista e fecho de código continuam fora, sem aviso à toa.
  for (const next of ["---", "- item", ")", "},"]) {
    const l = findLinkAt(hard(start, next), 0, 5, 40);
    assert.deepEqual([l?.uri, l?.doubtful], [start, false], next);
  }
  // Tabela estreita: "-" é célula vazia, não o resto do link.
  assert.equal(findLinkAt(hard("│ https://exemplo.com/a │", "│ -                     │"), 0, 4, 80)?.uri, "https://exemplo.com/a");
});

test("revisão: \"=\" de Base64 no fim não puxa o link de baixo", () => {
  const b = "https://example.org/help";
  for (const a of ["https://example.com/?token=YWJjZGVmZw==", "https://example.com/?token=YWJjZGVmZzE=", "https://example.com/YWJjZGVmZzEyMzQ1Ng=="])
    for (const wrapped of [false, true]) {
      const rows = [row(a), row(b, wrapped)];
      assert.equal(findLinkAt(rows, 0, 3, a.length)?.uri, a);
      assert.equal(findLinkAt(rows, 1, 3, a.length)?.uri, b);
    }
  // Parâmetro ainda sem valor, mesmo com o nome cortado entre linhas: é o endereço de retorno.
  const parts = ["https://example.com/entrar?x=1&redirect_", "uri=", "http://localhost:1455/cb"];
  assert.equal(findLinkAt([row(parts[0]! + parts[1]!), row(parts[2]!)], 1, 3, 44)?.uri, parts.join(""));
  assert.equal(findLinkAt([row("https://a.com/?url"), row("=", true), row("http://localhost:1", false)], 0, 3, 18)?.uri, "https://a.com/?url=");
  const split = [row("https://a.com/?aaa&redirect_"), row("uri_de_retorno_do_programa1=", true), row("http://localhost:1/cb", true)];
  assert.equal(findLinkAt(split, 2, 3, 28)?.uri, split.map((r) => r.text).join(""));
});

test("revisão 2: ! no parâmetro fica, e pontuação duvidosa no fim de link quebrado avisa", () => {
  const at = (tail: string) => findLinkAt([row("https://example.com/"), row(tail, true)], 1, 2, 20);
  assert.deepEqual([at("?state=abc!")?.uri, at("?state=abc!")?.end], ["https://example.com/?state=abc!", { row: 1, col: 11 }]);
  // Vale no endereço, mas também encerra frase: a pessoa confere, qualquer que seja a escolha.
  for (const [tail, uri] of [["?state=abc!", "?state=abc!"], ["?state=abc.", "?state=abc"], ["?state=abc*", "?state=abc"], ["caminho!", "caminho"]] as const)
    assert.deepEqual([at(tail)?.uri, at(tail)?.doubtful], [`https://example.com/${uri}`, true], tail);
  assert.equal(at("?state=abc")?.doubtful, false);
  // Numa linha só continua abrindo direto.
  assert.deepEqual(findLinkAt(hard("Veja https://a.com/x!"), 0, 8, 80), { uri: "https://a.com/x", start: { row: 0, col: 5 }, end: { row: 0, col: 20 }, doubtful: false });
});

test("revisão 2: sequência de sinais na última linha nunca some calada", () => {
  const start = "https://auth.example.com/oauth?state=abc"; // 40 colunas exatas
  for (const next of ["___", "____", "-_-", "!", "."]) {
    const l = findLinkAt(hard(start, next), 0, 5, 40);
    assert.deepEqual([l?.uri, l?.doubtful], [start, true], next);
  }
  whole(hard(start, "_=="), `${start}_==`, 40, true);
  assert.equal(findLinkAt(hard(start, "_".repeat(40)), 0, 5, 40)?.doubtful, false, "linha separadora");
});

test("revisão 3: apóstrofo dentro do endereço não corta o link", () => {
  const uri = "https://example.com/O'Reilly/login?state=abc";
  whole([row("https://example.com/"), row("O'Reilly/login?state", true), row("=abc", true)], uri, 20, false);
  whole([row("https://example.com/O'"), row("Reilly/login?state=abc", true)], uri, 22, false);
  whole([row("https://example.com/O"), row("'Reilly/login?state=a", true), row("bc", true)], uri, 21, false);
  whole(hard("https://example.com/O'Re", "illy/login?state=abc"), uri, 24, true);
  // Aspas em volta continuam fora, e cercado por elas o fim é certo.
  const quoted = findLinkAt([row("x='https://example.c"), row("om/abc' fim", true)], 0, 5, 20);
  assert.deepEqual([quoted?.uri, quoted?.doubtful], ["https://example.com/abc", false]);
  const list = hard("['https://a.com/x','https://b.com/y'] 'veja https://c.com/z', 'https://d.com/w'");
  for (const u of ["https://a.com/x", "https://b.com/y", "https://c.com/z", "https://d.com/w"])
    assert.equal(findLinkAt(list, 0, list[0]!.text.indexOf(u), 120)?.uri, u);
  // Aberto por aspas e com letra logo depois da segunda: pode não ser o fim.
  assert.equal(findLinkAt(hard("'https://example.com/O'Reilly'"), 0, 3, 80)?.doubtful, true);
  // Frase entre aspas na linha de baixo não entra.
  const full = "https://exemplo.com/aaaaaaaaaaaaaaaaaaaa";
  for (const next of ["'texto' entre aspas", "'texto'"]) assert.equal(findLinkAt(hard(full, next), 0, 3, 40)?.uri, full);
});

test("colunas vizinhas (tela do tmux, tabela) não se misturam", () => {
  const line = (l: string, r: string) => `${l.padEnd(20)}│${r}`;
  const rows = hard(line("https://exemplo.com/", "outro painel"), line("caminho?a=1", "mais texto"));
  assert.equal(findLinkAt(rows, 1, 2, 60)?.uri, "https://exemplo.com/caminho?a=1");
  assert.equal(findLinkAt(rows, 1, 23, 60), null);
  // Coluna de tabela tem o tamanho do conteúdo: linha de baixo sem pista não entra.
  const table = hard("│ https://exemplo.com/a │ um   │", "│ documentos            │ dois │");
  assert.equal(findLinkAt(table, 0, 4, 80)?.uri, "https://exemplo.com/a");
  assert.equal(findLinkAt(table, 1, 4, 80), null);
});

test("pontuação, parênteses e markdown", () => {
  const at = (t: string) => findLinkAt(hard(t), 0, t.indexOf("http"), 120)?.uri;
  assert.equal(at("(veja https://a.com/x)."), "https://a.com/x");
  assert.equal(at("https://pt.wikipedia.org/wiki/Foo_(bar), etc"), "https://pt.wikipedia.org/wiki/Foo_(bar)");
  assert.equal(at("[https://a.com](https://a.com)"), "https://a.com");
  assert.equal(at("**https://a.com/x**"), "https://a.com/x");
  assert.equal(at('{"url":"https://a.com/x"}'), "https://a.com/x");
  assert.equal(at("http://[::1]:3000/a"), "http://[::1]:3000/a");
  assert.equal(at("https://a.com/x\u202egpj.exe"), "https://a.com/x");
});

// ---------- 3 e 5 ----------

test("link de uma linha sai sem dúvida; só http e https", () => {
  assert.deepEqual(findLinkAt(hard("veja https://a.com/x agora"), 0, 8, 80), { uri: "https://a.com/x", start: { row: 0, col: 5 }, end: { row: 0, col: 20 }, doubtful: false });
  for (const t of ["ftp://a.com/x", "file:///etc/passwd", "javascript:alert(1)", "data:text/html,x", "https://", "http:///x", "src/app.ts:12", "http"])
    for (let c = 0; c < t.length; c++) assert.equal(findLinkAt(hard(t), 0, c, 80), null, t);
  for (const [r, c] of [[-1, 0], [9, 0], [0, -1], [0, 999]]) assert.equal(findLinkAt(hard("https://a.com"), r, c, 80), null);
  assert.equal(findLinkAt([], 0, 0, 80), null);
});

test("saída enorme não trava", () => {
  const rows = Array.from({ length: 5_000 }, (_, i) => row(`https://a.com/${"x".repeat(66)}`, i % 2 === 1));
  const t = performance.now();
  linksOnRow(rows, 4_000, 80);
  assert.ok(performance.now() - t < 500);
});

// ---------- 4 ----------

test("login que volta para o próprio computador", () => {
  const enc = encodeURIComponent;
  const inner = `https://b.com/x?redirect_uri=${enc("http://127.0.0.1:1455/cb")}`;
  for (const u of ["http://localhost:3000/", "https://LOCALHOST/x", "http://127.0.0.1:8080", "http://[::1]:9/cb",
    `https://a.com/o?redirect_uri=${enc("http://localhost:1455/callback")}&state=1`, "https://a.com/o?redirect_uri=http://localhost:1455/cb",
    `https://a.com/o?redirect_uri=${enc("http://[::1]:1/")}`, `https://a.com/o?continue=${enc(inner)}`, `https://a.com/#/login?return_to=${enc("http://localhost:1/")}`])
    assert.equal(isLocalLogin(u), true, u);
  for (const u of [LOGIN, "https://localhost.evil.com/", "https://a.com/localhost", "https://a.com/?q=localhost", "http://localhost@evil.com/",
    `https://a.com/?redirect_uri=${enc("https://localhost.evil.com/")}`, `https://a.com/?redirect_uri=${enc("https://app.com/cb")}`, "ftp://localhost/", "javascript:alert('http://localhost')", "", "https://a.com/?x=%E0%A4%A"])
    assert.equal(isLocalLogin(u), false, u);
});

// ---------- colunas ----------

test("rowText: uma posição por coluna, mesmo com emoji e letra larga", () => {
  const cells = (list: [string, number][]) => ({
    length: list.length,
    translateToString: () => list.map(([c, w]) => (w ? c || " " : "")).join("").trimEnd(),
    getCell: (x: number) => ({ getChars: () => list[x]![0], getWidth: () => list[x]![1] }),
  });
  const url: [string, number][] = [..."https://a.com/"].map((c) => [c, 1]);
  const text = rowText(cells([["🔗", 2], ["", 0], ["日", 2], ["", 0], ["✔\ufe0e", 1], ["", 1], ...url, ["本", 2], ["", 0], ["", 1]]));
  assert.equal(text.indexOf("https"), 6);
  const l = findLinkAt([{ text, wrapped: false }], 0, 6, 40);
  assert.deepEqual([l?.uri, l?.end.col, l?.doubtful], ["https://a.com/本", 22, false]);
  assert.equal(rowText(cells([["a", 1], [" ", 1]])), "a");
});

// ---------- tela ----------

const read = (f: string) => readFileSync(new URL(`../public/${f}`, import.meta.url), "utf8");
const app = read("app.js");
const section = app.slice(app.indexOf("// === Link inteiro"), app.indexOf("// === fim do link inteiro"));

test("o link não sai da tela: nada de servidor, registro, armazenamento nem innerHTML", () => {
  assert.ok(section.length > 1_000);
  assert.doesNotMatch(section, /innerHTML|debugLog|console\.|apiFetch|fetch\(|store\.|localStorage|flashStatus|send\(|sendInput/);
  assert.doesNotMatch(read("links.js"), /innerHTML|console\.|fetch|document\.|window\.|localStorage/);
  assert.equal(ROUTES["/links.js"]?.type, "text/javascript; charset=utf-8");
});

test("em http a cópia sai antes de qualquer await", () => {
  const i = section.indexOf("async function copyLink(");
  const body = section.slice(i, section.indexOf("\n}\n", i));
  assert.ok(body.indexOf("copyWithTextarea(") > 0 && body.indexOf("copyWithTextarea(") < body.indexOf("await"));
});

test("abrir continua trocando o endereço local pelo do Mac e recusando o resto", () => {
  assert.equal(resolveClickableUrl("http://localhost:3000/", "100.64.0.10"), "http://100.64.0.10:3000/");
  assert.equal(resolveClickableUrl("http://[::1]:3000/", "100.64.0.10"), "http://100.64.0.10:3000/");
  assert.equal(resolveClickableUrl("http://[::1]:3000/", "[::1]"), "http://[::1]:3000/");
  assert.equal(resolveClickableUrl("javascript:alert(1)", "100.64.0.10"), null);
});

test("na dúvida avisa: continuação com acento e link maior que o trecho lido", () => {
  const cut = [{ text: "https://example.com/a", wrapped: false }, { text: "café?state=abc", wrapped: false }];
  assert.equal(findLinkAt(cut, 0, 2, 21)?.doubtful, true);
  const phrase = [{ text: "https://example.com/a", wrapped: false }, { text: "não esqueça", wrapped: false }];
  assert.equal(findLinkAt(phrase, 0, 2, 21)?.doubtful, false, "frase com acento não é continuação");
  const link = findLinkAt([{ text: "https://example.com/a", wrapped: false }, { text: "bc", wrapped: true }], 0, 2, 21)!;
  assert.equal(link.doubtful, false);
  assert.equal(doubtIfCut(link, 1, true).doubtful, true, "chegou à última linha lida e há mais");
  assert.equal(doubtIfCut(link, 1, false).doubtful, false);
  assert.equal(doubtIfCut(link, 5, true).doubtful, false);
});
