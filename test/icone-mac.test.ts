/** Ícone do TermPad.app: até o macOS 15 o sistema não corta os cantos, então o próprio arquivo precisa vir pronto. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { inflateSync } from "node:zlib";
import { buildIcon } from "../src/pacote.ts";

const root = fileURLToPath(new URL("..", import.meta.url));

/** Lê um PNG RGBA de 8 bits e devolve o pixel [r, g, b, a] de cada ponto. */
function readPng(file: string): { size: number; at: (x: number, y: number) => number[] } {
  const png = readFileSync(file);
  const width = png.readUInt32BE(16);
  assert.deepEqual([png.readUInt32BE(20), png[24], png[25], png[28]], [width, 8, 6, 0], "esperava PNG quadrado, RGBA, 8 bits");
  const parts: Buffer[] = [];
  for (let p = 8; p < png.length; p += png.readUInt32BE(p) + 12) {
    if (png.toString("latin1", p + 4, p + 8) === "IDAT") parts.push(png.subarray(p + 8, p + 8 + png.readUInt32BE(p)));
  }
  const raw = inflateSync(Buffer.concat(parts));
  const stride = width * 4;
  const out = Buffer.alloc(stride * width);
  for (let y = 0; y < width; y++) {
    const filter = raw[y * (stride + 1)]!;
    for (let i = 0; i < stride; i++) {
      const a = i >= 4 ? out[y * stride + i - 4]! : 0;
      const b = y > 0 ? out[(y - 1) * stride + i]! : 0;
      const c = i >= 4 && y > 0 ? out[(y - 1) * stride + i - 4]! : 0;
      const [pa, pb, pc] = [Math.abs(b - c), Math.abs(a - c), Math.abs(a + b - 2 * c)];
      const paeth = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      out[y * stride + i] = raw[y * (stride + 1) + 1 + i]! + [0, a, b, (a + b) >> 1, paeth][filter]!;
    }
  }
  return { size: width, at: (x, y) => [...out.subarray(y * stride + x * 4, y * stride + x * 4 + 4)] };
}

test("ícone do Mac: margem transparente, cantos redondos e a arte inteira dentro", { skip: process.platform !== "darwin" && "só no Mac" }, () => {
  const work = mkdtempSync(join(tmpdir(), "termpad-icone-teste-"));
  try {
    const icns = join(work, "TermPad.icns");
    buildIcon(root, icns);
    execFileSync("iconutil", ["-c", "iconset", icns, "-o", join(work, "x.iconset")]);
    for (const [name, size] of [["icon_128x128.png", 128], ["icon_512x512@2x.png", 1024]] as const) {
      const png = readPng(join(work, "x.iconset", name));
      assert.equal(png.size, size, name);
      const at = (x: number, y: number) => png.at(Math.round((x * size) / 1024), Math.round((y * size) / 1024));
      const last = size - 1;
      for (const [x, y] of [[0, 0], [last, 0], [0, last], [last, last]] as const) assert.equal(png.at(x, y)[3], 0, `${name}: canto da imagem`);
      for (const [x, y] of [[112, 112], [912, 112], [112, 912], [912, 912]] as const) assert.ok(at(x, y)[3]! < 90, `${name}: canto da forma ${x},${y}`);
      for (const [x, y] of [[512, 130], [130, 512], [894, 512], [512, 894], [512, 512]] as const) assert.equal(at(x, y)[3], 255, `${name}: lado da forma ${x},${y}`);
      const [r, g, b] = at(301, 366) as [number, number, number]; // ponta de cima do ">" verde, já reduzido
      assert.ok(g > 180 && g > r * 2 && g > b, `${name}: o ">" verde de pé (${r},${g},${b})`);
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});
