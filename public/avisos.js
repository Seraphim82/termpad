// @ts-check
/**
 * Tela do ícone "TP Avisos": lista os sistemas e liga, desliga ou testa os avisos de cada um. Não tem
 * terminal nem o token do termpad: só uma chave própria, que serve apenas para /api/avisos/*.
 */
import { base64UrlToBytes, pairCodeFromHash, parseAccessInput } from "./keys.js?v=__VERSION__";

const KEY = "termpad.avisos.key";

/** @typedef {{ id: string, name: string, vapidPublicKey: string, on: boolean }} System */

/**
 * O que mostrar ao abrir. No Safari o código do link não é gasto: quem precisa dele é o ícone, que tem
 * armazenamento separado.
 * @param {{ standalone: boolean, hasKey: boolean, code: string | null, push: boolean }} s
 * @returns {"install" | "unsupported" | "list" | "redeem" | "access"}
 */
export function avisosStep(s) {
  if (!s.standalone) return "install";
  if (!s.push) return "unsupported";
  if (s.hasKey) return "list";
  return s.code ? "redeem" : "access";
}

/** Só o código de uso único serve aqui; um token colado por engano não é enviado. @param {string} raw */
export function avisosCode(raw) {
  const access = parseAccessInput(raw);
  return access?.kind === "code" ? access.code : null;
}

/** Pasta do service worker de um sistema. null = nome fora do formato. @param {string} id */
export function systemScope(id) {
  return /^[a-z0-9-]{1,40}$/.test(id) ? `/avisos/s/${id}/` : null;
}

/** @param {number} status */
export function avisosError(status) {
  if (status === 409) return "Os avisos estão desligados. Ligue de novo.";
  if (status === 429) return "Espere alguns segundos e tente de novo.";
  if (status === 502) return "O serviço de avisos da Apple não aceitou o teste. Desligue e ligue de novo.";
  return "Não consegui agora. Confira se o Tailscale está ligado e tente de novo.";
}

