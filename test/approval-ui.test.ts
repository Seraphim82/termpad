/** Item 2 do roteiro, lado do iPad: cartão do pedido, botões e regras de segurança do app. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
// @ts-ignore: módulo JS do navegador, testado direto no Node.
import { approvalCard, approvalOutcome, MAX_APPROVAL_DETAIL } from "../public/keys.js";
import { MAX_APPROVAL_DETAIL as SERVER_MAX } from "../src/approvals.ts";
import { AUTOMATIC, KEYS } from "./helpers.ts";

const ID = "0123456789abcdef0123456789abcdef";
const app = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
const html = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");

test("approvalCard: só campos conhecidos, com limites; ID inválido = ignorado", () => {
  assert.deepEqual(approvalCard({ t: "a", id: ID, agent: "codex", tool: "Bash", detail: "ls", ms: 90_000 }, "zsh 2"), {
    id: ID,
    agent: "codex",
    title: "Codex pede aprovação · zsh 2",
    tool: "Bash",
    detail: "ls",
    ms: 90_000,
    allow: true,
  });
  const c = approvalCard({ id: ID, agent: "outro", tool: "<img src=x>", detail: 5, ms: -3 }, "")!;
  assert.equal(c.agent, "claude", "IA desconhecida = Claude");
  assert.equal(c.title, "Claude pede aprovação · aba");
  assert.equal(c.tool, "ferramenta", "nome estranho não vai para a tela");
  assert.equal(c.detail, "");
  assert.equal(c.ms, 0);
  assert.equal(approvalCard({ id: ID, ms: 1e12 }, "a")!.ms, 600_000, "prazo absurdo é limitado");
  assert.equal(approvalCard({ id: ID, detail: "x".repeat(9_999) }, "a")!.detail.length, MAX_APPROVAL_DETAIL);
  assert.equal(MAX_APPROVAL_DETAIL, SERVER_MAX, "mesmo limite do servidor");
  assert.equal(approvalCard({ id: "../x" }, "a"), null);
  assert.equal(approvalCard(null, "a"), null);
  assert.equal(approvalCard({ id: ID }, "x".repeat(99))!.title.length, "Claude pede aprovação · ".length + 40);
});

test("approvalOutcome: tempo esgotado volta para as teclas; cancelado não mostra nada", () => {
  assert.deepEqual(approvalOutcome("allow"), { text: "Permitido uma vez", keys: false });
  assert.deepEqual(approvalOutcome("deny"), { text: "Negado", keys: false });
  assert.equal(approvalOutcome("expired")!.keys, true);
  assert.equal(approvalOutcome("invalid")!.keys, false);
  assert.equal(approvalOutcome("cancelled"), null);
  assert.equal(approvalOutcome("qualquer"), null);
});

test("index.html: Permitir uma vez / Negar / Abrir aba; nenhum botão de 'sempre' ou 'tudo'", () => {
  const panel = html.slice(html.indexOf('<div id="approval"'), html.indexOf("</div>\n  </div>", html.indexOf('<div id="approval"')));
  assert.match(panel, /id="approval-allow"[^>]*>Permitir uma vez</);
  assert.match(panel, /id="approval-deny"[^>]*>Negar</);
  assert.match(panel, /id="approval-open"[^>]*>Abrir aba</);
  assert.doesNotMatch(html, /Sempre|data-answer="always"|permitir tudo/i);
});

test("app.js: pedido na tela só por textContent; decisão { t: 'd' } uma vez; notificação sem o comando", () => {
  const start = app.indexOf("// ---- Aprovar ou negar pelo iPad");
  const block = app.slice(start, app.indexOf("/** Envia notificação local nativa", start));
  assert.ok(start > 0 && block.length > 0);
  assert.doesNotMatch(block, /innerHTML|insertAdjacentHTML|outerHTML/);
  assert.match(block, /approvalDetailEl\.textContent = cur\.card\.detail/);
  assert.match(block, /send\(cur\.tab, \{ t: "d", id: cur\.card\.id, decision \}\)/);
  assert.match(block, /if \(!cur \|\| cur\.sent \|\| cur\.deadline <= Date\.now\(\)\) return;/, "toque duplo ou fora do prazo não envia");
  // A notificação local usa o texto fixo do aviso, nunca o detalhe do pedido.
  const notify = block.slice(block.indexOf("termpadNotify") - 200, block.indexOf("termpadNotify") + 120);
  assert.doesNotMatch(notify, /detail/);
  assert.match(app, /msg\.t === "a"\) \{\s*showApproval\(tab, msg\);/);
  assert.match(app, /msg\.t === "ad"\) \{\s*finishApproval\(tab, msg\.id, msg\.r\);/);
  assert.doesNotMatch(app, /keys\.always|labels\.always|"always"/, "teclas de 'sempre' não existem mais");
});

test("só tecla de verdade esconde o aviso; mouse, foco e respostas automáticas do terminal não", async () => {
  // @ts-ignore: módulo JS do navegador.
  const { isUserKeystroke } = await import("../public/keys.js");
  for (const a of AUTOMATIC) assert.equal(isUserKeystroke(a), false, JSON.stringify(a));
  for (const k of KEYS) assert.equal(isUserKeystroke(k), true, JSON.stringify(k));
  assert.match(app, /if \(noticeTab === tab && isUserKeystroke\(data\)\) hideNotice\(\);/);
});

test("item 11: com o cartão na tela, os painéis de tela cheia descem o conteúdo para baixo dele", () => {
  const css = readFileSync(new URL("../public/style.css", import.meta.url), "utf8");
  const rule = css.match(/body\.approval-open :is\(([^)]*)\)\s*\{([^}]*)\}/);
  assert.ok(rule, "regra body.approval-open no CSS");
  const covered = rule[1]!.split(",").map((s) => s.trim());
  assert.match(rule[2]!, /padding-top:\s*calc\(var\(--approval-bottom, 0px\) \+ 8px\)/);
  // Todo painel de tela cheia (position: fixed; inset: 0) com padding de topo e abaixo do cartão entra na regra.
  const approvalZ = Number(/#approval \{[^}]*z-index:\s*(\d+)/.exec(css)![1]);
  for (const m of css.matchAll(/^(#[\w-]+) \{([^}]*)\}/gm)) {
    const body = m[2]!;
    if (!/position:\s*fixed/.test(body) || !/inset:\s*0/.test(body)) continue;
    if (!/padding:\s*max\(16px, env\(safe-area-inset-top\)\)/.test(body)) continue;
    const z = Number(/z-index:\s*(\d+)/.exec(body)?.[1] ?? 0);
    if (z >= approvalZ) continue;
    assert.ok(covered.includes(m[1]!), `${m[1]} fica sob o cartão e precisa descer`);
  }
  for (const id of ["#agents", "#files", "#palette"]) assert.ok(covered.includes(id), id);

  // app.js liga/desliga junto com o cartão e acompanha a altura dele.
  const render = app.slice(app.indexOf("function renderApproval"), app.indexOf("function tickApproval"));
  assert.match(render, /approvalEl\.hidden = true;\s*syncApprovalSpace\(\);/);
  assert.match(render, /approvalEl\.hidden = false;\s*syncApprovalSpace\(\);/);
  const sync = app.slice(app.indexOf("function syncApprovalSpace"), app.indexOf("function tickApproval"));
  assert.match(sync, /classList\.toggle\("approval-open", open\)/);
  assert.match(sync, /getBoundingClientRect\(\)\.bottom/);
  assert.match(sync, /removeProperty\("--approval-bottom"\)/);
  assert.match(app, /new ResizeObserver\(\(\) => syncApprovalSpace\(\)\)\.observe\(approvalEl\)/);
});
