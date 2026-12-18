import { test } from "node:test";
import assert from "node:assert/strict";
// @ts-ignore: módulo JS do navegador, testado direto no Node.
import { KEYS, applyCtrl, backoff, tokenFromHash, wsUrl } from "../public/keys.js";

test("applyCtrl", () => {
  assert.equal(applyCtrl("c"), "\x03");
  assert.equal(applyCtrl("C"), "\x03");
  assert.equal(applyCtrl("d"), "\x04");
  assert.equal(applyCtrl("["), "\x1b");
  assert.equal(applyCtrl(" "), "\x00");
  assert.equal(applyCtrl("1"), "1");
  assert.equal(applyCtrl("ab"), "\x01b"); // iPad entregou letras juntas: Ctrl na primeira
  assert.equal(applyCtrl("\x1b[A"), "\x1b[A"); // seta não vira lixo
  assert.equal(applyCtrl(""), "");
});

test("tokenFromHash", () => {
  assert.equal(tokenFromHash("#t=abc"), "abc");
  assert.equal(tokenFromHash("t=abc"), "abc");
  assert.equal(tokenFromHash(""), null);
  assert.equal(tokenFromHash("#t=%20"), null);
  assert.equal(tokenFromHash("#x=1"), null);
});

test("wsUrl", () => {
  assert.equal(
    wsUrl({ protocol: "http:", host: "100.1.1.1:7681" }, { token: "a+b", session: null, cols: 80, rows: 24 }),
    "ws://100.1.1.1:7681/ws?token=a%2Bb&cols=80&rows=24",
  );
  assert.match(
    wsUrl({ protocol: "https:", host: "mac.ts.net" }, { token: "t", session: "s1", cols: 1, rows: 2 }),
    /^wss:\/\/mac\.ts\.net\/ws\?.*session=s1$/,
  );
});

test("backoff cresce e tem teto", () => {
  assert.deepEqual([0, 1, 2, 3, 10].map(backoff), [500, 1000, 2000, 4000, 10_000]);
});

test("teclas especiais", () => {
  assert.equal(KEYS.esc, "\x1b");
  assert.equal(KEYS.shiftTab, "\x1b[Z");
  assert.equal(KEYS.ctrlC, "\x03");
});

// --- teclas mortas do iPad (teclado em português) ---
// @ts-ignore: módulo JS do navegador.
import { createInputFilter, ECHO_WINDOW_MS } from "../public/keys.js";

/** Filtro com relógio controlado: cada chamada avança `step` ms. */
function filterWithClock(step: number) {
  let t = 0;
  const f = createInputFilter(() => (t += step));
  // No fim, libera o que estiver segurado (como o timer do app faria).
  return (...inputs: string[]) => inputs.map((d) => f.push(d)).join("") + f.flush();
}

test("o caso relatado: 'cd ˜~~' vira 'cd ~'", () => {
  const type = filterWithClock(1); // eventos colados um no outro
  assert.equal(type("c", "d", " ", "˜", "~", "~"), "cd ~");
});

test("prévia grudada no caractere é removida", () => {
  assert.equal(filterWithClock(1)("˜~"), "~");
  assert.equal(filterWithClock(1)("ˆ^"), "^");
  assert.equal(filterWithClock(1)("´"), "");
});

test("acentos do português não duplicam", () => {
  const type = filterWithClock(1);
  assert.equal(type("n", "˜", "ã", "ã", "o"), "não");
});

test("repetir o mesmo caractere devagar (digitação humana) é mantido", () => {
  const type = filterWithClock(ECHO_WINDOW_MS + 60);
  assert.equal(type("~", "~", "a"), "~~a");
  assert.equal(filterWithClock(ECHO_WINDOW_MS + 60)("ã", "ã"), "ãã");
  // Troca consciente: "~" seguido de "ã" é indistinguível do vazamento da tecla morta,
  // então vira só "ã". Num terminal isso praticamente não acontece.
  assert.equal(filterWithClock(ECHO_WINDOW_MS + 60)("~", "ã"), "ã");
});

test("letras e números comuns nunca são descartados, mesmo rápidos", () => {
  const type = filterWithClock(1);
  assert.equal(type("l", "l", "1", "1", "\r", "\r", "\x7f", "\x7f"), "ll11\r\r\x7f\x7f");
});

