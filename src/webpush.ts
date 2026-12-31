/**
 * Web Push: notificações no iPad pelo PWA (termpad na Tela de Início), sem app de terceiros.
 *
 * O Mac fala direto com o serviço de push do navegador (no iPad, web.push.apple.com):
 *   - VAPID (RFC 8292): o Mac se identifica com um JWT ES256 assinado pela chave em
 *     ~/.termpad/vapid.json (0600), gerada na primeira vez.
 *   - aes128gcm (RFC 8291/8188): a mensagem vai cifrada de ponta a ponta; o serviço de push
 *     só repassa bytes que não consegue ler.
 * Validado no iPad real pelo protótipo e, nos testes, byte a byte contra o exemplo do RFC 8291.
 *
 * As inscrições (uma por aparelho) ficam em ~/.termpad/push-subscriptions.json (0600).
 * O texto enviado é sempre um dos textos fixos de notifyText (nada do que a IA escreveu sai do Mac).
 */
import {
  createCipheriv,
  createECDH,
  createPrivateKey,
  createPublicKey,
  type ECDH,
  hkdfSync,
  randomBytes,
  sign,
  verify,
} from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { type NotifyAgent, type NotifyKind, markedTitle, notifyText } from "./notify.ts";

const b64u = {
  enc: (b: Buffer | Uint8Array) => Buffer.from(b).toString("base64url"),
  dec: (s: string) => Buffer.from(s, "base64url"),
};

/** "sub" do VAPID: contato do remetente. Endereço público do projeto (nada pessoal). */
export const VAPID_SUBJECT = "https://github.com/Seraphim82/termpad";
export const MAX_SUBSCRIPTIONS = 10;

// ---------------------------------------------------------------- VAPID

export interface VapidKeys {
  /** P-256 não comprimida (65 bytes), base64url: vai para o navegador. */
  publicKey: string;
  /** P-256 (32 bytes), base64url. Nunca sai do Mac. */
  privateKey: string;
}

/** Escalar P-256 sempre com 32 bytes: o OpenSSL tira os zeros da esquerda (~0,4% das chaves saem com 31). */
function fixedPrivate(raw: Buffer): Buffer {
  if (raw.length > 32) throw new Error("chave privada P-256 com mais de 32 bytes");
  const out = Buffer.alloc(32);
  raw.copy(out, 32 - raw.length);
  return out;
}

/** Chaves VAPID a partir de um par já gerado (exportada para o teste forçar a chave curta). */
export function vapidKeysFrom(ecdh: ECDH): VapidKeys {
  return { publicKey: b64u.enc(ecdh.getPublicKey()), privateKey: b64u.enc(fixedPrivate(ecdh.getPrivateKey())) };
}

export function generateVapidKeys(): VapidKeys {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  return vapidKeysFrom(ecdh);
}

/**
 * Chaves válidas, com a privada em 32 bytes; null = não servem. Uma privada salva com 31 bytes
 * (bug antigo) é completada e só vale se gerar a mesma pública: assim a chave não troca e as
 * inscrições do iPad continuam valendo.
 */
function normalizeVapidKeys(k: unknown): VapidKeys | null {
  if (typeof k !== "object" || k === null) return null;
  const v = k as Record<string, unknown>;
  if (typeof v.publicKey !== "string" || typeof v.privateKey !== "string") return null;
  const pub = b64u.dec(v.publicKey);
  const priv = b64u.dec(v.privateKey);
  if (pub.length !== 65 || pub[0] !== 0x04 || priv.length < 16 || priv.length > 32) return null;
  if (priv.length === 32) return { publicKey: v.publicKey, privateKey: v.privateKey };
  try {
    const ecdh = createECDH("prime256v1");
    const full = fixedPrivate(priv);
    ecdh.setPrivateKey(full);
    if (!ecdh.getPublicKey().equals(pub)) return null;
    return { publicKey: v.publicKey, privateKey: b64u.enc(full) };
  } catch {
    return null;
  }
}

/** Lê as chaves VAPID; cria (0600) na primeira vez ou se o arquivo estiver corrompido. */
export function loadOrCreateVapidKeys(file: string): VapidKeys {
  try {
    if (existsSync(file)) {
      const raw = JSON.parse(readFileSync(file, "utf8"));
      const k = normalizeVapidKeys(raw);
      if (k) {
        if (k.privateKey !== raw.privateKey) writePrivateJson(file, k); // completada: grava já certa
        return k;
      }
    }
  } catch {
    // arquivo ilegível: gera de novo (as inscrições antigas param de funcionar e o iPad reinscreve)
  }
  const k = generateVapidKeys();
  writePrivateJson(file, k);
  return k;
}

function jwkPublic(pub: Buffer) {
  return { kty: "EC", crv: "P-256", x: b64u.enc(pub.subarray(1, 33)), y: b64u.enc(pub.subarray(33, 65)) };
}

