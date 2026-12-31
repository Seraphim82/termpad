// @ts-check
/**
 * Tela do ícone "TP Avisos": um ícone só para os avisos de todos os computadores. Na primeira vez conecta e
 * testa um por um; depois é uma lista com liga/desliga.
 *
 * Não tem terminal nem o token do termpad. Para cada computador guarda uma chave própria, que serve só para
 * /api/avisos/* daquele computador, e fala direto com ele.
 */
import { base64UrlToBytes, pairCodeFromHash } from "./keys.js?v=__VERSION__";

const STORE = "termpad.avisos";
/** Este computador, na API de cada servidor. */
const HERE = "aqui";
const MAX_COMPUTERS = 12;

/** Um computador na lista. `key` null = o código não foi trocado; `ready` = já passou pelo teste guiado.
 * @typedef {{ origin: string, key: string | null, name: string, ready: boolean }} Computer */
/** @typedef {{ origin: string, code: string }} Invite */

/** Endereço em que o ícone aceita falar com um computador: HTTPS do Tailscale, ou o da própria página.
 * @param {unknown} value @param {string} own */
export function computerOrigin(value, own) {
  try {
    const u = new URL(String(value));
    return u.origin === own || (u.protocol === "https:" && u.hostname.endsWith(".ts.net")) ? u.origin : null;
  } catch {
    return null;
  }
}

/**
 * Convites de um link do TP Avisos: #p= é o código do computador do próprio link e m= traz os outros
 * ([[endereço, código], …] em base64url). O que estiver fora do formato é ignorado.
 * @param {string} link @param {string} own endereço da página
 * @returns {Invite[]}
 */
export function invitesFrom(link, own) {
  let url;
  try {
    url = new URL(link.trim());
  } catch {
    return [];
  }
  /** @type {Map<string, string>} */
  const found = new Map();
  const add = (/** @type {unknown} */ origin, /** @type {unknown} */ code) => {
    const o = computerOrigin(origin, own);
    const c = pairCodeFromHash(`#p=${encodeURIComponent(String(code))}`);
    if (o && c && !found.has(o) && found.size < MAX_COMPUTERS) found.set(o, c);
  };
  if (url.pathname !== "/avisos/") return [];
  const params = new URLSearchParams(url.hash.slice(1));
  add(url.origin, params.get("p"));
  try {
    const others = JSON.parse(new TextDecoder().decode(base64UrlToBytes(params.get("m") ?? "")));
    if (Array.isArray(others)) for (const pair of others) if (Array.isArray(pair)) add(pair[0], pair[1]);
  } catch {}
  return [...found].map(([origin, code]) => ({ origin, code }));
}

/** Lê o que o ícone guardou; estado estragado vira vazio. @param {string | null} raw @param {string} own */
export function loadState(raw, own) {
  /** @type {{ used: string, computers: Computer[] }} */
  const state = { used: "", computers: [] };
  try {
    const d = JSON.parse(raw ?? "");
    if (typeof d.used === "string") state.used = d.used;
    for (const c of Array.isArray(d.computers) ? d.computers : []) {
      const origin = computerOrigin(c?.origin, own);
      if (!origin || state.computers.some((x) => x.origin === origin)) continue;
      state.computers.push({ origin, key: typeof c.key === "string" ? c.key : null, name: typeof c.name === "string" ? c.name.slice(0, 40) : "", ready: c.ready === true });
    }
  } catch {}
  return state;
}

/** Nome na tela; com dois do mesmo sistema, mostra também qual computador é (e a porta, se ela não for a comum).
 * @param {Computer} c @param {Computer[]} all */
export function labelOf(c, all) {
  const { hostname, port } = new URL(c.origin);
  const host = `${hostname.split(".")[0]}${port && `:${port}`}`;
  if (!c.name) return host;
  return all.some((x) => x !== c && x.name === c.name) ? `${c.name} (${host})` : c.name;
}

