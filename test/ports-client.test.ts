/** Painel de portas no iPad (TermPad 2.0, item 6): lógica pura e garantias da tela. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
// @ts-ignore: módulo JS do navegador, testado direto no Node.
import { formatLeft, groupPorts, portDetail, portLink, portsErrorMessage, shareNotice } from "../public/ports.js";
import { MAX_SHARES, SHARE_TTL_MS } from "../src/port-share.ts";
import { ROUTES } from "../src/static.ts";

const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
const row = (over: object = {}): any => ({ id: "a", port: 5173, command: "node", project: "proj", reach: "loopback", share: null, published: null, ...over });

test("groupPorts: projetos e liberadas primeiro; o resto em Outras", () => {
  const g = groupPorts([row(), row({ project: null, port: 7000 }), row({ project: null, port: 9, share: { url: "", expiresAt: 0 } })]);
  assert.deepEqual(g.projects.map((r: any) => r.port), [5173, 9]);
  assert.deepEqual(g.others.map((r: any) => r.port), [7000]);
});

test("portLink: rede usa o host do termpad; só-neste-Mac não abre; endereço estranho é recusado", () => {
  assert.equal(portLink(row({ reach: "network" }), "100.64.0.10"), "http://100.64.0.10:5173/");
  assert.equal(portLink(row(), "100.64.0.10"), null);
  assert.equal(portLink(row({ reach: "other" }), "100.64.0.10"), null);
  assert.equal(portLink(row({ reach: "network", port: "1/x" }), "h"), null);
  assert.equal(portLink(row({ share: { url: "https://mac.exemplo.ts.net:5173/", expiresAt: 1 } }), "x"), "https://mac.exemplo.ts.net:5173/");
  assert.equal(portLink(row({ reach: "network", published: { url: "https://mac.exemplo.ts.net:8443/", funnel: false } }), "x"), "https://mac.exemplo.ts.net:8443/");
  for (const bad of ["javascript:alert(1)", "https://evil.example/", "https://mac.ts.net.evil.example/", "https://a@mac.exemplo.ts.net/", "x"]) {
    assert.equal(portLink(row({ share: { url: bad, expiresAt: 1 } }), "x"), null, bad);
  }
});

test("textos: prazo, alcance e aviso de Funnel", () => {
  assert.equal(formatLeft(SHARE_TTL_MS), "8 h 0 min");
  assert.equal(formatLeft(61_000), "2 min");
  assert.equal(formatLeft(-5), "0 min");
  assert.equal(portDetail(row(), 0), "~/proj · só neste Mac");
  assert.match(portDetail(row({ share: { url: "", expiresAt: 60_000 } }), 0), /por mais 1 min$/);
  assert.match(portDetail(row({ published: { url: "", funnel: true } }), 0), /INTERNET/);
  assert.ok(shareNotice(1).includes(`${SHARE_TTL_MS / 3_600_000} h`), "aviso bate com o prazo real");
  assert.ok(portsErrorMessage(429, "too_many_shares").includes(String(MAX_SHARES)), "aviso bate com o limite real");
});

test("todo código de erro do Mac tem mensagem própria", () => {
  const server = read("../src/server.ts");
  const handler = server.slice(server.indexOf("function handlePorts("), server.indexOf("const git = opts.git"));
  const codes = new Set<string>();
  for (const m of read("../src/port-share.ts").matchAll(/fail\(\d+, "([a-z_]+)"\)/g)) codes.add(m[1]);
  for (const m of handler.matchAll(/error: "([a-z_]+)"/g)) codes.add(m[1]);
  assert.ok(codes.size >= 15, [...codes].join());
  for (const c of codes) assert.notEqual(portsErrorMessage(500, c), portsErrorMessage(500), c);
  assert.equal(portsErrorMessage(401), "Token recusado.");
  assert.match(portsErrorMessage(404), /npm run update/);
});

test("app: ports.js na lista fechada; botão 🔌; painel só com textContent; liberar em dois toques", () => {
  assert.match(ROUTES["/ports.js"].type, /javascript/);
  const html = read("../public/index.html");
  assert.match(html, /<button data-key="ports"[^>]*>🔌<\/button>/);
  const app = read("../public/app.js");
  assert.match(app, /from "\.\/ports\.js\?v=__VERSION__"/);
  assert.match(app, /if \(key === "ports"\)/);
  const start = app.indexOf("// === Painel de portas (item 6) ===");
  const end = app.indexOf("// === fim do painel de portas ===");
  assert.ok(start > 0 && end > start);
  const panel = app.slice(start, end);
  for (const [, id] of panel.matchAll(/getElementById\("([^"]+)"\)/g)) assert.match(html, new RegExp(`id="${id}"`), id);
  assert.doesNotMatch(panel, /innerHTML|outerHTML|insertAdjacentHTML|window\.open/);
  assert.match(panel, /rel = "noopener noreferrer"/);
  // Único caminho até liberar passa pelo botão armado.
  assert.equal(panel.match(/changeShare\(row, true\)/g)?.length, 1);
  assert.match(panel, /if \(!b\.classList\.contains\("armed"\)\) \{[\s\S]*?return;\n  \}\n  clearTimeout\(shareArmTimer\);\n  void changeShare\(row, true\);/);
});

test("main.ts só liga o painel no macOS e no Linux (item 10); nenhum código usa funnel nem --bg para liberar", () => {
  assert.match(read("../src/main.ts"), /ports: process\.platform === "darwin" \|\| process\.platform === "linux" \? new PortShares\(\) : undefined/);
  for (const f of ["../src/port-share.ts", "../src/port-share-guard.ts"]) {
    assert.doesNotMatch(read(f), /\["funnel"|"--bg"/, f);
  }
});
