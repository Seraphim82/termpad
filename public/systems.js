/** Só os três indicadores públicos chegam aqui. O app escolhe o destino e confirma a troca. */
export function bindSystems(doc, win) {
  const channel = win.webkit?.messageHandlers?.termpadSystem;
  if (!channel?.postMessage) return;
  const bar = doc.querySelector('#systems');
  const nav = doc.querySelector('#keys');
  if (!bar || !nav) return;
  const buttons = bar.querySelectorAll('button[data-system]');
  let current = {};
  win.termpadSystems = {
    update(states) {
      current = states ?? {};
      for (const button of buttons) {
        const state = current[button.dataset.system];
        button.classList.toggle('online', state?.online === true);
        button.setAttribute('aria-pressed', String(state?.inUse === true));
      }
      bar.hidden = false;
      nav.classList.add('has-systems');
      // A largura útil mudou; o app já observa resize para ajustar o terminal.
      win.dispatchEvent?.(new Event('resize'));
    },
  };
  for (const button of buttons) {
    // Não rouba foco nem abre teclado ao tocar. Não participa dos atalhos data-key.
    button.addEventListener('pointerdown', event => { event.preventDefault(); event.stopImmediatePropagation(); });
    button.addEventListener('click', event => {
      event.preventDefault();
      event.stopImmediatePropagation();
      const system = button.dataset.system;
      if (!event.isTrusted || !['mac', 'linux', 'windows'].includes(system) || current[system]?.inUse === true) return;
      channel.postMessage(system);
    });
  }
}
if (typeof window !== 'undefined') bindSystems(document, window);
