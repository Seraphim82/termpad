import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildHttpsTermpadUrl,
  buildTailscaleServeArgs,
  parseTailscaleDnsName,
} from "../src/tailscale-serve.ts";

test("parseTailscaleDnsName extrai Self.DNSName sem ponto final e rejeita lixo", () => {
  const sample = JSON.stringify({ Self: { DNSName: "Meu-Mac.tail1234.ts.net." } });
  assert.equal(parseTailscaleDnsName(sample), "meu-mac.tail1234.ts.net");
  assert.equal(parseTailscaleDnsName(JSON.stringify({ Self: { DNSName: "evil.com." } })), null);
  assert.equal(parseTailscaleDnsName(JSON.stringify({ Self: {} })), null);
  assert.equal(parseTailscaleDnsName("{invalido"), null);
});

test("buildTailscaleServeArgs e buildHttpsTermpadUrl montam comando e URL HTTPS corretos", () => {
  assert.deepEqual(buildTailscaleServeArgs(7681), ["serve", "--bg", "--https=443", "http://127.0.0.1:7681"]);
  assert.equal(
    buildHttpsTermpadUrl("mac.tail1234.ts.net", "tok123"),
    "https://mac.tail1234.ts.net/#t=tok123",
  );
});
