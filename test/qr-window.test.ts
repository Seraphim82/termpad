/** Janela do QR grande no Mac (`npm run qr`): imagem nítida, só com o código de uso único, apagada depois. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import QRCode from "qrcode";
import {
  buildQrWindowHtml,
  cleanQrWindowDir,
  isPairingLink,
  openQrWindow,
  qrSvg,
  QR_WINDOW_CLEANUP_GRACE_MS,
  qrWindowErrorText,
  qrWindowSkipReason,
  shouldOpenQrWindow,
} from "../src/qr-window.ts";

const require = createRequire(import.meta.url);
const jsQR = require("jsqr") as (d: Uint8ClampedArray, w: number, h: number) => { data: string } | null;

const CODE = "AbCdEfGhIjKlMnOpQr_-12";
const LINK = `https://mac.tail1234.ts.net/#p=${CODE}`;
const TOKEN_LINK = "https://mac.tail1234.ts.net/#t=tok_segredo_permanente_123";

test("só o link de pareamento (#p=, 22 caracteres) vai para a janela; nunca o token", () => {
  assert.equal(isPairingLink(LINK), true);
  assert.equal(isPairingLink("http://100.64.0.1:7681/#p=" + CODE), true);
  assert.equal(isPairingLink(TOKEN_LINK), false);
  assert.equal(isPairingLink(`${LINK}&t=x`), false);
  assert.equal(isPairingLink("https://mac.ts.net/#p=curto"), false);
  assert.equal(isPairingLink(`javascript:alert(1)//#p=${CODE}`), false);
});

test("abre só no Mac, num Terminal de verdade, e dá para desligar", () => {
  const base = { platform: "darwin", isTTY: true, env: {}, url: LINK };
  assert.equal(shouldOpenQrWindow(base), true);
  assert.equal(shouldOpenQrWindow({ ...base, platform: "linux" }), false);
  assert.equal(shouldOpenQrWindow({ ...base, isTTY: false }), false, "serviço/launchd ou saída redirecionada");
  assert.equal(shouldOpenQrWindow({ ...base, noWindow: true }), false, "--no-window");
  assert.equal(shouldOpenQrWindow({ ...base, env: { TERMPAD_QR_WINDOW: "0" } }), false);
  assert.equal(shouldOpenQrWindow({ ...base, url: TOKEN_LINK }), false, "token permanente nunca");
  assert.equal(shouldOpenQrWindow({ ...base, url: null }), false);
});

test("item 8b: quando a janela não abre, diz o motivo (antes era silencioso)", () => {
  const base = { platform: "darwin", isTTY: true, env: {}, url: LINK };
  assert.equal(qrWindowSkipReason(base), null);
  assert.match(qrWindowSkipReason({ ...base, isTTY: false })!, /não é um Terminal/);
  assert.match(qrWindowSkipReason({ ...base, noWindow: true })!, /--no-window/);
  assert.match(qrWindowSkipReason({ ...base, env: { TERMPAD_QR_WINDOW: "0" } })!, /TERMPAD_QR_WINDOW=0/);
  assert.match(qrWindowSkipReason({ ...base, platform: "linux" })!, /só existe no Mac/);
  assert.match(qrWindowSkipReason({ ...base, url: TOKEN_LINK })!, /#p=/);
  for (const r of [qrWindowSkipReason({ ...base, url: TOKEN_LINK }), qrWindowSkipReason({ ...base, isTTY: false })]) {
    assert.ok(!r!.includes("tok_segredo") && !r!.includes(CODE), "motivo nunca leva link, token ou código");
  }
});

test("item 8b: erro ao abrir vira texto curto, sem caminho nem link", () => {
  assert.match(qrWindowErrorText({ code: 1 }), /código 1/);
  assert.match(qrWindowErrorText({ killed: true }), /10 s/);
  assert.equal(qrWindowErrorText({ code: "ENOENT", message: "/Users/x/.termpad/qr/qr-1.html" }), "erro ENOENT");
  assert.equal(qrWindowErrorText({ code: "E\x1b[31mX" }), "erro E31mX");
  assert.equal(qrWindowErrorText(null), "erro desconhecido");
});

test("npm run qr mostra o motivo quando a janela foi pedida e não abriu", () => {
  const qr = readFileSync(new URL("../src/qr.ts", import.meta.url), "utf8");
  assert.match(qr, /console\.log\(`\(Não consegui abrir a janela do QR grande: \$\{qrWindowErrorText\(err\)\}\. Use o QR acima\.\)`\);/);
  assert.match(qr, /console\.log\(`\(Janela do QR grande não aberta: \$\{skip \?\? /);
});

test("a página não carrega nada de fora, escapa o texto e esconde o QR quando vence", async () => {
  const html = buildQrWindowHtml({ svg: await qrSvg(LINK), expiresAt: 1_700_000_180_000, label: 'HTTPS Tailscale — <b>"mac"</b>' });
  assert.match(html, /Content-Security-Policy" content="default-src 'none';/);
  assert.match(html, /<meta name="referrer" content="no-referrer">/);
  assert.doesNotMatch(html, /\b(?:src|href)=["']?https?:/i, "nada de CDN ou fonte externa");
  assert.ok(html.includes("HTTPS Tailscale — &lt;b&gt;&quot;mac&quot;&lt;/b&gt;"), "rótulo escapado");
  assert.match(html, /var end = 1700000180000;/);
  assert.match(html, /qr\.parentNode\.removeChild\(qr\)/, "o QR sai da página ao vencer");
  assert.ok(!html.includes(TOKEN_LINK) && !html.includes("#t="), "sem token");
  assert.throws(() => buildQrWindowHtml({ svg: "<svg><script>x</script></svg>", expiresAt: 1, label: "x" }));
  assert.throws(() => buildQrWindowHtml({ svg: "<img src=x>", expiresAt: 1, label: "x" }));
});

test("o SVG da janela é o mesmo QR do link (a câmera lê o código de pareamento)", async () => {
  const svg = await qrSvg(LINK);
  assert.match(svg, /^<svg[\s\S]*<\/svg>\s*$/);
  // Desenha a mesma matriz em pixels (como a câmera veria a janela) e lê de volta.
  const qr = QRCode.create(LINK, { errorCorrectionLevel: "L" });
  const n = qr.modules.size, scale = 8, quiet = 4, size = (n + quiet * 2) * scale;
  const data = new Uint8ClampedArray(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const mx = Math.floor(x / scale) - quiet, my = Math.floor(y / scale) - quiet;
    const v = mx >= 0 && my >= 0 && mx < n && my < n && qr.modules.get(my, mx) ? 0 : 255;
    data.set([v, v, v, 255], (y * size + x) * 4);
  }
  assert.equal(jsQR(data, size, size)?.data, LINK);
  const view = /viewBox="0 0 (\d+) (\d+)"/.exec(svg);
  assert.equal(Number(view?.[1]), n + quiet * 2, "mesma quantidade de módulos + margem de 4");
});

test("openQrWindow: pasta 0700, arquivo 0600, limpa sobras, abre e agenda apagar depois do vencimento", async () => {
  const dir = join(mkdtempSync(join(tmpdir(), "termpad-qrwin-")), "qr");
  const opened: string[] = [];
  const scheduled: Array<[string, number]> = [];
  const now = 1_700_000_000_000;
  const first = await openQrWindow({
    url: LINK, expiresAt: now + 180_000, label: "Mac", dir, now,
    open: async (f) => void opened.push(f),
    scheduleDelete: (f, ms) => void scheduled.push([f, ms]),
  });
  assert.equal(statSync(dir).mode & 0o777, 0o700);
  assert.equal(statSync(first).mode & 0o777, 0o600);
  assert.deepEqual(opened, [first]);
  assert.deepEqual(scheduled, [[first, 180_000 + QR_WINDOW_CLEANUP_GRACE_MS]]);
  assert.ok(readFileSync(first, "utf8").includes("<svg"));

  // Um arquivo qualquer do usuário na pasta não é apagado; a janela anterior é.
  writeFileSync(join(dir, "anotacao.txt"), "minha");
  const second = await openQrWindow({ url: LINK, expiresAt: now + 180_000, label: "Mac", dir, now, open: async () => {}, scheduleDelete: () => {} });
  assert.equal(existsSync(first), false, "QR antigo apagado");
  assert.deepEqual(readdirSync(dir).sort(), ["anotacao.txt", second.split("/").pop()!].sort());
  assert.equal(cleanQrWindowDir(dir), 1);
  assert.deepEqual(readdirSync(dir), ["anotacao.txt"]);
});

test("openQrWindow recusa o token e apaga o arquivo se o navegador não abrir", async () => {
  const dir = join(mkdtempSync(join(tmpdir(), "termpad-qrwin-")), "qr");
  await assert.rejects(openQrWindow({ url: TOKEN_LINK, expiresAt: Date.now() + 1000, label: "x", dir, open: async () => {}, scheduleDelete: () => {} }));
  assert.equal(existsSync(dir), false, "nem cria a pasta para o token");
  await assert.rejects(openQrWindow({ url: LINK, expiresAt: Date.now() + 1000, label: "x", dir, open: async () => { throw new Error("sem navegador"); }, scheduleDelete: () => {} }));
  assert.deepEqual(readdirSync(dir), [], "sem sobras");
});

test("npm run qr, setup e token:rotate abrem a janela; serviço e npm start não", () => {
  const src = (f: string) => readFileSync(new URL(`../src/${f}`, import.meta.url), "utf8");
  assert.match(src("pair.ts"), /openWindow: !noWindow/);
  assert.match(src("setup.ts"), /openWindow: true/);
  assert.match(src("rotate-token.ts"), /openWindow: true/);
  assert.doesNotMatch(src("service.ts"), /openWindow/);
  assert.doesNotMatch(src("main.ts"), /openWindow/);
  assert.match(src("qr.ts"), /noWindow: !opts\.openWindow/);
});
