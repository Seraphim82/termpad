// @ts-check
/**
 * Service worker do ícone "TP Avisos": recebe o push e mostra a notificação. Há um registro por sistema
 * (/avisos/s/<sistema>/), cada um com a chave daquele computador. Tocar no aviso abre a lista, nunca o terminal.
 */
/** @type {any} */ const sw = self;

sw.addEventListener("install", () => sw.skipWaiting());

/** Lê o aviso com limites de tamanho; qualquer coisa estranha vira o texto padrão. @param {any} event */
function readPush(event) {
  /** @type {{ title: string, body: string, tag: string }} */
  const out = { title: "TP Avisos", body: "Novo aviso.", tag: "termpad" };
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
  // A etiqueta vale para o ícone inteiro: sem o computador nela, o aviso do Linux apagaria o do Mac.
  const computer = /\/avisos\/s\/([^/]+)\/$/.exec(sw.registration.scope)?.[1];
  event.waitUntil(sw.registration.showNotification(n.title, { body: n.body, tag: computer ? `${computer}-${n.tag}` : n.tag }));
});

sw.addEventListener("notificationclick", (/** @type {any} */ event) => {
  event.notification.close();
  event.waitUntil(
    sw.clients.matchAll({ type: "window", includeUncontrolled: true }).then((/** @type {any[]} */ list) => {
      const open = list.find((c) => new URL(c.url).pathname === "/avisos/");
      return open ? open.focus() : sw.clients.openWindow("/avisos/");
    }),
  );
});
