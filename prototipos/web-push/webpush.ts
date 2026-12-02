/**
 * PROTÓTIPO — notificações Web Push no iPad sem app de terceiros (sem ntfy).
 *
 * Roda SEPARADO do termpad (outra pasta, outra porta, outros arquivos de estado). Serve para
 * provar, no iPad de verdade, que o Mac consegue mandar notificação direto para o serviço de
 * push da Apple, com o PWA na Tela de Início e o iPad bloqueado.
 *
 * Uso (no Mac, numa pasta qualquer fora do termpad):
 *   node webpush.ts serve                 sobe a página de teste em 127.0.0.1:7700
 *   node webpush.ts send [stop|permission|waiting]   manda uma notificação para os iPads inscritos
 *   node webpush.ts status                mostra quantos aparelhos estão inscritos
 *   node webpush.ts reset                 apaga chaves e inscrições do protótipo
 *
 * Estado em ~/.termpad-webpush-prototipo/ (0700/0600): chaves VAPID, código de pareamento e
 * inscrições. Nada disso fica no termpad.
 *
 * Como funciona (padrões abertos, sem dependências):
 *   - VAPID (RFC 8292): o Mac se identifica para a Apple com um JWT assinado (ES256).
 *   - Criptografia aes128gcm (RFC 8291/8188): a mensagem vai cifrada de ponta a ponta; o
 *     serviço da Apple só repassa bytes que não consegue ler.
 */
import {
  createECDH,
  createPrivateKey,
  createPublicKey,
  createCipheriv,
  hkdfSync,
  randomBytes,
  sign,
  timingSafeEqual,
  verify,
  createHash,
} from "node:crypto";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// ---------------------------------------------------------------- utilidades

export const b64u = {
  enc: (b: Buffer | Uint8Array) => Buffer.from(b).toString("base64url"),
  dec: (s: string) => Buffer.from(s, "base64url"),
};

// ---------------------------------------------------------------- VAPID (RFC 8292)

export interface VapidKeys {
  /** Chave pública P-256 não comprimida (65 bytes), base64url — vai para o navegador. */
  publicKey: string;
  /** Chave privada P-256 (32 bytes), base64url. */
  privateKey: string;
}

export function generateVapidKeys(): VapidKeys {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  return { publicKey: b64u.enc(ecdh.getPublicKey()), privateKey: b64u.enc(ecdh.getPrivateKey()) };
}

/** Converte o par cru (65 + 32 bytes) em KeyObject para assinar com ES256. */
function vapidPrivateKeyObject(keys: VapidKeys) {
  const pub = b64u.dec(keys.publicKey);
  return createPrivateKey({
    key: {
      kty: "EC",
      crv: "P-256",
      x: b64u.enc(pub.subarray(1, 33)),
      y: b64u.enc(pub.subarray(33, 65)),
      d: keys.privateKey,
    },
    format: "jwk",
  });
}

