// @ts-check
/** Fluxo de atualização isolado do terminal e da paleta. Todos os textos usam textContent. */
import { onPress } from './keys.js?v=__VERSION__';

/** Marca, neste aparelho, de que há um resultado para buscar. Vale 20 minutos. */
const PENDING = 'termpad-update-pending';
const setPending = (/** @type {boolean} */ on) => { try { if (on) localStorage.setItem(PENDING, String(Date.now())); else localStorage.removeItem(PENDING); } catch { /* sem armazenamento: o resultado aparece ao reconectar */ } };

/** O servidor entrega o resultado uma vez só: fica guardado aqui até a pessoa fechar o aviso, mesmo que ela recarregue. */
const RESULT = 'termpad-update-result';
const keepResult = (/** @type {string | null} */ message) => { try { if (message) localStorage.setItem(RESULT, JSON.stringify({ message, at: Date.now() })); else localStorage.removeItem(RESULT); } catch {} };
/** @returns {string | null} */
function keptResult() {
  try {
    const r = JSON.parse(localStorage.getItem(RESULT) ?? 'null');
    return typeof r?.message === 'string' && Date.now() - r.at < 1200000 ? r.message : null;
  } catch { return null; }
}

/** @param {string | null} platform */
export function updatePrompt(platform) {
  return platform === 'linux'
    ? 'Atualizar o servidor? As abas vão fechar. O app do iPad é reinstalado pelo \u004dac.'
    : 'Atualizar o TermPad e reinstalar o app do iPad? As abas vão fechar. Deixe o iPad desbloqueado e no mesmo Wi-Fi do \u004dac.';
}
/** @param {number} status @param {{ retryAfterSec?: number } | null} body */
export function updateStartMessage(status, body) {
  if (status === 202) return 'Atualizando. Não precisa recarregar.';
  if (status === 404 || status === 503) return 'Este servidor ainda não tem Atualizar tudo. Atualize pelo computador primeiro.';
  if (status === 409) return 'Já há uma atualização ou reinstalação em andamento.';
  if (status === 429) return `Você acabou de pedir uma atualização. Espere ${Number(body?.retryAfterSec) > 0 ? Math.ceil(Number(body.retryAfterSec)) + ' s' : 'um pouco'} para pedir de novo.`;
  if (status === 401) return 'Acesso recusado. Escaneie o QR de novo.';
  return 'Não consegui pedir a atualização. Confira a conexão e tente de novo.';
}
/** Enquanto atualiza, o botão fica apagado este tempo; depois a pessoa pode fechar e seguir. */
export const PROGRESS_LOCK_MS = 20_000;
/** Tempo para ler uma mensagem antes de trocá-la: 3 palavras por segundo, no mínimo 5 s (o usuário testou e preferiu). @param {string} text */
export const readMs = (text) => Math.max(5000, Math.ceil(text.trim().split(/\s+/).length / 3 * 1000));

/** @param {(path: string, init?: RequestInit) => Promise<Response>} api */
export function createUpdateAllUI(api) {
  let busy = false;
  let checking = false;
  let asking = false;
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
  /** @type {HTMLDialogElement | null} */
  let progress = null;
  let progressAt = 0;
  /** Cartão de espera: "Carregando…" apagado até o resultado chegar, sem prender ninguém se demorar. */
  function showProgress() {
    if (progress) return;
    progressAt = Date.now();
    const el = progress = document.createElement('dialog'); el.className = 'update-all-dialog';
    const p = document.createElement('p'); p.setAttribute('role', 'status'); p.textContent = updateStartMessage(202, null);
    const button = document.createElement('button'); button.disabled = true; button.textContent = 'Carregando…';
    onPress(button, () => { if (!button.disabled) el.close(); });
    el.append(p, button);
    el.addEventListener('cancel', (ev) => { if (button.disabled) ev.preventDefault(); });
    const ask = setInterval(() => void ui.checkResult(), 1000);
    const unlock = setTimeout(() => {
      clearInterval(ask); // daqui em diante basta a consulta de 5 s, que tem prazo
      button.disabled = false; button.textContent = 'Fechar';
      p.textContent = 'Ainda trabalhando. Pode fechar: o resultado aparece quando terminar.';
    }, PROGRESS_LOCK_MS);
    el.addEventListener('close', () => { clearInterval(ask); clearTimeout(unlock); el.remove(); if (progress === el) progress = null; }, { once: true });
    document.body.append(el); el.showModal();
  }
  /** Recarregou no meio: o pedido é de agora há pouco e ainda não há resultado. */
  const justAsked = () => { try { const at = Number(localStorage.getItem(PENDING)); return at > 0 && Date.now() - at < PROGRESS_LOCK_MS; } catch { return false; } };
  let resumed = false;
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
        for (let i = 0; checking && i < 60; i++) await new Promise((r) => setTimeout(r, 50)); // consulta em andamento: é de antes deste pedido
        asking = true; // até o servidor responder, ninguém busca resultado: o card ainda não existe
        keepResult(null);
        setPending(true); // antes do pedido: a resposta pode se perder quando o servidor reiniciar
        const res = await api('/api/update-all', { method: 'POST' });
        asking = false;
        resumed = true;
        if (res.status === 202) { showProgress(); return; }
        setPending(false);
        void dialog(updateStartMessage(res.status, await res.json().catch(() => null)));
      } catch { void dialog(updateStartMessage(0, null)); }
      finally { busy = false; asking = false; }
    },
    async checkResult() {
      if (checking || asking || document.hidden) return;
      checking = true;
      try {
        const kept = resumed ? null : keptResult();
        if (kept) { resumed = true; setPending(false); void dialog(kept).then(() => keepResult(null)); return; }
        const res = await api('/api/update-all/result', { method: 'POST' });
        if (!res.ok) return;
        const body = await res.json();
        if (typeof body?.result?.message === 'string') {
          keepResult(body.result.message);
          setPending(false);
          const left = progress ? progressAt + readMs(updateStartMessage(202, null)) - Date.now() : 0;
          if (left > 0) await new Promise((r) => setTimeout(r, left));
          progress?.close();
          void dialog(body.result.message).then(() => keepResult(null));
        }
        else if (!resumed && justAsked()) showProgress();
        resumed = true;
      } catch { /* reconexão ainda em andamento: tentar na próxima consulta */ }
      finally { checking = false; }
    },
  };
  return ui;
}