/** O que mostrar ao abrir. No Safari o link não é gasto: quem precisa dele é o ícone, que tem armazenamento separado.
 * @param {{ standalone: boolean, push: boolean }} s @returns {"install" | "unsupported" | "icon"} */
export function avisosStep(s) {
  return !s.standalone ? "install" : s.push ? "icon" : "unsupported";
}

/** @param {number} status */
export function avisosError(status) {
  if (status === 409) return "Os avisos estão desligados. Ligue de novo.";
  if (status === 429) return "Espere alguns segundos e tente de novo.";
  if (status === 502) return "O serviço de avisos da Apple não aceitou o teste. Desligue e ligue de novo.";
  if (status === 504) return "O serviço de avisos do aparelho não respondeu. Confira a internet e tente de novo.";
  return "Não consegui falar com este computador. Confira se ele está ligado e no Tailscale.";
}

/** Pasta do service worker de um computador: cada um tem a própria inscrição, com a própria chave. @param {string} origin */
export async function scopeOf(origin) {
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(origin)));
  return `/avisos/s/${[...hash.slice(0, 8)].map((b) => b.toString(16).padStart(2, "0")).join("")}/`;
}

/** Endereço que abre o app TermPad num computador. Leva só a impressão digital dele, nunca o endereço nem a chave.
 * @param {unknown} computer @returns {string | null} */
export function appLink(computer) {
  return typeof computer === "string" && /^[0-9a-f]{16}$/.test(computer) ? `termpad://abrir?c=${computer}` : null;
}

/** @param {ArrayBuffer | null | undefined} a @param {Uint8Array} b */
export function sameKey(a, b) {
  if (!a) return false;
  const x = new Uint8Array(a);
  return x.length === b.length && x.every((v, i) => v === b[i]);
}

/** Desiste de quem não responde: sem isso a tela ficaria presa em "Enviando…". @template T @param {Promise<T>} work @param {number} ms @returns {Promise<T>} */
export function within(work, ms) {
  /** @type {ReturnType<typeof setTimeout>} */
  let timer;
  const late = new Promise((_, reject) => { timer = setTimeout(() => reject(Object.assign(new Error("demorou"), { status: 504 })), ms); });
  return /** @type {Promise<T>} */ (Promise.race([work, late])).finally(() => clearTimeout(timer));
}

/** Espera o service worker ficar ativo (sem isso a inscrição falha). @param {ServiceWorkerRegistration} reg */
async function activated(reg) {
  const worker = reg.installing ?? reg.waiting;
  if (reg.active || !worker) return;
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("service worker")), 10_000);
    worker.addEventListener("statechange", () => {
      if (worker.state !== "activated" && worker.state !== "redundant") return;
      clearTimeout(timer);
      if (worker.state === "activated") resolve(undefined);
      else reject(new Error("service worker"));
    });
  });
}