test("colagem passa intacta, mesmo com ´ e ˜", () => {
  const paste = "echo 'café´˜' ~/pasta";
  assert.equal(filterWithClock(1)(paste), paste);
});

test("sequências de controle (setas) passam", () => {
  assert.equal(filterWithClock(1)("\x1b[A", "\x1b[A"), "\x1b[A\x1b[A");
});

test("espaço inquebrável digitado vira espaço normal (caso real: 'cd ~/Desktop\\u00a0')", () => {
  const type = filterWithClock(1);
  assert.equal(type("c", "d", " ", "~", "/", "D", " "), "cd ~/D ");
  assert.equal(filterWithClock(1)("~ "), "~ ");
});

// --- acento agudo vazado (caso real do Claude Code: "ol'á, você est'á") ---

test("caso real: \"ol'á, você est'á\" vira \"olá, você está\"", () => {
  const type = filterWithClock(300); // ritmo humano: o acento não é eco
  const input = ["o", "l", "'", "á", ",", " ", "v", "o", "c", "ˆ", "ê", " ", "e", "s", "t", "'", "á"];
  assert.equal(type(...input), "olá, você está");
});

test("todos os acentos do português", () => {
  const type = filterWithClock(300);
  assert.equal(type("'", "é", "`", "à", "^", "ô", "~", "õ", '"', "ü", "'", "ç"), "éàôõüç");
});

test("aspa e acento usados de verdade passam (ex.: echo 'abc')", () => {
  const type = filterWithClock(300);
  assert.equal(type("e", "c", "h", "o", " ", "'", "a", "b", "c", "'", "\r"), "echo 'abc'\r");
  assert.equal(filterWithClock(300)('"', "x", '"'), '"x"');
  assert.equal(filterWithClock(300)("~", "/"), "~/");
});

test("acento não correspondente não engole a letra (' + ã)", () => {
  assert.equal(filterWithClock(300)("'", "ã"), "'ã");
});

test("acento segurado fica pendente até a próxima tecla ou o timer", () => {
  const f = createInputFilter(() => 0);
  assert.equal(f.push("'"), "");
  assert.equal(f.hasPending(), true);
  assert.equal(f.flush(), "'");
  assert.equal(f.hasPending(), false);
  assert.equal(f.flush(), "");
});

test("colagem libera o acento segurado antes", () => {
  const f = createInputFilter(() => 0);
  f.push("'");
  assert.equal(f.push("texto colado"), "'texto colado");
});

// --- Ctrl+C do teclado físico (Magic Keyboard no iPad) ---
// @ts-ignore: módulo JS do navegador.
import { createIdleNotifier, ctrlFromKeyEvent, feedsIdleGuess, IDLE_WARMUP_MS, resolveClickableUrl, tabShortcutFromKeyEvent, withStartCwd } from "../public/keys.js";

const ev = (o: Partial<{ key: string; code: string; ctrlKey: boolean; shiftKey: boolean; altKey: boolean; metaKey: boolean }>) =>
  ({ key: "", code: "", ctrlKey: false, shiftKey: false, altKey: false, metaKey: false, ...o });

test("Ctrl+C normal", () => {
  assert.equal(ctrlFromKeyEvent(ev({ key: "c", code: "KeyC", ctrlKey: true })), "\x03");
});

test("iPad manda a letra estranha: usa a posição física (code)", () => {
  assert.equal(ctrlFromKeyEvent(ev({ key: "\x03", code: "KeyC", ctrlKey: true })), "\x03");
  assert.equal(ctrlFromKeyEvent(ev({ key: "Unidentified", code: "KeyD", ctrlKey: true })), "\x04");
});

test("sem code, usa a letra", () => {
  assert.equal(ctrlFromKeyEvent(ev({ key: "C", ctrlKey: true })), "\x03");
});

test("não é Ctrl+letra: devolve null (o xterm cuida)", () => {
  assert.equal(ctrlFromKeyEvent(ev({ key: "c", code: "KeyC" })), null); // sem ctrl
  assert.equal(ctrlFromKeyEvent(ev({ key: "c", code: "KeyC", ctrlKey: true, metaKey: true })), null); // cmd
  assert.equal(ctrlFromKeyEvent(ev({ key: "c", code: "KeyC", ctrlKey: true, altKey: true })), null);
  assert.equal(ctrlFromKeyEvent(ev({ key: "ArrowUp", code: "ArrowUp", ctrlKey: true })), null);
  assert.equal(ctrlFromKeyEvent(ev({ key: "Control", code: "ControlLeft", ctrlKey: true })), null);
  assert.equal(ctrlFromKeyEvent(ev({ key: "T", code: "KeyT", ctrlKey: true, shiftKey: true })), null);
});

