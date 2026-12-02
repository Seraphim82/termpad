/**
 * Canais de aviso com o iPad bloqueado, controlados pelo botão 🔔 do app:
 *   - Web Push: termpad na Tela de Início (PWA), sem app de terceiros;
 *   - ntfy: para o app nativo (o iOS só entrega push a um app com conta paga da Apple).
 * Também liga os hooks do Claude Code quando a pessoa confirma no iPad.
 *
 * Tudo em ~/.termpad (0600): vapid.json, push-subscriptions.json e ntfy-topic.
 */
import { existsSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { createNtfyNotifier, createNtfyTopic, loadNtfyTopic, NOTIFY_TEST_TEXT, type NotifyKind, ntfyServer, type PushResult, sendNtfy } from "./notify.ts";
import { installTermpadHooks, termpadHookCommandFor, termpadHooksInstalled } from "./notify-setup.ts";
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
  /** Os hooks do termpad estão no ~/.claude/settings.json deste Mac? */
  hooksInstalled: boolean;
}

export interface PushChannels {
  /** Usado por POST /api/notify: manda pelos canais ligados. */
  push(kind: NotifyKind): Promise<PushResult>;
  config(): PushConfig;
  subscribe(sub: unknown): { ok: true; devices: number } | { ok: false };
  unsubscribe(endpoint: unknown): boolean;
  installHooks(): { changed: boolean };
  enableNtfy(): { topic: string; server: string };
  disableNtfy(): boolean;
  test(): Promise<{ webPush: number; ntfy: PushResult }>;
}

export function createPushChannels(opts: {
  stateDir: string;
  projectDir: string;
  settingsFile: string;
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
  onError?: (message: string) => void;
}): PushChannels {
  const env = opts.env ?? process.env;
  const keysFile = join(opts.stateDir, "vapid.json");
  const subscriptionsFile = join(opts.stateDir, "push-subscriptions.json");
  const topicFile = join(opts.stateDir, "ntfy-topic");
  const commandFor = termpadHookCommandFor(opts.projectDir);
  const ntfy = createNtfyNotifier({ topicFile, env, fetchImpl: opts.fetchImpl, onError: opts.onError });

  const webPush = (kind: NotifyKind | "test") =>
    sendWebPush({ kind, keysFile, subscriptionsFile, fetchImpl: opts.fetchImpl, onError: opts.onError });

  return {
    async push(kind) {
      const [wp, nt] = await Promise.all([webPush(kind), ntfy(kind)]);
      if (wp.sent > 0 || nt === "sent") return "sent";
      if (wp.failed > 0 || nt === "failed") return "failed";
      return "disabled";
    },
    config() {
      const topic = loadNtfyTopic(topicFile);
      return {
        vapidPublicKey: loadOrCreateVapidKeys(keysFile).publicKey,
        webPushDevices: loadSubscriptions(subscriptionsFile).length,
        ntfy: { enabled: topic !== null, topic, server: ntfyServer(env) ?? "https://ntfy.sh" },
        hooksInstalled: termpadHooksInstalled(opts.settingsFile, commandFor),
      };
    },
    subscribe(sub) {
      if (!isValidSubscription(sub)) return { ok: false };
      return { ok: true, devices: addSubscription(subscriptionsFile, sub) };
    },
    unsubscribe(endpoint) {
      return typeof endpoint === "string" && removeSubscription(subscriptionsFile, endpoint);
    },
    installHooks() {
      return { changed: installTermpadHooks(opts.settingsFile, commandFor).changed };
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
          ? sendNtfy({ server, topic, text: NOTIFY_TEST_TEXT, fetchImpl: opts.fetchImpl }).then((r) => r.result)
          : Promise.resolve<PushResult>("disabled"),
      ]);
      return { webPush: wp.sent, ntfy: nt };
    },
  };
}