/** Cabeçalho Authorization: `vapid t=<JWT ES256>, k=<chave pública>`. JWT válido por 12 h. */
export function vapidAuthorization(
  endpoint: string,
  keys: VapidKeys,
  subject = VAPID_SUBJECT,
  nowSec = Math.floor(Date.now() / 1000),
): string {
  const aud = new URL(endpoint).origin;
  const header = b64u.enc(Buffer.from(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = b64u.enc(Buffer.from(JSON.stringify({ aud, exp: nowSec + 12 * 3600, sub: subject })));
  const unsigned = `${header}.${claims}`;
  const key = createPrivateKey({
    key: { ...jwkPublic(b64u.dec(keys.publicKey)), d: keys.privateKey },
    format: "jwk",
  });
  const sig = sign("sha256", Buffer.from(unsigned), { key, dsaEncoding: "ieee-p1363" });
  return `vapid t=${unsigned}.${b64u.enc(sig)}, k=${keys.publicKey}`;
}

/** Confere a assinatura de um JWT VAPID (testes). */
export function verifyVapidJwt(jwt: string, publicKey: string): boolean {
  const [h, c, s] = jwt.split(".");
  if (!h || !c || !s) return false;
  const key = createPublicKey({ key: jwkPublic(b64u.dec(publicKey)), format: "jwk" });
  return verify("sha256", Buffer.from(`${h}.${c}`), { key, dsaEncoding: "ieee-p1363" }, b64u.dec(s));
}

// ---------------------------------------------------------------- inscrições

export interface PushSubscriptionJSON {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

/** Só serviços de push conhecidos: o Mac nunca vira "proxy" para um endereço qualquer. */
export function isAllowedPushEndpoint(endpoint: string): boolean {
  let u: URL;
  try {
    u = new URL(endpoint);
  } catch {
    return false;
  }
  if (u.protocol !== "https:" || u.username || u.password || u.port) return false;
  const h = u.hostname.toLowerCase();
  return (
    h === "web.push.apple.com" ||
    h.endsWith(".push.apple.com") ||
    h === "fcm.googleapis.com" ||
    h.endsWith(".push.services.mozilla.com") ||
    h.endsWith(".notify.windows.com")
  );
}

export function isValidSubscription(x: unknown): x is PushSubscriptionJSON {
  if (typeof x !== "object" || x === null) return false;
  const s = x as Record<string, unknown>;
  if (typeof s.endpoint !== "string" || s.endpoint.length > 2048 || !isAllowedPushEndpoint(s.endpoint)) return false;
  const keys = s.keys as Record<string, unknown> | undefined;
  if (typeof keys !== "object" || keys === null) return false;
  if (typeof keys.p256dh !== "string" || typeof keys.auth !== "string") return false;
  const p = b64u.dec(keys.p256dh);
  const a = b64u.dec(keys.auth);
  return p.length === 65 && p[0] === 0x04 && a.length === 16;
}

function writePrivateJson(file: string, data: unknown): void {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  // Grava num temporário e renomeia: nunca deixa o arquivo pela metade.
  const tmp = `${file}.tmp-${process.pid}-${randomBytes(4).toString("hex")}`;
  writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n", { mode: 0o600 });
  chmodSync(tmp, 0o600);
  renameSync(tmp, file);
}

/** Inscrições salvas (uma por aparelho), só as válidas. */
export function loadSubscriptions(file: string): PushSubscriptionJSON[] {
  try {
    if (!existsSync(file)) return [];
    const arr = JSON.parse(readFileSync(file, "utf8"));
    return Array.isArray(arr) ? arr.filter(isValidSubscription) : [];
  } catch {
    return [];
  }
}

/** Acrescenta/atualiza a inscrição (mesmo endpoint = mesmo aparelho). Guarda só as últimas 10. */
export function addSubscription(file: string, sub: PushSubscriptionJSON): number {
  const clean = { endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth } };
  const list = loadSubscriptions(file).filter((s) => s.endpoint !== clean.endpoint);
  list.push(clean);
  const kept = list.slice(-MAX_SUBSCRIPTIONS);
  writePrivateJson(file, kept);
  return kept.length;
}

/** Remove a inscrição deste aparelho. Devolve se havia. */
export function removeSubscription(file: string, endpoint: string): boolean {
  const list = loadSubscriptions(file);
  const kept = list.filter((s) => s.endpoint !== endpoint);
  if (kept.length === list.length) return false;
  writePrivateJson(file, kept);
  return true;
}

// ---------------------------------------------------------------- criptografia (RFC 8291 + 8188)

/** Cifra para UM aparelho (um registro aes128gcm). `asKeys`/`salt` só nos testes. */
export function encryptPayload(
  plaintext: Buffer,
  sub: PushSubscriptionJSON,
  opts: { asKeys?: ReturnType<typeof createECDH>; salt?: Buffer } = {},
): Buffer {
  const uaPublic = b64u.dec(sub.keys.p256dh);
  const authSecret = b64u.dec(sub.keys.auth);
  if (uaPublic.length !== 65 || uaPublic[0] !== 0x04) throw new Error("p256dh inválida");
  if (authSecret.length < 16) throw new Error("auth inválido");

  const as = opts.asKeys ?? createECDH("prime256v1");
  if (!opts.asKeys) as.generateKeys();
  const asPublic = as.getPublicKey();
  const shared = as.computeSecret(uaPublic);
  const salt = opts.salt ?? randomBytes(16);

  const keyInfo = Buffer.concat([Buffer.from("WebPush: info\0"), uaPublic, asPublic]);
  const ikm = Buffer.from(hkdfSync("sha256", shared, authSecret, keyInfo, 32));
  const cek = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16));
  const nonce = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12));

  const rs = 4096;
  if (plaintext.length + 1 + 16 > rs) throw new Error("mensagem grande demais");
  const cipher = createCipheriv("aes-128-gcm", cek, nonce);
  const body = Buffer.concat([
    cipher.update(Buffer.concat([plaintext, Buffer.from([0x02])])),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
  const header = Buffer.alloc(21);
  salt.copy(header, 0);
  header.writeUInt32BE(rs, 16);
  header.writeUInt8(asPublic.length, 20);
  return Buffer.concat([header, asPublic, body]);
}

/** Texto do push de teste (ao ligar o 🔔). */
export const WEBPUSH_TEST_TEXT = "Avisos ligados. Você vai receber quando o agy, o Claude ou o Codex terminar ou pedir aprovação.";

export function buildPushRequest(
  sub: PushSubscriptionJSON,
  kind: NotifyKind | "test",
  keys: VapidKeys,
  agent: NotifyAgent = "claude",
  mark = "",
): { url: string; headers: Record<string, string>; body: Buffer } {
  const { title, message: text } = kind === "test" ? { title: "termpad", message: WEBPUSH_TEST_TEXT } : notifyText(kind, agent);
  // A etiqueta agrupa no iPad: um aviso novo do mesmo tipo e da mesma IA substitui o anterior.
  const tag = kind === "test" || agent === "claude" ? `termpad-${kind}` : `termpad-${agent}-${kind}`;
  const payload = Buffer.from(JSON.stringify({ title: markedTitle(title, mark), body: text, tag }));
  return {
    url: sub.endpoint,
    headers: {
      Authorization: vapidAuthorization(sub.endpoint, keys),
      "Content-Encoding": "aes128gcm",
      "Content-Type": "application/octet-stream",
      TTL: "3600",
      Urgency: kind === "permission" ? "high" : "normal",
    },
    body: encryptPayload(payload, sub),
  };
}

/**
 * Manda para todos os aparelhos inscritos. Inscrição que o serviço diz não existir mais
 * (404/410: app removido, permissão desligada) sai da lista. Nunca lança.
 */
export async function sendWebPush(opts: {
  kind: NotifyKind | "test";
  agent?: NotifyAgent;
  mark?: string;
  keysFile: string;
  subscriptionsFile: string;
  /** Manda só para este aparelho (teste de um ícone). Ausente = todos. */
  only?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  onError?: (message: string) => void;
}): Promise<{ sent: number; removed: number; failed: number }> {
  const subs = loadSubscriptions(opts.subscriptionsFile).filter((s) => opts.only === undefined || s.endpoint === opts.only);
  const result = { sent: 0, removed: 0, failed: 0 };
  if (subs.length === 0) return result;
  let keys: VapidKeys;
  try {
    keys = loadOrCreateVapidKeys(opts.keysFile);
  } catch {
    opts.onError?.("não foi possível preparar as chaves de aviso.");
    result.failed += subs.length;
    return result;
  }
  const fetchImpl = opts.fetchImpl ?? fetch;
  const gone: string[] = [];
  await Promise.all(
    subs.map(async (sub) => {
      const host = new URL(sub.endpoint).hostname;
      try {
        const r = buildPushRequest(sub, opts.kind, keys, opts.agent, opts.mark);
        const res = await fetchImpl(r.url, {
          method: "POST",
          headers: r.headers,
          body: new Uint8Array(r.body),
          signal: AbortSignal.timeout(opts.timeoutMs ?? 10_000),
        });
        if (res.ok) result.sent++;
        else if (res.status === 404 || res.status === 410) gone.push(sub.endpoint);
        else {
          result.failed++;
          opts.onError?.(`${host} recusou o aviso (HTTP ${res.status}).`);
        }
      } catch {
        result.failed++;
        opts.onError?.(`não foi possível falar com ${host}.`);
      }
    }),
  );
  for (const endpoint of gone) {
    try {
      if (removeSubscription(opts.subscriptionsFile, endpoint)) result.removed++;
    } catch { /* não deu para salvar a lista agora: tenta de novo no próximo aviso */ }
  }
  return result;
}
