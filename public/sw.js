// @ts-check
/**
 * Service worker do termpad: só recebe Web Push e mostra a notificação (não intercepta
 * requisições nem guarda cache). O texto vem cifrado do Mac e é sempre um dos textos fixos.
 */
/** @type {any} */ const sw = self;

sw.addEventListener("install", () => sw.skipWaiting());
sw.addEventListener("activate", (/** @type {any} */ event) => event.waitUntil(sw.clients.claim()));

/** Lê o aviso com limites de tamanho; qualquer coisa estranha vira o texto padrão. @param {any} event */
function readPush(event) {
  /** @type {{ title: string, body: string, tag: string }} */
  const out = { title: "termpad", body: "Novo aviso do termpad.", tag: "termpad" };
  try {
    const d = event.data ? event.data.json() : null;
    if (d && typeof d === "object") {
      if (typeof d.title === "string" && d.title) out.title = d.title.slice(0, 60);
      if (typeof d.body === "string" && d.body) out.body = d.body.slice(0, 200);
      if (typeof d.tag === "string" && /^[\w-]{1,40}$/.test(d.tag)) out.tag = d.tag;
    }
  } catch {}
  return out;
}

sw.addEventListener("push", (/** @type {any} */ event) => {
  const n = readPush(event);
  event.waitUntil(sw.registration.showNotification(n.title, { body: n.body, tag: n.tag }));
});

// Tocar na notificação: volta para o termpad (aba já aberta, se houver).
sw.addEventListener("notificationclick", (/** @type {any} */ event) => {
  event.notification.close();
  event.waitUntil(
    sw.clients.matchAll({ type: "window", includeUncontrolled: true }).then((/** @type {any[]} */ list) => {
      const open = list.find((c) => new URL(c.url).origin === sw.location.origin);
      return open ? open.focus() : sw.clients.openWindow("/");
    }),
  );
});
