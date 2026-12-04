/** Leitor de QR Code dentro do termpad web (ícone da Tela de Início não enxerga o acesso do Safari). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import QRCode from "qrcode";
import { resolveRoute } from "../src/static.ts";
// @ts-ignore: módulo JS do navegador, testado direto no Node.
import { accessFromQr, parseAccessInput, scanCrops, scanFrameSize } from "../public/keys.js";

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

/** Quadro de câmera (RGBA) com o QR pequeno, no meio, sobre fundo cinza. */
function cameraFrame(text: string, W: number, H: number, scale: number) {
  const { data: qr, size } = renderQr(text, scale);
  const frame = new Uint8ClampedArray(W * H * 4).fill(150);
  const ox = Math.floor((W - size) / 2), oy = Math.floor((H - size) / 2);
  for (let y = 0; y < size; y++) frame.set(qr.subarray(y * size * 4, (y + 1) * size * 4), ((oy + y) * W + ox) * 4);
  return frame;
}

/** Recorta e reduz como o canvas do navegador (vizinho mais próximo basta para o teste). */
function crop(frame: Uint8ClampedArray, W: number, c: { sx: number; sy: number; sw: number; sh: number; dw: number; dh: number }) {
  const out = new Uint8ClampedArray(c.dw * c.dh * 4);
  for (let y = 0; y < c.dh; y++) {
    for (let x = 0; x < c.dw; x++) {
      const fx = c.sx + Math.floor((x * c.sw) / c.dw), fy = c.sy + Math.floor((y * c.sh) / c.dh);
      out.set(frame.subarray((fy * W + fx) * 4, (fy * W + fx) * 4 + 4), (y * c.dw + x) * 4);
    }
  }
  return out;
}

test("QR pequeno numa câmera 1920x1080: o quadro inteiro reduzido não lê, o recorte do centro lê", () => {
  const W = 1920, H = 1080;
  const frame = cameraFrame(LINK, W, H, 2); // QR de ~82 px no meio de 1920 (iPad longe da tela)
  const whole = scanFrameSize(W, H, 640);
  const flat = crop(frame, W, { sx: 0, sy: 0, sw: W, sh: H, dw: whole.w, dh: whole.h });
  assert.equal(jsQR(flat, whole.w, whole.h, { inversionAttempts: "attemptBoth" }), null, "o jeito antigo não enxerga");
  type Crop = { sx: number; sy: number; sw: number; sh: number; dw: number; dh: number };
  const read = (scanCrops(W, H) as Crop[]).map((c) => jsQR(crop(frame, W, c), c.dw, c.dh, { inversionAttempts: "attemptBoth" })?.data ?? null);
  assert.ok(read.includes(LINK), `algum recorte lê: ${JSON.stringify(read)}`);
});

test("recortes: centro do tamanho da moldura, 60% para longe, quadro inteiro; nunca passam de 720 px", () => {
  const [center, near, whole] = scanCrops(1920, 1080);
  assert.deepEqual(center, { sx: 420, sy: 0, sw: 1080, sh: 1080, dw: 720, dh: 720 });
  assert.deepEqual(near, { sx: 636, sy: 216, sw: 648, sh: 648, dw: 648, dh: 648 }, "sem reduzir: resolução total no meio");
  assert.deepEqual(whole, { sx: 0, sy: 0, sw: 1920, sh: 1080, dw: 720, dh: 405 });
  for (const c of scanCrops(1080, 1920) as Array<{ sx: number; sy: number; sw: number; sh: number; dw: number; dh: number }>) {
    assert.ok(c.sx >= 0 && c.sy >= 0 && c.sx + c.sw <= 1080 && c.sy + c.sh <= 1920, "dentro do quadro (iPad em pé)");
    assert.ok(Math.max(c.dw, c.dh) <= 720);
  }
  assert.deepEqual(scanCrops(0, 0), [], "vídeo ainda sem tamanho");
  assert.deepEqual(scanCrops(Number.NaN, 5), []);
});

test("câmera pede resolução alta e alterna os recortes", () => {
  const app = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
  assert.match(app, /width: \{ ideal: 1920 \}, height: \{ ideal: 1080 \}/);
  assert.match(app, /const c = crops\[turn\+\+ % crops\.length\];/);
  assert.match(app, /ctx\.drawImage\(qrVideo, c\.sx, c\.sy, c\.sw, c\.sh, 0, 0, c\.dw, c\.dh\);/);
});
