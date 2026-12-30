/**
 * Canais de aviso com o iPad bloqueado, controlados pelo botão 🔔 do app:
 *   - Web Push: termpad na Tela de Início (PWA), sem app de terceiros;
 *   - ntfy: para o app nativo (o iOS só entrega push a um app com conta paga da Apple).
 * Também liga os hooks do Claude Code (e do Codex, se estiver no Mac) quando a pessoa confirma no iPad.
 *
 * Tudo em ~/.termpad (0600): vapid.json, push-subscriptions.json e ntfy-topic.
 */
import { existsSync, unlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { createNtfyNotifier, createNtfyTopic, loadNtfyTopic, NOTIFY_TEST_TEXT, type NotifyAgent, type NotifyKind, ntfyServer, type PushResult, sendNtfy } from "./notify.ts";
import { CODEX_HOOK_EVENTS, installTermpadHooks, termpadHookCommandFor, termpadHooksInstalled } from "./notify-setup.ts";
import {
  addSubscription,
  isValidSubscription,
  loadOrCreateVapidKeys,
  loadSubscriptions,
  removeSubscription,
  sendWebPush,
} from "./webpush.ts";

export interface PushConfig {
  /** Chave pública VAPID (o navegador precisa dela para se inscrever). */
  vapidPublicKey: string;
  /** Quantos aparelhos recebem Web Push. */
  webPushDevices: number;
  ntfy: { enabled: boolean; topic: string | null; server: string };
  /**
   * Os hooks do termpad estão ligados neste Mac? true só quando estão no Claude Code E, se o
   * Codex estiver instalado, no Codex também (assim o 🔔 oferece ligar o que faltar).
   */
  hooksInstalled: boolean;
  /** Codex: null = não está neste Mac; true/false = hooks do termpad no ~/.codex/hooks.json. */
  codexHooksInstalled: boolean | null;
}

export interface PushChannels {
  /** Usado por POST /api/notify: manda pelos canais ligados. */
  push(kind: NotifyKind, agent?: NotifyAgent): Promise<PushResult>;
  config(): PushConfig;
  subscribe(sub: unknown): { ok: true; devices: number } | { ok: false };
  unsubscribe(endpoint: unknown): boolean;
  /** Endereços na lista de envio (só para uso interno do servidor: nunca vão para a página). */
  endpoints(): string[];
  /** Inscrição completa deste endereço (uso interno, como `endpoints`). null = não está na lista. */
  subscription(endpoint: string): unknown;
  /** Este endereço ainda está na lista de envio? */
  isSubscribed(endpoint: string): boolean;
  /** Liga os hooks no Claude Code e, se existir, no Codex. `codex`: o Codex precisa aprovar. */
  installHooks(): { changed: boolean; codex: boolean };
  enableNtfy(): { topic: string; server: string };
  disableNtfy(): boolean;
  test(): Promise<{ webPush: number; ntfy: PushResult }>;
  /** Aviso de teste para um aparelho só. true = o serviço de push aceitou. */
  testDevice(endpoint: string): Promise<boolean>;
}

export function createPushChannels(opts: {
  stateDir: string;
  projectDir: string;
  settingsFile: string;
  /** ~/.codex/hooks.json (ausente = não liga o Codex). Só mexe se a pasta do Codex existir. */
  codexHooksFile?: string;
  env?: Record<string, string | undefined>;
  /** Nome do sistema no título dos avisos (`systemMark`). */
  mark?: string;
  fetchImpl?: typeof fetch;
  onError?: (message: string) => void;
}): PushChannels {
  const mark = opts.mark;
  const env = opts.env ?? process.env;
  const keysFile = join(opts.stateDir, "vapid.json");
  const subscriptionsFile = join(opts.stateDir, "push-subscriptions.json");
  const topicFile = join(opts.stateDir, "ntfy-topic");
  const commandFor = termpadHookCommandFor(opts.projectDir);
  const ntfy = createNtfyNotifier({ topicFile, mark, env, fetchImpl: opts.fetchImpl, onError: opts.onError });
  // Só mexe no Codex se ele estiver neste Mac (a pasta ~/.codex existe).
  const codexPresent = () => Boolean(opts.codexHooksFile) && existsSync(dirname(opts.codexHooksFile!));

  const webPush = (kind: NotifyKind | "test", agent?: NotifyAgent, only?: string) =>
    sendWebPush({ kind, agent, mark, keysFile, subscriptionsFile, only, fetchImpl: opts.fetchImpl, onError: opts.onError });

  return {
    async push(kind, agent = "claude") {
      const [wp, nt] = await Promise.all([webPush(kind, agent), ntfy(kind, agent)]);
      if (wp.sent > 0 || nt === "sent") return "sent";
      if (wp.failed > 0 || nt === "failed") return "failed";
      return "disabled";
    },
    config() {
      const topic = loadNtfyTopic(topicFile);
      const claude = termpadHooksInstalled(opts.settingsFile, commandFor);
      const codex = codexPresent() ? termpadHooksInstalled(opts.codexHooksFile!, commandFor, CODEX_HOOK_EVENTS) : null;
      return {
        vapidPublicKey: loadOrCreateVapidKeys(keysFile).publicKey,
        webPushDevices: loadSubscriptions(subscriptionsFile).length,
        ntfy: { enabled: topic !== null, topic, server: ntfyServer(env) ?? "https://ntfy.sh" },
        hooksInstalled: claude && codex !== false,
        codexHooksInstalled: codex,
      };
    },
    subscribe(sub) {
      if (!isValidSubscription(sub)) return { ok: false };
      return { ok: true, devices: addSubscription(subscriptionsFile, sub) };
    },
    unsubscribe(endpoint) {
      return typeof endpoint === "string" && removeSubscription(subscriptionsFile, endpoint);
    },
    endpoints: () => loadSubscriptions(subscriptionsFile).map((s) => s.endpoint),
    subscription: (endpoint) => loadSubscriptions(subscriptionsFile).find((s) => s.endpoint === endpoint) ?? null,
    isSubscribed: (endpoint) => loadSubscriptions(subscriptionsFile).some((s) => s.endpoint === endpoint),
    testDevice: async (endpoint) => (await webPush("test", undefined, endpoint)).sent > 0,
    installHooks() {
      const claude = installTermpadHooks(opts.settingsFile, commandFor).changed;
      const codex = codexPresent() && installTermpadHooks(opts.codexHooksFile!, commandFor, CODEX_HOOK_EVENTS).changed;
      return { changed: claude || codex, codex };
    },
    enableNtfy() {
      return { topic: createNtfyTopic(topicFile), server: ntfyServer(env) ?? "https://ntfy.sh" };
    },
    disableNtfy() {
      if (!existsSync(topicFile)) return false;
      unlinkSync(topicFile);
      return true;
    },
    async test() {
      const topic = loadNtfyTopic(topicFile);
      const server = ntfyServer(env);
      const [wp, nt] = await Promise.all([
        webPush("test"),
        topic && server
          ? sendNtfy({ server, topic, text: NOTIFY_TEST_TEXT, mark, fetchImpl: opts.fetchImpl }).then((r) => r.result)
          : Promise.resolve<PushResult>("disabled"),
      ]);
      return { webPush: wp.sent, ntfy: nt };
    },
  };
}