function start() {
  const el = (/** @type {string} */ id) => /** @type {HTMLElement} */ (document.getElementById(id));
  const intro = el("intro"), steps = el("steps"), list = el("systems"), access = el("access"), status = el("status");
  const input = /** @type {HTMLInputElement} */ (el("code"));
  const standalone = /** @type {any} */ (navigator).standalone === true || matchMedia("(display-mode: standalone)").matches;
  let key = localStorage.getItem(KEY);
  let busy = false;
  const say = (/** @type {string} */ text) => { status.textContent = text; };

  /** @param {string} path @param {unknown} [body] */
  async function api(path, body) {
    const res = await fetch(`/api/avisos/${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: { ...(key ? { Authorization: `Bearer ${key}` } : {}), ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
    if (res.ok) return res.json();
    if (res.status === 401 && key) {
      // O computador não reconhece mais este ícone: pede um código novo.
      key = null;
      localStorage.removeItem(KEY);
      showAccess("Este ícone precisa ser conectado de novo.");
    }
    throw Object.assign(new Error("avisos"), { status: res.status });
  }

  /** @param {string} message */
  function showAccess(message) {
    intro.textContent = `${message} No app TermPad, gere um código novo e cole aqui. Ele vale 3 minutos.`;
    list.replaceChildren();
    access.hidden = false;
  }

  /** @param {string} code */
  async function redeem(code) {
    say("Conectando…");
    try {
      const r = await api("pair", { code });
      key = r.key;
      localStorage.setItem(KEY, r.key);
      access.hidden = true;
      input.value = "";
      say("");
      await refresh();
    } catch (e) {
      const expired = /** @type {any} */ (e).status === 401;
      showAccess(expired ? "O código já foi usado ou venceu." : "Ainda não conectei.");
      say(expired ? "" : avisosError(/** @type {any} */ (e).status));
    }
  }

  /** @param {System} s */
  const subscriptionOf = async (s) => {
    const scope = systemScope(s.id);
    const reg = scope ? (await navigator.serviceWorker.getRegistrations()).find((r) => new URL(r.scope).pathname === scope) : undefined;
    return (await reg?.pushManager.getSubscription()) ?? null;
  };

  /** @param {System} s */
  async function turnOn(s) {
    // A permissão precisa ser pedida direto no toque, antes de qualquer outra espera.
    if ((await Notification.requestPermission()) !== "granted") {
      say("As notificações estão bloqueadas. Permita em Ajustes › Notificações › TP Avisos.");
      return;
    }
    const scope = systemScope(s.id);
    if (!scope) throw new Error("sistema");
    const reg = await navigator.serviceWorker.register("/avisos-sw.js", { scope });
    await activated(reg);
    const options = { userVisibleOnly: true, applicationServerKey: base64UrlToBytes(s.vapidPublicKey) };
    let sub = await reg.pushManager.getSubscription();
    // Computador com chave nova: a inscrição antiga não recebe mais nada dele.
    if (sub && !sameKey(sub.options.applicationServerKey, options.applicationServerKey)) {
      await sub.unsubscribe();
      sub = null;
    }
    sub ??= await reg.pushManager.subscribe(options);
    await render((await api("on", { system: s.id, subscription: sub.toJSON() })).systems);
    await api("test", { system: s.id });
    say(`Avisos do ${s.name} ligados. Deve chegar um aviso de teste.`);
  }

  /** @param {System} s */
  async function turnOff(s) {
    const { systems } = await api("off", { system: s.id });
    await (await subscriptionOf(s))?.unsubscribe();
    await render(systems);
    say(`Avisos do ${s.name} desligados.`);
  }

  /** @param {System} s */
  async function sendTest(s) {
    await api("test", { system: s.id });
    say(`Teste do ${s.name} enviado.`);
  }

  /** @param {string} label @param {boolean} primary @param {() => Promise<void>} run */
  function button(label, primary, run) {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = label;
    if (primary) b.className = "primary";
    b.addEventListener("click", async () => {
      if (busy) return;
      busy = true;
      for (const x of list.querySelectorAll("button")) x.disabled = true;
      say("");
      try {
        await run();
      } catch (e) {
        say(avisosError(/** @type {any} */ (e).status));
      } finally {
        busy = false;
        for (const x of list.querySelectorAll("button")) x.disabled = false;
      }
    });
    return b;
  }

  /** @param {System[]} systems */
  async function render(systems) {
    const rows = [];
    for (const s of systems) {
      const on = s.on && Notification.permission === "granted" && (await subscriptionOf(s)) !== null;
      const row = document.createElement("li"), name = document.createElement("span"), state = document.createElement("span");
      name.className = "name";
      name.textContent = s.name;
      state.className = "state";
      state.textContent = on ? "Avisos ligados" : "Avisos desligados";
      name.append(state);
      row.className = on ? "on" : "";
      row.append(name, ...(on
        ? [button("Testar", false, () => sendTest(s)), button("Desligar", false, () => turnOff(s))]
        : [button("Ligar avisos", true, () => turnOn(s))]));
      rows.push(row);
    }
    list.replaceChildren(...rows);
  }

  async function refresh() {
    intro.textContent = "Avisos dos seus computadores, mesmo com o iPad bloqueado. Para trabalhar, abra o app TermPad.";
    try {
      await render((await api("systems")).systems);
    } catch (e) {
      if (key) say(avisosError(/** @type {any} */ (e).status));
    }
  }

  access.addEventListener("submit", (e) => {
    e.preventDefault();
    const code = avisosCode(input.value);
    if (code) void redeem(code);
    else say("Cole o código ou o link do TP Avisos.");
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && key && standalone && !busy) void refresh();
  });

  const code = pairCodeFromHash(location.hash);
  const step = avisosStep({ standalone, hasKey: Boolean(key), code, push: "serviceWorker" in navigator && "PushManager" in window && "Notification" in window });
  if (step === "install") {
    intro.textContent = "Falta pôr o ícone na Tela de Início. O código deste link vale 3 minutos.";
    for (const text of ["Toque em Compartilhar, no Safari.", "Escolha “Adicionar à Tela de Início” e confirme.", "Abra o ícone TP Avisos e ligue os avisos."]) {
      const li = document.createElement("li");
      li.textContent = text;
      steps.append(li);
    }
    steps.hidden = false;
  } else if (step === "unsupported") intro.textContent = "Este aparelho não recebe avisos aqui. Atualize o iPadOS e abra por um endereço HTTPS.";
  else if (step === "list") void refresh();
  else if (step === "redeem" && code) void redeem(code);
  else showAccess("Falta conectar este ícone.");
}

/** @param {ArrayBuffer | null} a @param {Uint8Array} b */
export function sameKey(a, b) {
  if (!a) return false;
  const x = new Uint8Array(a);
  return x.length === b.length && x.every((v, i) => v === b[i]);
}

/** Espera o service worker ficar ativo (sem isso a inscrição falha). @param {ServiceWorkerRegistration} reg */
async function activated(reg) {
  const worker = reg.installing ?? reg.waiting;
  if (reg.active || !worker) return;
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("service worker")), 10_000);
    worker.addEventListener("statechange", () => {
      if (worker.state === "activated") { clearTimeout(timer); resolve(undefined); }
      else if (worker.state === "redundant") { clearTimeout(timer); reject(new Error("service worker")); }
    });
  });
}

if (typeof document !== "undefined") start();
