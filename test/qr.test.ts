import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildTermpadUrl,
  parseQrCliArgs,
  pickPrimaryAddress,
  renderTerminalQr,
  resolveConnectionUrls,
  stripTokenFragment,
} from "../src/qr.ts";

test("pickPrimaryAddress prefere Tailscale (100.x) quando disponível", () => {
  assert.equal(pickPrimaryAddress(["192.168.1.10", "100.88.1.2"]), "100.88.1.2");
  assert.equal(pickPrimaryAddress(["192.168.1.10", "10.0.0.5"]), "192.168.1.10");
  assert.equal(pickPrimaryAddress([]), null);
});

test("buildTermpadUrl coloca o token no fragmento", () => {
  assert.equal(
    buildTermpadUrl("100.64.0.1", 7681, "abc123"),
    "http://100.64.0.1:7681/#t=abc123",
  );
});

test("renderTerminalQr gera matriz Unicode escaneável", async () => {
  const qr = await renderTerminalQr("http://192.168.1.10:7681/#t=token123");
  assert.ok(qr.split("\n").length >= 10);
  assert.match(qr, /[█▀▄]/);
});

test("resolveConnectionUrls prioriza publicUrl HTTPS e não gera QR para 127.0.0.1 puro", () => {
  const httpsRes = resolveConnectionUrls({
    host: "127.0.0.1",
    port: 7681,
    token: "tok123",
    addresses: ["192.168.1.10"],
    publicUrl: "https://mac.tail1234.ts.net",
  });
  assert.deepEqual(httpsRes.urls, ["https://mac.tail1234.ts.net/#t=tok123"]);
  assert.equal(httpsRes.primaryUrl, "https://mac.tail1234.ts.net/#t=tok123");
  assert.equal(httpsRes.warning, null);

  const loopbackOnly = resolveConnectionUrls({
    host: "127.0.0.1",
    port: 7681,
    token: "tok123",
    addresses: ["192.168.1.10"],
  });
  assert.deepEqual(loopbackOnly.urls, []);
  assert.equal(loopbackOnly.primaryUrl, null);
  assert.match(loopbackOnly.warning ?? "", /127\.0\.0\.1/);
});

test("parseQrCliArgs e stripTokenFragment ocultam o token por padrão no npm run qr", () => {
  assert.deepEqual(parseQrCliArgs([]), { showLink: false, noWindow: false });
  assert.deepEqual(parseQrCliArgs(["--show-link"]), { showLink: true, noWindow: false });
  assert.deepEqual(parseQrCliArgs(["--no-window"]), { showLink: false, noWindow: true });
  assert.equal(stripTokenFragment("https://mac.tail1234.ts.net/#t=segredo123"), "https://mac.tail1234.ts.net/");
});

test("printConnectionInfo esconde o token por padrão em TODOS os comandos (setup, service, rotate, start, update)", async (t) => {
  const { printConnectionInfo } = await import("../src/qr.ts");
  const TOKEN = "tok-segredo-qr-1234567890";
  const capture = async (showLink?: boolean) => {
    const lines: string[] = [];
    const log = t.mock.method(console, "log", (...a: unknown[]) => void lines.push(a.join(" ")));
    const err = t.mock.method(console, "error", (...a: unknown[]) => void lines.push(a.join(" ")));
    try {
      await printConnectionInfo({ host: "127.0.0.1", port: 7681, token: TOKEN, publicUrl: "https://mac.tail1234.ts.net", showLink });
    } finally {
      log.mock.restore();
      err.mock.restore();
    }
    return lines.join("\n");
  };
  const padrao = await capture();
  assert.doesNotMatch(padrao, /#t=/, "sem --show-link o link com token não aparece");
  assert.ok(!padrao.includes(TOKEN), "o token não aparece em texto");
  assert.match(padrao, /https:\/\/mac\.tail1234\.ts\.net\//, "o endereço sem token continua visível");
  assert.match(await capture(true), new RegExp(`#t=${TOKEN}`), "--show-link mostra o link completo");
});

test("nenhum comando além do `npm run qr -- --show-link` liga o showLink", async () => {
  const { readFileSync, readdirSync } = await import("node:fs");
  const dir = new URL("../src/", import.meta.url);
  for (const f of readdirSync(dir).filter((n) => n.endsWith(".ts") && n !== "qr.ts")) {
    const src = readFileSync(new URL(f, dir), "utf8");
    assert.doesNotMatch(src, /showLink:\s*true/, `${f} não pode forçar o token na tela`);
  }
});