/** Cabeçalho Authorization do VAPID: `vapid t=<JWT ES256>, k=<chave pública>`. */
export function vapidAuthorization(
  endpoint: string,
  keys: VapidKeys,
  subject: string,
  nowSec = Math.floor(Date.now() / 1000),
): string {
  const aud = new URL(endpoint).origin;
  const header = b64u.enc(Buffer.from(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  // Validade de 12 h (o máximo aceito é 24 h).
  const claims = b64u.enc(Buffer.from(JSON.stringify({ aud, exp: nowSec + 12 * 3600, sub: subject })));
  const unsigned = `${header}.${claims}`;
  const sig = sign("sha256", Buffer.from(unsigned), { key: vapidPrivateKeyObject(keys), dsaEncoding: "ieee-p1363" });
  return `vapid t=${unsigned}.${b64u.enc(sig)}, k=${keys.publicKey}`;
}

/** Confere a assinatura de um JWT VAPID (usado nos testes). */
export function verifyVapidJwt(jwt: string, publicKeyB64u: string): boolean {
  const [h, c, s] = jwt.split(".");
  if (!h || !c || !s) return false;
  const pub = b64u.dec(publicKeyB64u);
  const key = createPublicKey({
    key: { kty: "EC", crv: "P-256", x: b64u.enc(pub.subarray(1, 33)), y: b64u.enc(pub.subarray(33, 65)) },
    format: "jwk",
  });
  return verify("sha256", Buffer.from(`${h}.${c}`), { key, dsaEncoding: "ieee-p1363" }, b64u.dec(s));
}

// ---------------------------------------------------------------- criptografia (RFC 8291 + 8188)

export interface PushSubscriptionJSON {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

/**
 * Cifra a mensagem para UM navegador (aes128gcm, um único registro).
 * `asKeys`/`salt` só são passados nos testes; em uso real são aleatórios a cada envio.
 */
export function encryptPayload(
  plaintext: Buffer,
  sub: PushSubscriptionJSON,
  opts: { asKeys?: ReturnType<typeof createECDH>; salt?: Buffer } = {},
): Buffer {
  const uaPublic = b64u.dec(sub.keys.p256dh); // 65 bytes do navegador
  const authSecret = b64u.dec(sub.keys.auth); // 16 bytes
  if (uaPublic.length !== 65 || uaPublic[0] !== 0x04) throw new Error("p256dh inválida");
  if (authSecret.length < 16) throw new Error("auth inválido");

  const as = opts.asKeys ?? createECDH("prime256v1");
  if (!opts.asKeys) as.generateKeys();
  const asPublic = as.getPublicKey(); // 65 bytes, efêmera
  const shared = as.computeSecret(uaPublic);
  const salt = opts.salt ?? randomBytes(16);

  // RFC 8291 §3.4: IKM = HKDF(auth_secret, ecdh_secret, "WebPush: info\0" || ua_public || as_public, 32)
  const keyInfo = Buffer.concat([Buffer.from("WebPush: info\0"), uaPublic, asPublic]);
  const ikm = Buffer.from(hkdfSync("sha256", shared, authSecret, keyInfo, 32));
  // RFC 8188: CEK e NONCE derivados com o salt.
  const cek = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16));
  const nonce = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12));

  const rs = 4096;
  // Um registro só: texto + delimitador 0x02 (último registro). Cabe folgado em 4096.
  if (plaintext.length + 1 + 16 > rs) throw new Error("mensagem grande demais para um registro");
  const cipher = createCipheriv("aes-128-gcm", cek, nonce);
  const body = Buffer.concat([cipher.update(Buffer.concat([plaintext, Buffer.from([0x02])])), cipher.final(), cipher.getAuthTag()]);

  const header = Buffer.alloc(16 + 4 + 1);
  salt.copy(header, 0);
  header.writeUInt32BE(rs, 16);
  header.writeUInt8(asPublic.length, 20);
  return Buffer.concat([header, asPublic, body]);
}

