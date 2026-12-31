/**
 * Código de pareamento de uso único (vale 3 minutos e um aparelho).
 *
 * O QR Code passa a levar este código (`#p=...`) em vez do token permanente (`#t=...`).
 * O iPad troca o código pelo token em `POST /api/pair`. Se alguém fotografar ou printar o QR
 * depois, ele não serve para nada: já foi usado ou expirou.
 *
 * Só o hash SHA-256 do código fica em disco (~/.termpad/pairing.json, 0600), para o
 * `npm run qr` (outro processo) e o servidor compartilharem o mesmo código. Há um código
 * ativo por vez: gerar outro invalida o anterior.
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export const PAIRING_TTL_MS = 3 * 60_000;
const CODE_RE = /^[A-Za-z0-9_-]{22}$/;

/** Onde fica o código ativo (ao lado do token). */
export function pairingFileFor(tokenFile: string): string {
  return join(dirname(tokenFile), "pairing.json");
}

const sha256 = (s: string) => createHash("sha256").update(s).digest();

/** Gera um código novo (128 bits, base64url) e invalida o anterior. */
export function createPairingCode(file: string, now = Date.now()): { code: string; expiresAt: number } {
  const code = randomBytes(16).toString("base64url");
  const expiresAt = now + PAIRING_TTL_MS;
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.tmp-${process.pid}-${randomBytes(4).toString("hex")}`;
  writeFileSync(tmp, JSON.stringify({ hash: sha256(code).toString("hex"), expiresAt }) + "\n", { mode: 0o600 });
  chmodSync(tmp, 0o600);
  renameSync(tmp, file);
  return { code, expiresAt };
}

function readPairing(file: string): { hash: Buffer; expiresAt: number } | null {
  try {
    if (!existsSync(file)) return null;
    const d = JSON.parse(readFileSync(file, "utf8")) as { hash?: unknown; expiresAt?: unknown };
    if (typeof d.hash !== "string" || !/^[0-9a-f]{64}$/.test(d.hash) || typeof d.expiresAt !== "number") return null;
    return { hash: Buffer.from(d.hash, "hex"), expiresAt: d.expiresAt };
  } catch {
    return null;
  }
}

function remove(file: string): void {
  try {
    unlinkSync(file);
  } catch {
    // já não existia (outro pedido usou ao mesmo tempo)
  }
}

/**
 * Consome o código de forma atômica: renomeia o arquivo e só então diz que conseguiu.
 * renameSync é atômico, então de dois pedidos simultâneos com o código certo só um vence
 * (o outro pega ENOENT e falha). E se a remoção não der (arquivo ou pasta sem permissão de
 * escrita), retorna false em vez de true — FECHA fechado, nunca deixa o mesmo código valer
 * duas vezes por um erro ao apagar.
 */
function consume(file: string): boolean {
  const used = `${file}.used-${process.pid}-${randomBytes(4).toString("hex")}`;
  try {
    renameSync(file, used);
  } catch {
    return false; // outro pedido já consumiu, ou não dá para remover: nega
  }
  try {
    unlinkSync(used);
  } catch {
    // o código já não vale (saiu do lugar); limpar o resto é só arrumação
  }
  return true;
}

/**
 * Troca o código pelo acesso. true = código certo, dentro do prazo, e agora consumido.
 * Código errado NÃO apaga o ativo (senão qualquer um derrubaria o pareamento de quem está
 * escaneando); o limite de tentativas fica com quem chama (AuthRateLimiter do servidor).
 */
export function redeemPairingCode(file: string, code: unknown, now = Date.now()): boolean {
  if (typeof code !== "string" || !CODE_RE.test(code)) return false;
  const active = readPairing(file);
  if (!active) return false;
  if (now > active.expiresAt) {
    remove(file);
    return false;
  }
  if (!timingSafeEqual(sha256(code), active.hash)) return false;
  // Consome de forma atômica: só responde sucesso se o código saiu mesmo do lugar.
  return consume(file);
}