test("atalhos de abas no teclado físico (Magic Keyboard)", () => {
  assert.deepEqual(tabShortcutFromKeyEvent(ev({ key: "T", code: "KeyT", ctrlKey: true, shiftKey: true })), { action: "new" });
  assert.deepEqual(tabShortcutFromKeyEvent(ev({ key: "W", code: "KeyW", ctrlKey: true, shiftKey: true })), { action: "close" });
  assert.deepEqual(tabShortcutFromKeyEvent(ev({ key: "{", code: "BracketLeft", ctrlKey: true, shiftKey: true })), { action: "prev" });
  assert.deepEqual(tabShortcutFromKeyEvent(ev({ key: "}", code: "BracketRight", ctrlKey: true, shiftKey: true })), { action: "next" });
  assert.deepEqual(tabShortcutFromKeyEvent(ev({ key: "¡", code: "Digit1", altKey: true })), { action: "goto", index: 0 });
  assert.deepEqual(tabShortcutFromKeyEvent(ev({ key: "3", altKey: true })), { action: "goto", index: 2 });
  assert.equal(tabShortcutFromKeyEvent(ev({ key: "t", code: "KeyT", ctrlKey: true })), null);
  assert.equal(tabShortcutFromKeyEvent(ev({ key: "t", code: "KeyT", metaKey: true })), null);
  assert.equal(tabShortcutFromKeyEvent(ev({ key: "1", code: "Digit1", metaKey: true })), null);
  assert.deepEqual(tabShortcutFromKeyEvent(ev({ key: "1", code: "Digit1", metaKey: true }), true), { action: "goto", index: 0 });
  assert.deepEqual(tabShortcutFromKeyEvent(ev({ key: "2", code: "Digit2", metaKey: true }), true), { action: "goto", index: 1 });
  assert.deepEqual(tabShortcutFromKeyEvent(ev({ key: "F", code: "KeyF", ctrlKey: true, shiftKey: true })), { action: "find" });
  assert.deepEqual(tabShortcutFromKeyEvent(ev({ key: "f", code: "KeyF", metaKey: true }), true), { action: "find" });
  assert.deepEqual(tabShortcutFromKeyEvent(ev({ key: "|", code: "Backslash", ctrlKey: true, shiftKey: true })), { action: "split" });
  assert.deepEqual(tabShortcutFromKeyEvent(ev({ key: "\\", code: "Backslash", metaKey: true }), true), { action: "split" });
});

test("resolveClickableUrl permite http/https, reescreve localhost pro IP do Mac e bloqueia XSS", () => {
  assert.equal(resolveClickableUrl("https://github.com/Seraphim82/termpad", "100.64.0.10"), "https://github.com/Seraphim82/termpad");
  assert.equal(resolveClickableUrl("http://localhost:3000/app", "100.64.0.10"), "http://100.64.0.10:3000/app");
  assert.equal(resolveClickableUrl("http://127.0.0.1:5173/", "100.64.0.10"), "http://100.64.0.10:5173/");
  assert.equal(resolveClickableUrl("http://0.0.0.0:8080/api", "100.64.0.10"), "http://100.64.0.10:8080/api");
  assert.equal(resolveClickableUrl("javascript:alert(1)", "100.64.0.10"), null);
  assert.equal(resolveClickableUrl("file:///etc/passwd", "100.64.0.10"), null);
  assert.equal(resolveClickableUrl("data:text/html,<script>alert(1)</script>", "100.64.0.10"), null);
  assert.equal(resolveClickableUrl("nao-e-url", "100.64.0.10"), null);
});