/** Só endpoints de serviços de push conhecidos (o Mac nunca vira "proxy" para outro lugar). */
export function isAllowedPushEndpoint(endpoint: string): boolean {
  let u: URL;
  try {
    u = new URL(endpoint);
  } catch {
    return false;
  }
  if (u.protocol !== "https:") return false;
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
  const s = x as Record<string, any>;
  if (typeof s.endpoint !== "string" || s.endpoint.length > 2048 || !isAllowedPushEndpoint(s.endpoint)) return false;
  if (typeof s.keys !== "object" || s.keys === null) return false;
  if (typeof s.keys.p256dh !== "string" || typeof s.keys.auth !== "string") return false;
  try {
    const p = b64u.dec(s.keys.p256dh);
    const a = b64u.dec(s.keys.auth);
    return p.length === 65 && p[0] === 0x04 && a.length === 16;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------- mensagens (mesmos textos fixos do termpad)

export const TEXTS = {
  stop: "Claude terminou uma tarefa.",
  permission: "Claude precisa da sua aprovação.",
  waiting: "Claude está esperando você.",
  test: "Teste do protótipo: notificação direto do Mac, sem ntfy.",
} as const;
export type Kind = keyof typeof TEXTS;

export function buildPushRequest(
  sub: PushSubscriptionJSON,
  kind: Kind,
  keys: VapidKeys,
  subject: string,
): { url: string; headers: Record<string, string>; body: Buffer } {
  const payload = Buffer.from(JSON.stringify({ title: "termpad", body: TEXTS[kind], tag: `termpad-${kind}` }));
  return {
    url: sub.endpoint,
    headers: {
      Authorization: vapidAuthorization(sub.endpoint, keys, subject),
      "Content-Encoding": "aes128gcm",
      "Content-Type": "application/octet-stream",
      TTL: "3600",
      Urgency: kind === "permission" ? "high" : "normal",
    },
    body: encryptPayload(payload, sub),
  };
}

// ---------------------------------------------------------------- estado em disco

const STATE_DIR = join(homedir(), ".termpad-webpush-prototipo");
const KEYS_FILE = join(STATE_DIR, "vapid.json");
const SUBS_FILE = join(STATE_DIR, "inscricoes.json");
const CODE_FILE = join(STATE_DIR, "codigo.txt");
/** "sub" do VAPID: um contato do remetente. Usamos o endereço público do projeto (nada pessoal). */
const VAPID_SUBJECT = "https://github.com/Seraphim82/termpad";
const PORT = Number(process.env.WEBPUSH_PORT) || 7700;

function ensureDir() {
  mkdirSync(STATE_DIR, { recursive: true, mode: 0o700 });
  chmodSync(STATE_DIR, 0o700);
}
function writePrivate(file: string, content: string) {
  ensureDir();
  writeFileSync(file, content, { mode: 0o600 });
  chmodSync(file, 0o600);
}
function loadKeys(): VapidKeys {
  if (existsSync(KEYS_FILE)) return JSON.parse(readFileSync(KEYS_FILE, "utf8"));
  const k = generateVapidKeys();
  writePrivate(KEYS_FILE, JSON.stringify(k));
  return k;
}
function loadCode(): string {
  if (existsSync(CODE_FILE)) return readFileSync(CODE_FILE, "utf8").trim();
  // Código curto e fácil de digitar no iPad (6 dígitos), só para o pareamento do protótipo.
  const c = String(randomBytes(4).readUInt32BE(0) % 1_000_000).padStart(6, "0");
  writePrivate(CODE_FILE, c);
  return c;
}
function loadSubs(): PushSubscriptionJSON[] {
  if (!existsSync(SUBS_FILE)) return [];
  try {
    const arr = JSON.parse(readFileSync(SUBS_FILE, "utf8"));
    return Array.isArray(arr) ? arr.filter(isValidSubscription) : [];
  } catch {
    return [];
  }
}
function saveSubs(subs: PushSubscriptionJSON[]) {
  writePrivate(SUBS_FILE, JSON.stringify(subs, null, 2));
}

// ---------------------------------------------------------------- página de teste (PWA)

const PAGE = `<!doctype html>
<html lang="pt-BR"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="push teste">
<link rel="manifest" href="/manifest.webmanifest">
<title>termpad · teste de push</title>
<style>
  body { font: 17px -apple-system, system-ui, sans-serif; background:#000; color:#eee; margin:0; padding:24px; max-width:560px; }
  h1 { font-size:22px; } p { color:#aaa; line-height:1.45; }
  button, input { font: 17px -apple-system, system-ui; height:46px; border-radius:10px; border:1px solid #333; padding:0 14px; }
  button { background:#2f6fed; color:#fff; border-color:#2f6fed; width:100%; margin-top:12px; }
  input { background:#111; color:#fff; width:100%; box-sizing:border-box; letter-spacing:4px; text-align:center; }
  #st { margin-top:18px; padding:12px; border-radius:10px; background:#111; white-space:pre-wrap; }
  .warn { color:#ffb84d; }
</style></head>
<body>
<h1>Teste de notificações (protótipo)</h1>
<div id="install" hidden>
  <p class="warn">Para receber notificações, abra esta página pelo ícone da <b>Tela de Início</b>:</p>
  <p>1. Toque em <b>Compartilhar</b> (quadrado com seta).<br>2. <b>Adicionar à Tela de Início</b>.<br>3. Abra pelo ícone <b>push teste</b>.</p>
</div>
<div id="app" hidden>
  <p>Digite o código de 6 dígitos que aparece no Terminal do Mac e toque em Ativar.</p>
  <input id="code" inputmode="numeric" maxlength="6" autocomplete="off" placeholder="000000">
  <button id="go" type="button">Ativar notificações</button>
</div>
<div id="st"></div>
<script src="/app.js"></script>
</body></html>`;

const APP_JS = `
const st = document.getElementById("st");
const say = (t) => { st.textContent = t; };
const standalone = navigator.standalone === true || matchMedia("(display-mode: standalone)").matches;
document.getElementById(standalone ? "app" : "install").hidden = false;
if (!("serviceWorker" in navigator) || !("PushManager" in window)) {
  say(standalone ? "Este iPad não suporta Web Push (precisa iPadOS 16.4 ou mais novo)." : "Abra pelo ícone da Tela de Início.");
} else {
  navigator.serviceWorker.register("/sw.js").catch((e) => say("Falha ao registrar: " + e.message));
}
function b64uToBytes(s) {
  const b = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
}
document.getElementById("go")?.addEventListener("click", async () => {
  try {
    const code = document.getElementById("code").value.trim();
    if (!/^\\d{6}$/.test(code)) return say("Digite os 6 dígitos do Terminal.");
    const perm = await Notification.requestPermission();
    if (perm !== "granted") return say("Permissão negada. Ative em Ajustes › Notificações › push teste.");
    const reg = await navigator.serviceWorker.ready;
    const key = await (await fetch("/vapid-public-key")).text();
    const sub = (await reg.pushManager.getSubscription()) ||
      (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64uToBytes(key) }));
    const res = await fetch("/subscribe", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Codigo": code },
      body: JSON.stringify(sub),
    });
    if (res.status === 201) say("✅ Inscrito! Agora bloqueie o iPad e rode no Mac:\\n\\nnode webpush.ts send");
    else if (res.status === 401) say("Código errado. Confira o Terminal do Mac.");
    else say("O Mac recusou a inscrição (" + res.status + ").");
  } catch (e) {
    say("Erro: " + (e && e.message ? e.message : e));
  }
});
`;

const SW_JS = `
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("push", (event) => {
  let data = { title: "termpad", body: "Novo aviso", tag: "termpad" };
  try { if (event.data) data = event.data.json(); } catch {}
  event.waitUntil(self.registration.showNotification(String(data.title).slice(0, 60), {
    body: String(data.body).slice(0, 160),
    tag: String(data.tag).slice(0, 40),
  }));
});
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(self.clients.openWindow("/"));
});
`;

const MANIFEST = JSON.stringify({
  name: "termpad push teste",
  short_name: "push teste",
  display: "standalone",
  start_url: "/",
  background_color: "#000000",
  theme_color: "#000000",
});

const HEADERS = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "DENY",
  "Content-Security-Policy": "default-src 'self'; style-src 'self' 'unsafe-inline'",
};

function readBody(req: IncomingMessage, max = 4096): Promise<string | null> {
  return new Promise((resolve) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > max) {
        resolve(null);
        req.destroy();
      } else chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", () => resolve(null));
  });
}