function start() {
  const el = (/** @type {string} */ id) => /** @type {HTMLElement} */ (document.getElementById(id));
  const intro = el("intro"), steps = el("steps"), list = el("systems"), status = el("status");
  const guide = el("guide"), question = el("question"), answers = el("answers");
  const add = /** @type {HTMLDetailsElement} */ (el("add"));
  const input = /** @type {HTMLInputElement} */ (el("code"));
  const own = location.origin;
  const state = loadState(localStorage.getItem(STORE), own);
  const save = () => localStorage.setItem(STORE, JSON.stringify(state));
  /** Estado de cada computador na tela. @type {Map<string, { text: string, on: boolean, online: boolean }>} */
  const seen = new Map();
  let busy = false;
  const say = (/** @type {string} */ text) => { status.textContent = text; };
  const statusOf = (/** @type {unknown} */ e) => Number(/** @type {any} */ (e)?.status ?? 0);

  /** @param {Computer} c @param {string} path @param {unknown} [body] */
  async function api(c, path, body) {
    const res = await fetch(`${c.origin}/api/avisos/${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: { ...(c.key ? { Authorization: `Bearer ${c.key}` } : {}), ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: "omit",
      signal: AbortSignal.timeout(8_000),
    });
    if (res.ok) return res.json();
    if (res.status === 401 && c.key) {
      c.key = null; // o computador não reconhece mais este ícone
      save();
    }
    throw Object.assign(new Error("avisos"), { status: res.status });
  }

  /** @param {Computer} c */
  async function subscriptionOf(c) {
    const scope = await scopeOf(c.origin);
    const reg = (await navigator.serviceWorker.getRegistrations()).find((r) => new URL(r.scope).pathname === scope);
    return (await reg?.pushManager.getSubscription()) ?? null;
  }

  /** Pergunta ao computador como ele está. @param {Computer} c */
  async function check(c) {
    if (!c.key) return void seen.set(c.origin, { text: "Falta conectar: cole um link novo", on: false, online: false });
    try {
      const [s] = (await api(c, "systems")).systems;
      c.name = String(s.name || "").slice(0, 40);
      const on = s.on === true && Notification.permission === "granted" && (await subscriptionOf(c)) !== null;
      seen.set(c.origin, { text: on ? "Avisos ligados" : "Avisos desligados", on, online: true });
    } catch {
      seen.set(c.origin, { text: c.key ? "Fora do ar" : "Falta conectar: cole um link novo", on: false, online: false });
    }
  }

  /** Inscreve este ícone naquele computador. A permissão já foi dada. @param {Computer} c */
  async function subscribe(c) {
    const [s] = (await api(c, "systems")).systems;
    const reg = await navigator.serviceWorker.register("/avisos-sw.js", { scope: await scopeOf(c.origin) });
    await activated(reg);
    const applicationServerKey = base64UrlToBytes(s.vapidPublicKey);
    let sub = await reg.pushManager.getSubscription();
    // Computador com chave nova: a inscrição antiga não recebe mais nada dele.
    if (sub && !sameKey(sub.options.applicationServerKey, applicationServerKey)) {
      await sub.unsubscribe();
      sub = null;
    }
    sub ??= await within(reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey }), 30_000);
    await api(c, "on", { system: HERE, subscription: sub.toJSON() });
  }

  /** A permissão precisa ser pedida direto no toque, antes de qualquer outra espera. */
  async function allowed() {
    if ((await Notification.requestPermission()) === "granted") return true;
    say("As notificações estão bloqueadas. Permita em Ajustes › Notificações › TP Avisos e tente de novo.");
    return false;
  }

  /** @param {string} label @param {string} kind @param {() => unknown} run */
  function button(label, kind, run) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = kind;
    b.textContent = label;
    b.addEventListener("click", run);
    return b;
  }

  /** Um toque por vez na lista; no fim, mostra o estado de verdade. @param {Computer} c @param {() => Promise<void>} work */
  async function act(c, work) {
    if (busy) return;
    busy = true;
    say("");
    render();
    try {
      await work();
    } catch (e) {
      say(avisosError(statusOf(e)));
    }
    await check(c);
    save();
    busy = false;
    render();
  }

  /** @param {Computer} c */
  function toggle(c) {
    return act(c, async () => {
      const name = labelOf(c, state.computers);
      if (seen.get(c.origin)?.on) {
        await api(c, "off", { system: HERE });
        await (await subscriptionOf(c))?.unsubscribe();
        return say(`Avisos do ${name} desligados.`);
      }
      if (!(await allowed())) return;
      await subscribe(c);
      say(`Avisos do ${name} ligados.`);
    });
  }

  /** @param {Computer} c */
  async function forget(c) {
    if (busy) return;
    state.computers = state.computers.filter((x) => x !== c);
    save();
    await (await subscriptionOf(c))?.unsubscribe();
    render();
  }

  function render() {
    const guiding = !guide.hidden;
    list.replaceChildren(...state.computers.map((c) => {
      const s = seen.get(c.origin) ?? { text: "Verificando…", on: false, online: false };
      const label = labelOf(c, state.computers);
      const row = document.createElement("li"), name = document.createElement("span"), text = document.createElement("span");
      name.className = "name";
      name.textContent = label;
      text.className = "state";
      text.textContent = guiding && c.ready && s.on ? "✓ OK" : s.text;
      name.append(text);
      row.className = s.on ? "ok" : "";
      row.append(name);
      if (guiding) return row;
      if (s.on) {
        const test = button("Testar", "small", () => act(c, async () => {
          await api(c, "test", { system: HERE });
          say(`Teste do ${label} enviado.`);
        }));
        test.disabled = busy;
        row.append(test);
      }
      if (seen.has(c.origin) && !s.online) row.append(button("Remover", "small", () => void forget(c)));
      const toggleButton = button("", "switch", () => void toggle(c));
      toggleButton.setAttribute("role", "switch");
      toggleButton.setAttribute("aria-checked", String(s.on));
      toggleButton.setAttribute("aria-label", `Avisos do ${label}`);
      toggleButton.disabled = busy || !s.online;
      row.append(toggleButton);
      return row;
    }));
    add.hidden = guiding;
  }

  async function refresh() {
    if (busy || !guide.hidden) return;
    await Promise.all(state.computers.map(check));
    save();
    if (!busy && guide.hidden) render();
  }

  /** @param {string} text @param {HTMLButtonElement[]} buttons */
  function ask(text, ...buttons) {
    question.textContent = text;
    answers.replaceChildren(...buttons);
  }

  /** Conecta e testa um por um, na ordem da lista. Quem está fora do ar é pulado. */
  function startGuide() {
    if (!state.computers.some((c) => c.key && !c.ready)) return showList();
    guide.hidden = false;
    intro.textContent = "Vamos ligar e testar os avisos de cada computador, um por vez.";
    ask("Tudo pronto para começar.", button("Começar", "primary", async () => {
      if (await allowed()) {
        say("");
        await guideNext();
      }
    }));
    render();
  }

  async function guideNext() {
    const c = state.computers.find((x) => x.key && !x.ready);
    if (!c) {
      ask("Pronto, avisos configurados!", button("Ver a lista", "primary", showList));
      return render();
    }
    ask(`Conectando ao ${labelOf(c, state.computers)}…`);
    await check(c);
    render();
    if (!seen.get(c.origin)?.online) return guideSkip(c);
    await guideTest(c);
  }

  /** @param {Computer} c */
  function guideSkip(c) {
    ask(`O ${labelOf(c, state.computers)} está fora do ar.`,
      button("Tentar de novo", "primary", () => void guideNext()),
      button("Pular", "", () => { c.ready = true; save(); void guideNext(); }));
  }

  /** @param {Computer} c */
  async function guideTest(c) {
    const name = labelOf(c, state.computers);
    const again = button("Testar de novo", "primary", () => void guideTest(c));
    const skip = button("Pular", "", () => { c.ready = true; save(); void guideNext(); });
    ask(`Enviando um aviso do ${name}…`);
    try {
      if (!seen.get(c.origin)?.on) await subscribe(c);
      await api(c, "test", { system: HERE });
      await check(c);
      render();
    } catch (e) {
      return ask(avisosError(statusOf(e)), again, skip);
    }
    ask(`Aviso do ${name} enviado. Chegou?`,
      button("Sim", "primary", () => { c.ready = true; save(); void guideNext(); }),
      button("Não chegou", "", () => ask(
        "Olhe a Central de Notificações, deslizando do alto da tela. Se não estiver lá, veja se o modo Foco está ligado e se TP Avisos está permitido em Ajustes › Notificações.",
        again, skip)));
  }

  function showList() {
    guide.hidden = true;
    say("");
    intro.textContent = state.computers.length
      ? "Avisos dos seus computadores, mesmo com o iPad bloqueado. Para trabalhar, abra o app TermPad."
      : "Nenhum computador conectado ainda.";
    if (!state.computers.length) add.open = true;
    render();
    void refresh();
  }

  /** Troca os códigos todos de uma vez (valem 3 minutos) e só depois começa o passo a passo. @param {Invite[]} invites */
  async function join(invites) {
    guide.hidden = false;
    add.hidden = true;
    ask("Conectando aos seus computadores…");
    await Promise.all(invites.map(async ({ origin, code }) => {
      let c = state.computers.find((x) => x.origin === origin);
      if (!c) state.computers.push((c = { origin, key: null, name: "", ready: false }));
      let failed = false;
      try {
        const { key } = await api({ ...c, key: null }, "pair", { code });
        c.key = String(key);
        c.ready = false;
      } catch { failed = true; }
      await check(c);
      if (failed && !c.key) seen.set(c.origin, { text: "Código vencido ou sem conexão: cole um link novo", on: false, online: false });
    }));
    save();
    startGuide();
  }

  el("access").addEventListener("submit", (e) => {
    e.preventDefault();
    const invites = invitesFrom(input.value, own);
    if (!invites.length) return say("Este não é um link do TP Avisos. Copie de novo no app TermPad.");
    input.value = "";
    add.open = false;
    say("");
    void join(invites);
  });
  const openBox = el("open"), openText = el("open-text");
  const openApp = /** @type {HTMLAnchorElement} */ (el("open-app"));
  /** Veio do toque num aviso: passa para o app no computador que avisou. O botão fica para quando o iPad não deixar.
   * @param {unknown} computer */
  async function openFromNotice(computer) {
    const link = appLink(computer);
    if (!link) return;
    for (const c of state.computers) {
      if (await scopeOf(c.origin) !== `/avisos/s/${computer}/`) continue;
      openText.textContent = `Aviso do ${labelOf(c, state.computers)}`;
      openApp.href = link;
      openBox.hidden = false;
      location.href = link;
      return;
    }
  }

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") openBox.hidden = true; // já foi para o app: na volta, só a lista
    if (document.visibilityState === "visible" && standalone) void refresh();
  });

  const standalone = /** @type {any} */ (navigator).standalone === true || matchMedia("(display-mode: standalone)").matches;
  const step = avisosStep({ standalone, push: "serviceWorker" in navigator && "PushManager" in window && "Notification" in window });
  if (step === "install") {
    intro.textContent = "Falta pôr o ícone na Tela de Início. O link vale 3 minutos.";
    for (const text of ["Toque em Compartilhar, no Safari.", "Escolha “Adicionar à Tela de Início” e confirme.", "Abra o ícone TP Avisos e siga os passos."]) {
      const li = document.createElement("li");
      li.textContent = text;
      steps.append(li);
    }
    steps.hidden = false;
    return;
  }
  if (step === "unsupported") {
    intro.textContent = "Este aparelho não recebe avisos aqui. Atualize o iPadOS e abra por um endereço HTTPS.";
    return;
  }
  // O navegador não procura versão nova destes service workers sozinho: a página fica fora da pasta deles.
  void navigator.serviceWorker.getRegistrations().then((all) => Promise.allSettled(all.map((r) => r.update())));
  navigator.serviceWorker.addEventListener("message", (e) => void openFromNotice(e.data?.aviso));
  navigator.serviceWorker.startMessages();
  const tapped = new URLSearchParams(location.search).get("c");
  if (tapped !== null) {
    history.replaceState(null, "", "/avisos/"); // reabrir depois mostra só a lista
    void openFromNotice(tapped);
  }
  // O endereço do ícone guarda o link para sempre: cada link é usado uma vez só.
  const invites = invitesFrom(location.href, own);
  if (invites.length && state.used !== location.hash) {
    state.used = location.hash;
    save();
    void join(invites);
  } else startGuide();
}

if (typeof document !== "undefined") start();
