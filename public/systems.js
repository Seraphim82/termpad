/** Só os três indicadores públicos chegam aqui. O app escolhe o destino e confirma a troca. */
export function bindSystems(doc, win) {
  const modern = win.webkit?.messageHandlers?.termpadSystemRequest;
  const channel = modern ?? win.webkit?.messageHandlers?.termpadSystem;
  if (!channel?.postMessage) return;
  const bar = doc.querySelector('#systems');
  const nav = doc.querySelector('#keys');
  if (!bar || !nav) return;
  const buttons = bar.querySelectorAll('button[data-system]');
  let current = {};
  let previous = {};
  const early = win.termpadSystems?.early; // chegou antes deste módulo (boot-check.js guardou)
  win.termpadSystems = {
    update(states) {
      current = states ?? {};
      for (const button of buttons) {
        const state = current[button.dataset.system];
        const old = previous[button.dataset.system];
        const next = { online: state?.online === true, inUse: state?.inUse === true };
        if (!old || old.online !== next.online) button.classList.toggle('online', next.online);
        if (!old || old.inUse !== next.inUse) button.setAttribute('aria-pressed', String(next.inUse));
        previous[button.dataset.system] = next;
      }
      if (bar.hidden) {
        bar.hidden = false;
        nav.classList.add('has-systems');
        win.dispatchEvent?.(new Event('resize'));
      }
    },
  };
  if (early) win.termpadSystems.update(early);
  for (const button of buttons) {
    // Não rouba foco nem abre teclado ao tocar. Não participa dos atalhos data-key.
    button.addEventListener('pointerdown', event => { event.preventDefault(); event.stopImmediatePropagation(); });
    button.addEventListener('click', event => {
      event.preventDefault();
      event.stopImmediatePropagation();
      const system = button.dataset.system;
      if (!event.isTrusted || !['mac', 'linux', 'windows'].includes(system) || current[system]?.inUse === true) return;
      if (modern) {
        let hasUnsaved = true;
        try { hasUnsaved = win.termpadBridge?.hasUnsavedPageState?.() !== false; } catch {}
        channel.postMessage({ system, hasUnsaved });
      } else channel.postMessage(system); // app anterior: confirmação conservadora
    });
  }
}
if (typeof window !== 'undefined') bindSystems(document, window);

/** Só dados que moram nesta página. Campo ausente/erro não permite troca silenciosa. */
export function pageHasUnsaved(state) {
  if (!state || ['fileDirty','composerText','commitText','transfers','busy','draft','composing','inputAtRisk'].some(key => !(key in state))) return true;
  return Boolean(state.fileDirty || state.composerText || state.commitText || state.transfers || state.busy || state.draft || state.composing || state.inputAtRisk);
}
