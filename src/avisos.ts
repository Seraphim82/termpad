/**
 * Ícone "TP Avisos": uma tela só de avisos, sem terminal.
 *
 * O ícone não recebe o token do termpad. Ele troca um código de uso único (avisos-pairing.json, separado do
 * código do QR) por uma chave própria, que só abre /api/avisos/*. Quem pegar essa chave não chega ao terminal,
 * aos arquivos nem ao git.
 *
 * ~/.termpad/avisos.json (0600) guarda, por ícone, o hash da chave e o endereço de push dele. A chave em si
 * nunca vai para o disco daqui, e a inscrição completa fica em push-subscriptions.json, como as outras. Só a de um
 * ícone desligado pelo 🔔 do app espera aqui (`paused`), para o próprio 🔔 poder religar.
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createPairingCode, redeemPairingCode } from "./pairing.ts";
import type { PushChannels } from "./push-channels.ts";

/** Ícones com acesso ao mesmo tempo (iPad, iPhone, recriados). O mais antigo sai. */
export const MAX_ICONS = 5;
/** Este computador na lista de sistemas. */
export const HERE = "aqui";

interface Icon {
  keyHash: string;
  /** Endereço de push deste ícone para este computador; null = avisos desligados. */
  endpoint: string | null;
  /** Inscrição guardada ao desligar pelo 🔔 do app. O ícone continua inscrito no aparelho. */
  paused?: unknown;
}

export interface AvisosSystem {
  id: string;
  name: string;
  vapidPublicKey: string;
  on: boolean;
}

/** Um ícone, como o 🔔 do app o vê: nunca a chave nem o endereço de push. */
export interface IconState {
  id: string;
  on: boolean;
}

export type AvisosResult = { ok: true } | { ok: false; error: "unknown_system" | "invalid_subscription" | "off" | "failed" };

export interface Avisos {
  /** Código de uso único para criar o ícone (3 minutos). */
  newCode(): { code: string; expiresAt: number };
  /** Troca o código pela chave limitada. null = código errado, usado ou vencido. */
  redeem(code: unknown): string | null;
  /** Identifica o ícone pela chave. null = chave desconhecida. */
  icon(key: string): string | null;
  systems(icon: string): AvisosSystem[];
  turnOn(icon: string, system: unknown, subscription: unknown): AvisosResult;
  turnOff(icon: string, system: unknown): AvisosResult;
  test(icon: string, system: unknown): Promise<AvisosResult>;
  /** Para o 🔔 do app (que usa o token do termpad): os ícones deste computador, do mais novo ao mais antigo. */
  icons(): IconState[];
  /** Ícone pelo identificador curto de `icons()`. null = não existe mais. */
  iconById(id: unknown): string | null;
  /** Desliga pelo 🔔 do app: guarda a inscrição para `resume`. */
  pause(icon: string): void;
  /** Religa o que `pause` desligou e manda um aviso de teste. "off" = não dá mais: só abrindo o TP Avisos. */
  resume(icon: string): Promise<AvisosResult>;
  /** Ids curtos dos ícones que `resume` pode religar. */
  pausedIcons(): string[];
  /** Quantos aparelhos recebem por fora do TP Avisos: o ícone antigo, que abre o terminal e avisa. */
  oldIcons(): number;
  /** Desliga esses. Devolve quantos saíram. */
  turnOffOld(): number;
}

/**
 * O ícone é aberto pelo endereço de um computador e fala direto com os outros. Só vale página HTTPS de um
 * computador do Tailscale; o acesso continua dependendo da chave limitada (não há cookie).
 */
export function isAvisosOrigin(origin: unknown): origin is string {
  if (typeof origin !== "string") return false;
  try {
    const u = new URL(origin);
    return u.protocol === "https:" && u.origin === origin && u.hostname.endsWith(".ts.net");
  } catch {
    return false;
  }
}

const KEY_RE = /^[A-Za-z0-9_-]{43}$/;
/** Identificador curto do ícone para a página: pedaço do hash, que não serve de chave. */
const publicId = (icon: Icon) => icon.keyHash.slice(0, 16);
const hashOf = (key: string) => createHash("sha256").update(key).digest("hex");

function load(file: string): Icon[] {
  try {
    const d = JSON.parse(readFileSync(file, "utf8")) as { icons?: unknown };
    if (!Array.isArray(d.icons)) return [];
    return d.icons.flatMap((i: Partial<Icon> | null) =>
      typeof i?.keyHash === "string" && /^[0-9a-f]{64}$/.test(i.keyHash)
        ? [{ keyHash: i.keyHash, endpoint: typeof i.endpoint === "string" ? i.endpoint : null, ...(i.paused ? { paused: i.paused } : {}) }]
        : [],
    );
  } catch {
    return [];
  }
}

