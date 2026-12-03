/** Leitor de QR Code dentro do termpad web (ícone da Tela de Início não enxerga o acesso do Safari). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import QRCode from "qrcode";
import { resolveRoute } from "../src/static.ts";
// @ts-ignore: módulo JS do navegador, testado direto no Node.
import { accessFromQr, parseAccessInput, scanFrameSize } from "../public/keys.js";

const require = createRequire(import.meta.url);
const jsQR = require("jsqr") as (d: Uint8ClampedArray, w: number, h: number, o?: object) => { data: string } | null;

/** Desenha o QR como a câmera veria: pixels RGBA, com margem branca e `scale` px por módulo. */
function renderQr(text: string, scale = 6, invert = false): { data: Uint8ClampedArray; size: number } {
  const qr = QRCode.create(text, { errorCorrectionLevel: "M" });
  const n = qr.modules.size;
  const quiet = 4;
  const size = (n + quiet * 2) * scale;
  const data = new Uint8ClampedArray(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const mx = Math.floor(x / scale) - quiet;
      const my = Math.floor(y / scale) - quiet;
      const dark = mx >= 0 && my >= 0 && mx < n && my < n && qr.modules.get(my, mx);
      const v = (dark ? 0 : 255) ^ (invert ? 255 : 0);
      data.set([v, v, v, 255], (y * size + x) * 4);
    }
  }
  return { data, size };
}

const CODE = "AbCdEfGhIjKlMnOpQr_-12";
const LINK = `https://mac.tail1234.ts.net/#p=${CODE}`;

test("o QR do npm run qr é lido pela câmera e vira o código de pareamento", () => {
  const { data, size } = renderQr(LINK);
  const found = jsQR(data, size, size, { inversionAttempts: "attemptBoth" });
  assert.equal(found?.data, LINK);
  assert.deepEqual(accessFromQr(found!.data), { kind: "code", code: CODE });
  assert.deepEqual(accessFromQr(CODE), { kind: "code", code: CODE }, "código sozinho");
  assert.deepEqual(accessFromQr("https://mac.ts.net/#t=tok_123"), { kind: "token", token: "tok_123" }, "QR antigo com token");
  assert.equal(accessFromQr("qualquer-texto-sem-espaco"), null, "texto solto de QR não vira token");
  assert.equal(parseAccessInput("qualquer-texto-sem-espaco")?.kind, "token", "(colado à mão continua valendo como token)");
});

test("QR do terminal com tema escuro (cores invertidas) também é lido", () => {
  const { data, size } = renderQr(LINK, 5, true);
  const found = jsQR(data, size, size, { inversionAttempts: "attemptBoth" });
  assert.equal(found?.data, LINK);
});

test("QR que não é do termpad é ignorado (não vira token)", () => {
  for (const other of ["https://example.com/promo", "WIFI:S:casa;T:WPA;P:senha;;"]) {
    const { data, size } = renderQr(other);
    const found = jsQR(data, size, size, { inversionAttempts: "attemptBoth" });
    assert.equal(found?.data, other);
    assert.equal(accessFromQr(found!.data), null, "nem código nem token");
  }
});

test("quadro da câmera reduzido para no máximo 640 px, sem esticar", () => {
  assert.deepEqual(scanFrameSize(1920, 1080), { w: 640, h: 360 });
  assert.deepEqual(scanFrameSize(1080, 1920), { w: 360, h: 640 });
  assert.deepEqual(scanFrameSize(480, 360), { w: 480, h: 360 }, "não aumenta imagem pequena");
  assert.deepEqual(scanFrameSize(0, 0), { w: 0, h: 0 }, "vídeo ainda sem tamanho");
  assert.deepEqual(scanFrameSize(Number.NaN, 100), { w: 0, h: 0 });
});

test("o leitor é servido pelo próprio Mac (lista fechada) e nada de CDN", () => {
  const route = resolveRoute("/vendor/jsqr.js?v=abc");
  assert.ok(route, "rota /vendor/jsqr.js");
  assert.match(route.path, /node_modules[\\/]jsqr[\\/]dist[\\/]jsQR\.js$/);
  assert.equal(resolveRoute("/vendor/jsqr/../../package.json"), undefined);
  const app = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
  assert.match(app, /s\.src = "\/vendor\/jsqr\.js\?v=__VERSION__";/);
  assert.doesNotMatch(app, /https?:\/\/[^"'\s]*jsqr/i);
});

test("câmera: só fora do app nativo (que tem leitor próprio), desliga ao ler ou cancelar", () => {
  const app = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
  assert.match(app, /const canScanQr = !isNativeApp && window\.isSecureContext && Boolean\(navigator\.mediaDevices\?\.getUserMedia\);/);
  const stop = /function stopQrScan\(\) \{([\s\S]*?)\n\}/.exec(app)?.[1] ?? "";
  assert.match(stop, /t\.stop\(\)/, "luz da câmera apaga");
  assert.match(app, /stopQrScan\(\);\s*connectWith\(access\);/);
  assert.match(app, /if \(qrScanEl\.hidden\) return stopQrScan\(\);/, "cancelar durante a abertura também desliga");
  const html = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
  assert.match(html, /<video id="qr-video" playsinline muted autoplay><\/video>/, "playsinline: no iPhone não abre em tela cheia");
});
