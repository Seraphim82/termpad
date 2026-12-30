/** Avisos (decisão do usuário, 2026-12-28): o título, que o iPad mostra em negrito, diz onde e quem; a frase, o que a IA quer. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { AGENT_LABEL, markedTitle, NOTIFY_AGENTS, NOTIFY_KINDS, notifyText, systemMark } from "../src/notify.ts";
// @ts-ignore módulo do navegador, sem tipos
import { claudeNotice, localNotice, noticeTitle } from "../public/keys.js";

test("push: 'Linux · Codex' no título e a frase sem repetir o nome da IA", () => {
  for (const agent of NOTIFY_AGENTS) {
    for (const kind of NOTIFY_KINDS) {
      const t = notifyText(kind, agent);
      assert.equal(markedTitle(t.title, systemMark("linux")), `Linux · ${AGENT_LABEL[agent]}`);
      assert.ok(!t.message.includes(AGENT_LABEL[agent]), `${agent}/${kind}`);
      assert.match(t.message, /^[A-Z].*\.$/);
    }
  }
});

test("notificação do app: mesmo título do push, com a aba na frase", () => {
  assert.deepEqual(localNotice("Linux", "permission", "zsh 2", "codex"), { title: "Linux · Codex", body: "Precisa da sua aprovação · zsh 2" });
  assert.deepEqual(localNotice("Mac", "stop", "api", "claude"), { title: "Mac · Claude", body: "Terminou · api" });
  assert.deepEqual(localNotice("Windows", "error", "1", "agy"), { title: "Windows · agy", body: "Parou com um erro · 1" });
  assert.deepEqual(localNotice("", "waiting", "1", "gemini"), { title: "Gemini", body: "Está esperando você · 1" });
  assert.equal(localNotice("Mac", "outro", "1", "codex"), null);
  assert.equal(noticeTitle("Linux", "termpad"), "Linux · termpad");
});

test("faixa dentro do app continua com a frase inteira: ali não existe título", () => {
  assert.equal(claudeNotice("permission", "2", "codex").text, "Codex precisa da sua aprovação · 2");
  const js = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
  assert.ok(!js.includes("APP_TITLE"));
  assert.equal(js.split("localNotice(HOST_SYSTEM").length - 1, 2);
});
