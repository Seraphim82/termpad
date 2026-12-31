/**
 * Autenticação por token.
 *
 * Quem tem o token tem um shell no seu Mac, então ele é longo (192 bits),
 * fica num arquivo só seu (permissão 0600) e é comparado em tempo constante.
 */
import { randomBytes, timingSafeEqual, createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync, chmodSync } from "node:fs";
import { dirname } from "node:path";

/** Gera um token aleatório seguro para URL. */
export function generateToken(): string {
  return randomBytes(24).toString("base64url");
}

/**
 * Lê o token salvo em `file`; se não existir, cria um novo.
 * O mesmo token sobrevive a reinícios do servidor (o iPad não precisa reconfigurar).
 */
export function loadOrCreateToken(file: string): string {
  if (existsSync(file)) {
    const saved = readFileSync(file, "utf8").trim();
    if (saved.length >= 16) {
      // Reaperta a permissão a cada ligada: se o arquivo acabou legível por outra conta
      // (cópia, backup, criação por outra ferramenta), volta a 0600 em vez de confiar no passado.
      try {
        chmodSync(file, 0o600);
      } catch {
        // sem dono do arquivo não dá para apertar; o token ainda vale, seguimos
      }
      return saved;
    }
  }
  return rotateToken(file);
}

/**
 * Gera um novo token (192 bits) e sobrescreve `file` com permissão 0600,
 * invalidando imediatamente o token anterior após reinício do servidor.
 */
export function rotateToken(file: string): string {
  const token = generateToken();
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  writeFileSync(file, token + "\n", { mode: 0o600 });
  chmodSync(file, 0o600);
  return token;
}

/** Compara o token recebido com o esperado sem vazar informação por tempo. */
export function verifyToken(received: string | null | undefined, expected: string): boolean {
  if (!received) return false;
  // Hash dos dois lados: mesmo tamanho sempre, então timingSafeEqual nunca lança.
  const a = createHash("sha256").update(received).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}