function sameSecret(a: string, b: string): boolean {
  const ha = createHash("sha256").update(a).digest();
  const hb = createHash("sha256").update(b).digest();
  return timingSafeEqual(ha, hb);
}

function serve() {
  const keys = loadKeys();
  const code = loadCode();
  let failures = 0;
  const srv = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const path = new URL(req.url ?? "/", "http://x").pathname;
    const send = (status: number, type: string, body: string) =>
      res.writeHead(status, { ...HEADERS, "Content-Type": type }).end(body);
    if (req.method === "GET" && path === "/") return send(200, "text/html; charset=utf-8", PAGE);
    if (req.method === "GET" && path === "/app.js") return send(200, "text/javascript; charset=utf-8", APP_JS);
    if (req.method === "GET" && path === "/sw.js") return send(200, "text/javascript; charset=utf-8", SW_JS);
    if (req.method === "GET" && path === "/manifest.webmanifest") return send(200, "application/manifest+json", MANIFEST);
    if (req.method === "GET" && path === "/vapid-public-key") return send(200, "text/plain", keys.publicKey);
    if (req.method === "POST" && path === "/subscribe") {
      if (failures >= 10) return send(429, "text/plain", "muitas tentativas; reinicie o protótipo");
      if (!sameSecret(String(req.headers["x-codigo"] ?? ""), code)) {
        failures++;
        return send(401, "text/plain", "código errado");
      }
      const raw = await readBody(req);
      let sub: unknown;
      try {
        sub = raw ? JSON.parse(raw) : null;
      } catch {
        sub = null;
      }
      if (!isValidSubscription(sub)) return send(400, "text/plain", "inscrição inválida");
      const subs = loadSubs().filter((s) => s.endpoint !== sub.endpoint);
      subs.push({ endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth } });
      saveSubs(subs.slice(-10));
      console.log(`✅ iPad inscrito (${new URL(sub.endpoint).hostname}). Total: ${Math.min(subs.length, 10)}`);
      return send(201, "text/plain", "ok");
    }
    send(404, "text/plain", "não encontrado");
  });
  srv.listen(PORT, "127.0.0.1", () => {
    console.log(`Protótipo rodando em 127.0.0.1:${PORT} (só neste Mac).\n`);
    const ts = findTailscale();
    const dns = ts ? tailscaleDnsName(ts) : null;
    console.log("1) Publique a página na sua tailnet com HTTPS (outra porta, não mexe no termpad):\n");
    console.log(`   ${ts ? shq(ts) : "tailscale"} serve --bg --https=8443 http://127.0.0.1:${PORT}\n`);
    console.log(`2) No iPad, abra no Safari:  ${dns ? `https://${dns}:8443/` : "https://<seu-mac>.<tailnet>.ts.net:8443/"}`);
    console.log("   e adicione à Tela de Início (Compartilhar › Adicionar à Tela de Início).\n");
    console.log(`3) Abra pelo ícone "push teste" e digite o código:   ${code}\n`);
    console.log("4) Em outra janela do Terminal (na mesma pasta), dispare:  node webpush.ts send\n");
    console.log("Ctrl+C para parar.");
  });
}

