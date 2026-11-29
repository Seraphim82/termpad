/**
 * Utilitários puros de rede (detecção de Tailscale CGNAT 100.64.0.0/10).
 */

/**
 * Retorna true apenas para endereços IPv4 na faixa CGNAT do Tailscale (100.64.0.0/10,
 * ou seja, 100.64.0.0 até 100.127.255.255). Evita falso positivo em IPs públicos 100.x.
 */
export function isTailscaleIp(ip: string): boolean {
  const parts = ip.split(".");
  if (parts.length !== 4) return false;
  const nums: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return false;
    if (part.length > 1 && part.startsWith("0")) return false;
    const n = Number(part);
    if (n < 0 || n > 255) return false;
    nums.push(n);
  }
  return nums[0] === 100 && nums[1] >= 64 && nums[1] <= 127;
}

/** Retorna o primeiro IP Tailscale encontrado na lista, ou null. */
export function findTailscaleIp(addresses: string[]): string | null {
  return addresses.find(isTailscaleIp) ?? null;
}
