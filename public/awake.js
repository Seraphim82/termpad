// @ts-check
/**
 * Tela do iPad ligada enquanto uma IA trabalha (TermPad 2.0, item 18): lógica pura, testada no Node.
 * A tela fica em app.js; no app nativo quem segura a tela é o TerminalWebView.swift.
 *
 * Na dúvida, o iPad bloqueia normalmente: a tela só fica ligada com tudo certo ao mesmo tempo.
 */

/** Sem toque nem tecla por este tempo, o iPad volta a bloquear (bateria e terminal exposto). */
export const AWAKE_IDLE_MS = 30 * 60_000;
/** De quanto em quanto tempo a página confere e renova o pedido no app nativo (que o esquece em 60 s). */
export const AWAKE_TICK_MS = 15_000;

/**
 * @typedef {"native" | "web" | "old-app" | "insecure" | "unsupported"} AwakeMode
 * @typedef {"off" | "blocked" | "hidden" | "offline" | "no-agent" | "idle" | "keep"} AwakeReason
 */

/**
 * Como este aparelho segura a tela. App nativo antigo não tem o canal: precisa ser reinstalado.
 * @param {{ isNativeApp: boolean, hasChannel: boolean, secureContext: boolean, hasWakeLock: boolean }} env
 * @returns {AwakeMode}
 */
export function awakeMode(env) {
  if (env.isNativeApp) return env.hasChannel ? "native" : "old-app";
  if (!env.secureContext) return "insecure";
  return env.hasWakeLock ? "web" : "unsupported";
}

/**
 * A tela deve ficar ligada agora? "Esperando você" e "Terminou" não seguram a tela.
 * @param {{ on: boolean, mode: AwakeMode, visible: boolean, connected: boolean,
 *   states: Iterable<string | null>, lastInput: number, now: number }} s
 * @returns {AwakeReason}
 */
export function awakeReason(s) {
  if (s.mode !== "native" && s.mode !== "web") return "blocked";
  if (!s.on) return "off";
  if (!s.visible) return "hidden";
  if (!s.connected) return "offline"; // sem o Mac, o último estado recebido pode ser velho
  if (![...s.states].some((x) => x === "running" || x === "permission")) return "no-agent";
  if (s.now - s.lastInput >= AWAKE_IDLE_MS) return "idle";
  return "keep";
}

/**
 * Linha abaixo do botão, no painel dos agentes.
 * @param {AwakeReason} reason @param {AwakeMode} mode @param {{ held: boolean, refused: boolean }} lock
 */
export function awakeNote(reason, mode, lock) {
  if (mode === "old-app") return "Reinstale o app no iPad para usar (npm run ios:deploy no Mac).";
  if (mode === "insecure") return "No navegador, só funciona pelo endereço HTTPS.";
  if (mode === "unsupported") return "Este navegador não deixa manter a tela ligada.";
  if (reason === "keep") {
    if (lock.held) return "Tela ligada agora. Volta ao normal após 30 min sem toque.";
    if (lock.refused) return "O aparelho recusou. Toque na tela para tentar de novo; o Modo Pouca Energia pode impedir.";
    return "Ligando…";
  }
  if (reason === "offline") return "Sem conexão com o Mac: bloqueio normal.";
  if (reason === "no-agent") return "Nenhuma IA rodando: bloqueio normal.";
  if (reason === "idle") return "30 min sem toque: bloqueio normal.";
  return "";
}

/**
 * Segura e solta a tela. `acquire` é o Wake Lock do navegador ou a ponte do app nativo.
 *
 * O Safari só aceita o primeiro pedido junto com um toque. Por isso `set(false, true)` (toque, botão
 * ligado, nada rodando ainda) pede e solta em seguida: a permissão fica pronta para quando a IA começar.
 * @typedef {{ release: () => unknown, renew?: () => void,
 *   addEventListener?: (type: "release", fn: () => void) => void }} AwakeLock
 * @param {() => Promise<AwakeLock>} acquire @param {() => void} onChange
 */
export function createScreenKeeper(acquire, onChange) {
  let want = false;
  let pending = false;
  let authorized = false;
  let refused = false;
  /** @type {AwakeLock | null} */ let lock = null;

  /** @param {AwakeLock} l */
  const release = async (l) => {
    try { await l.release(); } catch { /* já solto */ }
  };

  return {
    get held() { return lock !== null; },
    get refused() { return refused; },
    get authorized() { return authorized; },
    /** @param {boolean} next @param {boolean} [gesture] veio de um toque ou tecla */
    async set(next, gesture = false) {
      want = next;
      if (!want && lock) {
        const old = lock;
        lock = null;
        void release(old);
        onChange();
      }
      if (lock) return lock.renew?.();
      if (pending || !(want || (gesture && !authorized))) return;
      pending = true;
      try {
        const got = await acquire();
        authorized = true;
        refused = false;
        // Desligou, saiu do app ou a IA terminou durante o pedido: solta na hora.
        if (!want) void release(got);
        else {
          lock = got;
          got.addEventListener?.("release", () => {
            if (lock !== got) return;
            lock = null; // o próprio aparelho soltou (saiu da tela, pouca bateria)
            onChange();
          });
        }
      } catch {
        refused = true;
      } finally {
        pending = false;
        onChange();
      }
    },
  };
}