function save(file: string, icons: Icon[]): void {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.tmp-${process.pid}-${randomBytes(4).toString("hex")}`;
  writeFileSync(tmp, JSON.stringify({ icons }, null, 2) + "\n", { mode: 0o600 });
  chmodSync(tmp, 0o600);
  renameSync(tmp, file);
}

export function createAvisos(opts: { stateDir: string; name: string; channels: PushChannels }): Avisos {
  const file = join(opts.stateDir, "avisos.json");
  const pairingFile = join(opts.stateDir, "avisos-pairing.json");
  const { channels } = opts;
  const find = (id: string) => load(file).find((i) => i.keyHash === id);
  const setEndpoint = (id: string, endpoint: string | null, paused?: unknown) =>
    save(file, load(file).map((i) => (i.keyHash === id ? { keyHash: id, endpoint, ...(paused ? { paused } : {}) } : i)));

  // A Apple pode ter dito que o endereço morreu (404/410): aí ele já saiu da lista de envio.
  const isOn = (endpoint: string | null) => endpoint !== null && channels.isSubscribed(endpoint);

  const old = () => {
    const mine = new Set(load(file).map((i) => i.endpoint));
    return channels.endpoints().filter((e) => !mine.has(e));
  };

  return {
    newCode: () => createPairingCode(pairingFile),
    redeem(code) {
      if (!redeemPairingCode(pairingFile, code)) return null;
      const key = randomBytes(32).toString("base64url");
      const icons = [...load(file), { keyHash: hashOf(key), endpoint: null }];
      // O ícone que sai da lista não teria mais como se desligar: para de receber junto.
      for (const old of icons.slice(0, -MAX_ICONS)) if (old.endpoint) channels.unsubscribe(old.endpoint);
      save(file, icons.slice(-MAX_ICONS));
      return key;
    },
    icon(key) {
      if (!KEY_RE.test(key)) return null;
      const got = Buffer.from(hashOf(key), "hex");
      let found: string | null = null;
      for (const i of load(file)) if (timingSafeEqual(got, Buffer.from(i.keyHash, "hex"))) found = i.keyHash;
      return found;
    },
    systems(id) {
      return [
        {
          id: HERE,
          name: opts.name,
          vapidPublicKey: channels.config().vapidPublicKey,
          on: isOn(find(id)?.endpoint ?? null),
        },
      ];
    },
    turnOn(id, system, subscription) {
      if (system !== HERE) return { ok: false, error: "unknown_system" };
      if (!channels.subscribe(subscription).ok) return { ok: false, error: "invalid_subscription" };
      const endpoint = (subscription as { endpoint: string }).endpoint;
      const before = find(id)?.endpoint;
      if (before && before !== endpoint) channels.unsubscribe(before);
      setEndpoint(id, endpoint);
      return { ok: true };
    },
    turnOff(id, system) {
      if (system !== HERE) return { ok: false, error: "unknown_system" };
      const endpoint = find(id)?.endpoint;
      if (endpoint) channels.unsubscribe(endpoint);
      setEndpoint(id, null);
      return { ok: true };
    },
    async test(id, system) {
      if (system !== HERE) return { ok: false, error: "unknown_system" };
      const endpoint = find(id)?.endpoint;
      if (!endpoint || !channels.isSubscribed(endpoint)) return { ok: false, error: "off" };
      return (await channels.testDevice(endpoint)) ? { ok: true } : { ok: false, error: "failed" };
    },
    icons: () => load(file).map((i) => ({ id: publicId(i), on: isOn(i.endpoint) })).reverse(),
    iconById: (id) => load(file).find((i) => publicId(i) === id)?.keyHash ?? null,
    pause(id) {
      const { endpoint = null, paused } = find(id) ?? {};
      const sub = endpoint === null ? paused : channels.subscription(endpoint);
      if (endpoint) channels.unsubscribe(endpoint);
      setEndpoint(id, null, sub);
    },
    async resume(id) {
      const { endpoint = null, paused } = find(id) ?? {};
      if (isOn(endpoint)) return { ok: true };
      if (!paused || !channels.subscribe(paused).ok) return { ok: false, error: "off" };
      const back = (paused as { endpoint: string }).endpoint;
      setEndpoint(id, back);
      await channels.testDevice(back);
      // Ícone apagado do aparelho nesse meio-tempo: a Apple recusa e ele já saiu da lista de envio.
      return isOn(back) ? { ok: true } : { ok: false, error: "off" };
    },
    pausedIcons: () => load(file).flatMap((i) => (i.endpoint === null && i.paused ? [publicId(i)] : [])),
    oldIcons: () => old().length,
    turnOffOld: () => old().filter((e) => channels.unsubscribe(e)).length,
  };
}
