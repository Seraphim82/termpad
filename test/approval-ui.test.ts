/** Item 2 do roteiro, lado do iPad: cartão do pedido, botões e regras de segurança do app. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
// @ts-ignore: módulo JS do navegador, testado direto no Node.
import { approvalCard, approvalOutcome, MAX_APPROVAL_DETAIL } from "../public/keys.js";
import { MAX_APPROVAL_DETAIL as SERVER_MAX } from "../src/approvals.ts";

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

test("mexer o mouse (ou foco) não esconde o aviso; tecla de verdade esconde", async () => {
  // @ts-ignore: módulo JS do navegador.
  const { isMouseOrFocusReport } = await import("../public/keys.js");
  for (const m of ["\x1b[<35;10;5M", "\x1b[<0;1;1m", "\x1b[<35;10;5M\x1b[<35;11;5M", "\x1b[M #!", "\x1b[32;10;5M", "\x1b[I", "\x1b[O", "\x1b[<35;10;5M\x1b[I"]) {
    assert.equal(isMouseOrFocusReport(m), true, JSON.stringify(m));
  }
  for (const k of ["1", "y", "\x1b", "\r", "\x1b[A", "\x1b[<35;10;5M1", "ls\r", "", "\x1b[1;5C", "\x1b[200~x\x1b[201~"]) {
    assert.equal(isMouseOrFocusReport(k), false, JSON.stringify(k));
  }
  assert.match(app, /if \(noticeTab === tab && !isMouseOrFocusReport\(data\)\) hideNotice\(\);/);
});
