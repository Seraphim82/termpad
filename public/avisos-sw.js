// @ts-check
/**
 * Service worker do ícone "TP Avisos": recebe o push e mostra a notificação. Há um registro por sistema
 * (/avisos/s/<sistema>/), cada um com a chave daquele computador. Tocar no aviso abre a tela do ícone,
 * que passa para o app TermPad no computador que avisou; aqui nunca há terminal.
 */
/** @type {any} */ const sw = self;

sw.addEventListener("install", () => sw.skipWaiting());

/** O computador deste registro (o mesmo `scopeOf` de avisos.js), para a etiqueta e para o toque. */
const computerOf = () => /\/avisos\/s\/([0-9a-f]{1,64})\/$/.exec(sw.registration.scope)?.[1];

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
  const computer = computerOf();
  event.waitUntil(sw.registration.showNotification(n.title, { body: n.body, tag: computer ? `${computer}-${n.tag}` : n.tag }));
});

sw.addEventListener("notificationclick", (/** @type {any} */ event) => {
  event.notification.close();
  const computer = computerOf();
  event.waitUntil(
    sw.clients.matchAll({ type: "window", includeUncontrolled: true }).then((/** @type {any[]} */ list) => {
      const open = list.find((c) => new URL(c.url).pathname === "/avisos/");
      if (!open) return sw.clients.openWindow(computer ? `/avisos/?c=${computer}` : "/avisos/");
      if (computer) open.postMessage({ aviso: computer });
      return open.focus();
    }),
  );
});