test("createIdleNotifier dispara após rajada real, respeita cooldown e cancela no reset", () => {
  let notified = 0;
  let clock = 0;
  let scheduled: (() => void) | null = null;
  const notifier = createIdleNotifier({
    minBurstBytes: 100,
    quietMs: 3000,
    cooldownMs: 15_000,
    onNotify: () => notified++,
    setTimer: (fn: () => void) => { scheduled = fn; return 1; },
    clearTimer: () => { scheduled = null; },
    now: () => clock,
  });

  // Saída pequena (eco) não arma notificação
  notifier.onOutput("ls\r\n");
  assert.equal(scheduled, null);

  // Rajada real (>= 100 bytes) arma e dispara ao ficar silencioso
  notifier.onOutput("x".repeat(120));
  assert.ok(scheduled !== null);
  clock = 3000;
  (scheduled as () => void)();
  assert.equal(notified, 1);

  // Nova rajada dentro do cooldown (15s) é suprimida
  clock = 10_000;
  notifier.onOutput("y".repeat(150));
  assert.ok(scheduled !== null);
  (scheduled as () => void)();
  assert.equal(notified, 1);

  // Após cooldown, dispara de novo; reset cancela antes de disparar
  clock = 25_000;
  notifier.onOutput("z".repeat(150));
  notifier.reset();
  assert.equal(scheduled, null);
  notifier.onOutput("w".repeat(150));
  (scheduled as () => void)();
  assert.equal(notified, 2);
});

test("Ctrl+Shift+P abre a paleta (item 8) sem mexer nos outros atalhos", () => {
  assert.deepEqual(tabShortcutFromKeyEvent(ev({ key: "P", code: "KeyP", ctrlKey: true, shiftKey: true })), { action: "palette" });
  assert.deepEqual(tabShortcutFromKeyEvent(ev({ key: "p", ctrlKey: true, shiftKey: true })), { action: "palette" });
  // Ctrl+P sozinho continua indo para o shell (histórico anterior no zsh).
  assert.equal(tabShortcutFromKeyEvent(ev({ key: "p", code: "KeyP", ctrlKey: true })), null);
  assert.equal(ctrlFromKeyEvent(ev({ key: "p", code: "KeyP", ctrlKey: true })), "\x10");
  // Cmd+Shift+P no Safari não é nosso; no app nativo vem pelo menu de teclas (UIKeyCommand), não por aqui.
  assert.equal(tabShortcutFromKeyEvent(ev({ key: "p", code: "KeyP", metaKey: true, shiftKey: true }), true), null);
  assert.equal(tabShortcutFromKeyEvent(ev({ key: "p", code: "KeyP", ctrlKey: true, shiftKey: true, altKey: true })), null);
});

test("withStartCwd: cwd só vai para aba nova (sem sessão)", () => {
  const loc = { protocol: "http:", host: "100.1.1.1:7681" };
  const fresh = new URL(withStartCwd(wsUrl(loc, { token: "t", session: null, cols: 80, rows: 24 }), "~/proj sub"));
  assert.equal(fresh.searchParams.get("cwd"), "~/proj sub");
  assert.equal(fresh.searchParams.get("token"), "t");
  const existingUrl = wsUrl(loc, { token: "t", session: "s1", cols: 80, rows: 24 });
  assert.equal(withStartCwd(existingUrl, "~/proj"), existingUrl);
  const plain = wsUrl(loc, { token: "t", session: null, cols: 80, rows: 24 });
  assert.equal(withStartCwd(plain, ""), plain);
  assert.equal(withStartCwd(plain, null), plain);
});

test("feedsIdleGuess: histórico e prompt logo depois de conectar não viram \"tarefa concluída\"", () => {
  // Achado no iPad: reabrir o app com 5 abas (e restaurar workspace) disparava vários avisos falsos.
  const warmUntil = 10_000;
  assert.equal(feedsIdleGuess({ now: 9_999, warmUntil, isActive: false, hidden: false }), false, "aquecendo");
  assert.equal(feedsIdleGuess({ now: 9_999, warmUntil, isActive: true, hidden: true }), false, "aquecendo, app fora da tela");
  assert.equal(feedsIdleGuess({ now: 10_000, warmUntil, isActive: false, hidden: false }), true, "outra aba, depois do aquecimento");
  assert.equal(feedsIdleGuess({ now: 10_000, warmUntil, isActive: true, hidden: true }), true, "aba atual com o app fora da tela");
  assert.equal(feedsIdleGuess({ now: 99_999, warmUntil, isActive: true, hidden: false }), false, "aba que você está vendo nunca avisa");
  assert.equal(IDLE_WARMUP_MS, 3000);
});
