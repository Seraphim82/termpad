// @ts-check
/**
 * Aviso de cliente desatualizado (CSP-safe, sem JS inline). Se o módulo do app (ou um import
 * dele) falhar ao carregar — ex.: `git pull` sem reiniciar o serviço, com um módulo novo fora
 * da lista de rotas —, o navegador dispara `error` no <script type="module">. Esse erro não
 * borbulha, por isso ouvimos na fase de captura. Sem timer: rede lenta não gera alarme falso.
 */
window.addEventListener(
  "error",
  (ev) => {
    const el = /** @type {any} */ (ev.target);
    if (!el || el.tagName !== "SCRIPT" || el.type !== "module") return;
    const statusEl = document.getElementById("status");
    if (!statusEl) return;
    statusEl.textContent = "Cliente desatualizado: rode npm run update (ou reinicie o serviço) no Mac.";
    statusEl.hidden = false;
  },
  true,
);

/**
 * App do iPad: ele manda o estado dos sistemas assim que a página abre, às vezes antes de systems.js
 * (módulo) rodar. Este script roda antes e guarda o último estado; systems.js o aplica ao assumir.
 */
const appPage = /** @type {any} */ (window);
const appChannels = appPage.webkit?.messageHandlers;
if (appChannels?.termpadSystemRequest || appChannels?.termpadSystem) {
  appPage.termpadSystems = { update: (/** @type {unknown} */ states) => { appPage.termpadSystems.early = states; } };
}
