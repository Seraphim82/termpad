/** Testes do protótipo (rode com: node --test webpush.test.ts). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createECDH } from "node:crypto";
import {
  buildPushRequest,
  encryptPayload,
  generateVapidKeys,
  isAllowedPushEndpoint,
  isValidSubscription,
  vapidAuthorization,
  verifyVapidJwt,
} from "./webpush.ts";

const b = (s: string) => Buffer.from(s, "base64url");

test("criptografia idêntica byte a byte ao exemplo oficial do RFC 8291 (Apêndice A)", () => {
  const as = createECDH("prime256v1");
  as.setPrivateKey(b("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw"));
  const out = encryptPayload(
    Buffer.from("When I grow up, I want to be a watermelon"),
    {
      endpoint: "https://web.push.apple.com/x",
      keys: {
        p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
        auth: "BTBZMqHH6r4Tts7J_aSIgg",
      },
    },
    { asKeys: as, salt: b("DGv6ra1nlYgDCS1FRnbzlw") },
  );
  assert.equal(
    out.toString("base64url"),
    "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
  );
});

test("VAPID: JWT ES256 com aud = origem do serviço de push, validade de 12 h e assinatura válida", () => {
  const keys = generateVapidKeys();
  const header = vapidAuthorization("https://web.push.apple.com/abc", keys, "https://github.com/Seraphim82/termpad", 1_000);
  const m = /^vapid t=([^,]+), k=(.+)$/.exec(header)!;
  assert.equal(m[2], keys.publicKey);
  const claims = JSON.parse(b(m[1]!.split(".")[1]!).toString());
  assert.deepEqual(claims, { aud: "https://web.push.apple.com", exp: 1_000 + 12 * 3600, sub: "https://github.com/Seraphim82/termpad" });
  assert.equal(verifyVapidJwt(m[1]!, keys.publicKey), true);
  assert.equal(verifyVapidJwt(m[1]!, generateVapidKeys().publicKey), false, "outra chave não valida");
});

test("só aceita serviços de push conhecidos e inscrições bem formadas", () => {
  assert.equal(isAllowedPushEndpoint("https://web.push.apple.com/x"), true);
  for (const bad of ["http://web.push.apple.com/x", "https://evil.com/x", "https://web.push.apple.com.evil.com/x", "https://127.0.0.1/x", "nada"]) {
    assert.equal(isAllowedPushEndpoint(bad), false, bad);
  }
  const ua = createECDH("prime256v1");
  ua.generateKeys();
  const good = { endpoint: "https://web.push.apple.com/x", keys: { p256dh: ua.getPublicKey().toString("base64url"), auth: "BTBZMqHH6r4Tts7J_aSIgg" } };
  assert.equal(isValidSubscription(good), true);
  assert.equal(isValidSubscription({ ...good, keys: { ...good.keys, auth: "curto" } }), false);
  assert.equal(isValidSubscription({ ...good, endpoint: "https://evil.com/x" }), false);
  assert.equal(isValidSubscription(null), false);
});

test("pedido de envio: cabeçalhos do padrão e mensagem com texto fixo cifrada", () => {
  const ua = createECDH("prime256v1");
  ua.generateKeys();
  const sub = { endpoint: "https://web.push.apple.com/x", keys: { p256dh: ua.getPublicKey().toString("base64url"), auth: "BTBZMqHH6r4Tts7J_aSIgg" } };
  const r = buildPushRequest(sub, "permission", generateVapidKeys(), "https://github.com/Seraphim82/termpad");
  assert.equal(r.headers["Content-Encoding"], "aes128gcm");
  assert.equal(r.headers.Urgency, "high");
  assert.equal(r.headers.TTL, "3600");
  assert.ok(!r.body.includes(Buffer.from("aprovação")), "a mensagem não vai em texto claro");
});