function shq(s: string) {
  return /^[A-Za-z0-9_./-]+$/.test(s) ? s : `'${s.replaceAll("'", "'\\''")}'`;
}
function findTailscale(): string | null {
  for (const p of [
    "/opt/homebrew/bin/tailscale",
    "/usr/local/bin/tailscale",
    "/Applications/Tailscale.app/Contents/MacOS/Tailscale",
    "/usr/bin/tailscale",
  ]) {
    if (existsSync(p)) return p;
  }
  return null;
}
function tailscaleDnsName(cli: string): string | null {
  try {
    const j = JSON.parse(execFileSync(cli, ["status", "--json"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 3000 }));
    const n = String(j?.Self?.DNSName ?? "").replace(/\.+$/, "").toLowerCase();
    return n.endsWith(".ts.net") ? n : null;
  } catch {
    return null;
  }
}

async function sendAll(kind: Kind) {
  const keys = loadKeys();
  const subs = loadSubs();
  if (subs.length === 0) {
    console.error("Nenhum iPad inscrito ainda. Rode `node webpush.ts serve` e ative na página.");
    process.exit(1);
  }
  const keep: PushSubscriptionJSON[] = [];
  for (const sub of subs) {
    const host = new URL(sub.endpoint).hostname;
    const r = buildPushRequest(sub, kind, keys, VAPID_SUBJECT);
    try {
      const res = await fetch(r.url, { method: "POST", headers: r.headers, body: r.body, signal: AbortSignal.timeout(10_000) });
      if (res.status === 201 || res.ok) {
        console.log(`📨 Enviado para ${host} (HTTP ${res.status}).`);
        keep.push(sub);
      } else if (res.status === 404 || res.status === 410) {
        console.log(`🗑️  ${host}: inscrição expirada (HTTP ${res.status}); removida. Ative de novo no iPad.`);
      } else {
        const why = (await res.text()).slice(0, 200).replace(/\s+/g, " ");
        console.log(`⚠️  ${host} recusou (HTTP ${res.status}): ${why}`);
        keep.push(sub);
      }
    } catch (e) {
      console.log(`⚠️  Não consegui falar com ${host}: ${(e as Error).message}`);
      keep.push(sub);
    }
  }
  saveSubs(keep);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [cmd, arg] = process.argv.slice(2);
  if (cmd === "serve") serve();
  else if (cmd === "send") {
    const kind = (arg ?? "test") as Kind;
    if (!(kind in TEXTS)) {
      console.error(`Tipo desconhecido. Use: ${Object.keys(TEXTS).join(" | ")}`);
      process.exit(1);
    }
    await sendAll(kind);
  } else if (cmd === "status") {
    const subs = loadSubs();
    console.log(`${subs.length} aparelho(s) inscrito(s)${subs.length ? `: ${subs.map((s) => new URL(s.endpoint).hostname).join(", ")}` : ""}.`);
  } else if (cmd === "reset") {
    rmSync(STATE_DIR, { recursive: true, force: true });
    console.log("Estado do protótipo apagado (chaves, código e inscrições).");
  } else {
    console.error("Uso: node webpush.ts <serve|send [stop|permission|waiting|test]|status|reset>");
    process.exit(1);
  }
}
