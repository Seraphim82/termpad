// @ts-check
/** Fluxo de atualização isolado do terminal e da paleta. Todos os textos usam textContent. */
import { onPress } from './keys.js?v=__VERSION__';

/** Marca, neste aparelho, de que há um resultado para buscar. Vale 20 minutos. */
const PENDING = 'termpad-update-pending';
const setPending = (/** @type {boolean} */ on) => { try { if (on) localStorage.setItem(PENDING, String(Date.now())); else localStorage.removeItem(PENDING); } catch { /* sem armazenamento: o resultado aparece ao reconectar */ } };

/** @param {string | null} platform */
export function updatePrompt(platform) {
  return platform === 'linux'
    ? 'Atualizar o servidor? As abas vão fechar. O app do iPad é reinstalado pelo \u004dac.'
    : 'Atualizar o TermPad e reinstalar o app do iPad? As abas vão fechar. Deixe o iPad desbloqueado e no mesmo Wi-Fi do \u004dac.';
}
/** @param {number} status @param {{ retryAfterSec?: number } | null} body */
export function updateStartMessage(status, body) {
  if (status === 202) return 'Atualização iniciada. As abas vão fechar; o resultado aparece ao reconectar.';
  if (status === 404 || status === 503) return 'Este servidor ainda não tem Atualizar tudo. Atualize pelo computador primeiro.';
  if (status === 409) return 'Já há uma atualização ou reinstalação em andamento.';
  if (status === 429) return `Aguarde ${Number(body?.retryAfterSec) > 0 ? Math.ceil(Number(body.retryAfterSec)) + ' s' : 'um pouco'} e tente de novo.`;
  if (status === 401) return 'Acesso recusado. Escaneie o QR de novo.';
  return 'Não consegui pedir a atualização. Confira a conexão e tente de novo.';
}
/** @param {(path: string, init?: RequestInit) => Promise<Response>} api */
export function createUpdateAllUI(api) {
  let busy = false;
  let checking = false;
  /** @param {string} text @returns {Promise<boolean>} */
  function dialog(text, confirm = false) {
    return new Promise((resolve) => {
      const el = document.createElement('dialog'); el.className = 'update-all-dialog';
      const p = document.createElement('p'); p.textContent = text; el.append(p);
      const no = document.createElement('button'); no.textContent = confirm ? 'Cancelar' : 'Fechar';
      onPress(no, () => el.close()); el.append(no);
      if (confirm) {
        const yes = document.createElement('button'); yes.textContent = 'Atualizar agora';
        onPress(yes, () => { el.returnValue = 'yes'; el.close('yes'); }); el.append(yes);
      }
      el.addEventListener('close', () => { const ok = el.returnValue === 'yes'; el.remove(); resolve(ok); }, { once: true });
      document.body.append(el); el.showModal();
    });
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) void ui.checkResult(); });
  setInterval(() => {
    try { const at = Number(localStorage.getItem(PENDING)); if (at && Date.now() - at < 1200000) void ui.checkResult(); } catch {}
  }, 5000);
  const ui = {
    async request() {
      if (busy) return;
      busy = true;
      try {
        const platform = await api('/api/version').then((r) => r.headers.get('X-Termpad-Platform')).catch(() => null);
        if (!await dialog(updatePrompt(platform), true)) return;
        setPending(true); // antes do pedido: a resposta pode se perder quando o servidor reiniciar
        const res = await api('/api/update-all', { method: 'POST' });
        if (res.status !== 202) setPending(false);
        void dialog(updateStartMessage(res.status, await res.json().catch(() => null)));
      } catch { void dialog(updateStartMessage(0, null)); }
      finally { busy = false; }
    },
    async checkResult() {
      if (checking || document.hidden) return;
      checking = true;
      try {
        const res = await api('/api/update-all/result', { method: 'POST' });
        if (!res.ok) return;
        const body = await res.json();
        if (typeof body?.result?.message === 'string') { setPending(false); void dialog(body.result.message); }
      } catch { /* reconexão ainda em andamento: tentar na próxima consulta */ }
      finally { checking = false; }
    },
  };
  return ui;
}
