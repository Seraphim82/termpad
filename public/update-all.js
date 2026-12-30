// @ts-check
/** Fluxo de atualização isolado do terminal e da paleta. Todos os textos usam textContent. */
export function updatePrompt(platform) {
  return platform === 'linux'
    ? 'Atualizar o servidor? As abas vão fechar. O app do iPad é reinstalado pelo \u004dac.'
    : 'Atualizar o TermPad e reinstalar o app do iPad? As abas vão fechar. Deixe o iPad desbloqueado e no mesmo Wi-Fi do \u004dac.';
}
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
  function dialog(text, confirm = false) {
    return new Promise((resolve) => {
      const el = document.createElement('dialog');
      const p = document.createElement('p'); p.textContent = text; el.append(p);
      const no = document.createElement('button'); no.textContent = confirm ? 'Cancelar' : 'Fechar';
      no.addEventListener('click', () => el.close()); el.append(no);
      if (confirm) {
        const yes = document.createElement('button'); yes.textContent = 'Atualizar agora';
        yes.addEventListener('click', () => { el.returnValue = 'yes'; el.close('yes'); }); el.append(yes);
      }
      el.addEventListener('close', () => { const ok = el.returnValue === 'yes'; el.remove(); resolve(ok); }, { once: true });
      document.body.append(el); el.showModal();
    });
  }
  return {
    async request() {
      if (busy) return;
      busy = true;
      try {
        const platform = await api('/api/version').then((r) => r.headers.get('X-Termpad-Platform')).catch(() => null);
        if (!await dialog(updatePrompt(platform), true)) return;
        const res = await api('/api/update-all', { method: 'POST' });
        void dialog(updateStartMessage(res.status, await res.json().catch(() => null)));
      } catch { void dialog(updateStartMessage(0, null)); }
      finally { busy = false; }
    },
    async checkResult() {
      if (checking) return;
      checking = true;
      try {
        const res = await api('/api/update-all/result', { method: 'POST' });
        if (!res.ok) return;
        const body = await res.json();
        if (typeof body?.result?.message === 'string') void dialog(body.result.message);
      } catch { /* reconexão ainda em andamento: tentar na próxima consulta */ }
      finally { checking = false; }
    },
  };
}
