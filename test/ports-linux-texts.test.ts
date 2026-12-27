import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { applyHostName } from "../src/static.ts";
import { packageText } from "../src/pacote.ts";

test("painel no pacote Linux: textos transformados e instrução de operador", async () => {
  const source = readFileSync(new URL("../public/ports.js", import.meta.url), "utf8");
  assert.equal(applyHostName(source, "darwin"), source, "Mac continua recebendo exatamente o mesmo arquivo");
  const linux = applyHostName(packageText(source), "linux");
  assert.doesNotMatch(linux, /\bMac\b|macOS|npm run/);
  const p = await import(`data:text/javascript;base64,${Buffer.from(linux).toString("base64")}`);
  assert.match(p.portsErrorMessage(502, "serve_denied"), /sudo tailscale set --operator=\$USER/);
  assert.match(p.portsErrorMessage(502, "serve_disabled"), /~\/termpad\/termpad setup/);
  assert.match(p.portsErrorMessage(404), /~\/termpad\/termpad update/);
  assert.match(p.portsErrorMessage(503, "ports_unavailable"), /servidor/i);
  assert.equal(p.portDetail({ reach: "loopback", project: null }, 0), "só neste servidor");
  assert.match(p.shareNotice(5173), /acesso a este servidor/);
  for (const file of ["app.js", "index.html"]) {
    const text = readFileSync(new URL(`../public/${file}`, import.meta.url), "utf8");
    assert.equal(applyHostName(text, "darwin"), text);
    const panel = file === "app.js"
      ? text.slice(text.indexOf("// === Painel de portas (item 6) ==="), text.indexOf("// === fim do painel de portas ==="))
      : text.slice(text.indexOf('id="ports"'), text.indexOf('id="ports"') + 1800);
    assert.ok(panel.length > 0);
    assert.doesNotMatch(applyHostName(packageText(panel), "linux"), /\bMac\b|macOS|npm run/);
  }
});
