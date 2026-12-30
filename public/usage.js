// @ts-check
/**
 * Relógio de uso das IAs (roteiro 2.6, item 5). Recolhido, é uma pílula com um anel por IA ao lado do "online";
 * com o mouse em cima ou um toque, cresce e mostra quanto já usou, quanto falta e quando renova. Só recebe números.
 *
 * @typedef {{ label: string, usedPercent: number, resetsAt: number | null }} UsageWindow
 * @typedef {{ agent: keyof typeof USAGE_AGENTS, readAt: number | null, windows: UsageWindow[], keptUntil?: number }} UsageRow
 */

export const USAGE_AGENTS = Object.freeze({ claude: "Claude", codex: "Codex", agy: "Antigravity" });
export const USAGE_REFRESH_MS = 5 * 60_000;
/** Aberto com o dedo, recolhe sozinho depois disto. */
export const USAGE_CLOSE_MS = 8_000;
const HOVER_OPEN_MS = 120;
const HOVER_CLOSE_MS = 350;
const MAX_WINDOWS = 6;

/** @param {unknown} v @returns {number | null} */
const time = (v) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null);

/**
 * Resposta de GET /api/usage → uma linha por IA, sempre as três. Janela estranha ou já renovada sai: sem dado é
 * "sem informação", nunca zero. @param {unknown} raw @param {number} now @returns {UsageRow[]}
 */
export function parseUsage(raw, now) {
  const list = Array.isArray(/** @type {any} */ (raw)?.agents) ? /** @type {any} */ (raw).agents : [];
  return /** @type {(keyof typeof USAGE_AGENTS)[]} */ (Object.keys(USAGE_AGENTS)).map((agent) => {
    const r = list.find((/** @type {any} */ x) => x?.agent === agent);
    const windows = (r?.state === "ok" && Array.isArray(r.windows) ? r.windows : [])
      .filter((/** @type {any} */ w) => typeof w?.label === "string" && w.label && typeof w.usedPercent === "number" && w.usedPercent >= 0 && w.usedPercent <= 100)
      .map((/** @type {any} */ w) => ({ label: w.label.slice(0, 40), usedPercent: w.usedPercent, resetsAt: time(w.resetsAt) }))
      .filter((/** @type {UsageWindow} */ w) => w.resetsAt === null || w.resetsAt > now)
      .slice(0, MAX_WINDOWS);
    return { agent, readAt: windows.length ? time(r.readAt) : null, windows };
  });
}

/** Tira as janelas que já renovaram e a leitura guardada que passou do prazo: o valor é velho, mesmo sem leitura nova. @param {UsageRow[]} rows @param {number} now @returns {UsageRow[]} */
export function dropRenewed(rows, now) {
  return rows.map((r) => {
    const windows = r.keptUntil !== undefined && now >= r.keptUntil ? [] : r.windows.filter((w) => w.resetsAt === null || w.resetsAt > now);
    return { ...r, windows, readAt: windows.length ? r.readAt : null };
  });
}

/** Por quanto tempo uma leitura boa cobre falhas passageiras (o Antigravity pergunta pela internet). */
export const USAGE_KEEP_MS = 30 * 60_000;

/** IA que falhou agora fica com a última leitura boa, que diz a hora em que foi feita. @param {UsageRow[]} before @param {UsageRow[]} fresh @param {number} now @returns {UsageRow[]} */
export function keepLast(before, fresh, now) {
  return fresh.map((r) => {
    const old = r.windows.length ? undefined : before.find((b) => b.agent === r.agent);
    return old && old.readAt !== null && now - old.readAt < USAGE_KEEP_MS ? { ...old, keptUntil: old.readAt + USAGE_KEEP_MS } : r;
  });
}

/** O anel mostra a janela mais perto do fim: é ela que para a IA. null = sem informação. @param {UsageRow} row */
export function tightest(row) {
  return row.windows.length ? Math.max(...row.windows.map((w) => w.usedPercent)) : null;
}

/** Inteiro sem mentir nas pontas: 0,4% não é "0%" e 99,6% não é "100%". @param {number} p */
export function shownPercent(p) {
  if (p > 0 && p < 1) return 1;
  if (p > 99 && p < 100) return 99;
  return Math.round(p);
}

/** "às 22:20", "amanhã às 9:05" ou "31/12 às 13:00", na hora deste iPad. @param {number} at @param {number} now */
export function whenLabel(at, now) {
  const d = new Date(at), n = new Date(now);
  const hour = `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
  const day = (/** @type {Date} */ x) => Date.UTC(x.getFullYear(), x.getMonth(), x.getDate());
  const days = (day(d) - day(n)) / 86_400_000;
  if (days === 0) return `às ${hour}`;
  if (days === 1) return `amanhã às ${hour}`;
  return `${d.getDate()}/${d.getMonth() + 1} às ${hour}`;
}

/** @param {UsageWindow} w @param {number} now */
export function windowText(w, now) {
  const used = shownPercent(w.usedPercent);
  return `${used}% usado · falta ${100 - used}%${w.resetsAt === null ? "" : ` · renova ${whenLabel(w.resetsAt, now)}`}`;
}

/**
 * "Claude e GPT · 7 dias" → cota "Claude e GPT", janela "7 dias". O Antigravity tem uma cota para cada família de modelos: soltas
 * na lista, pareciam ser do Claude Code e do Codex. @param {UsageWindow[]} windows
 * @returns {{ group: string | null, windows: UsageWindow[] }[]}
 */
export function quotaGroups(windows) {
  /** @type {{ group: string | null, windows: UsageWindow[] }[]} */ const out = [];
  for (const w of windows) {
    const cut = w.label.indexOf(" · ");
    const group = cut < 0 ? null : w.label.slice(0, cut);
    const item = cut < 0 ? w : { ...w, label: w.label.slice(cut + 3) };
    const same = out.find((g) => g.group === group);
    if (same) same.windows.push(item);
    else out.push({ group, windows: [item] });
  }
  return out;
}

/** Texto para o leitor de tela. @param {UsageRow[]} rows */
export function usageSummary(rows) {
  return `Uso das IAs: ${rows.map((r) => { const p = tightest(r); return `${USAGE_AGENTS[r.agent]} ${p === null ? "sem informação" : `${shownPercent(p)}%`}`; }).join(", ")}`;
}

/** @param {string} cls @param {string} [text] */
function span(cls, text) {
  const s = document.createElement("span");
  s.className = cls;
  if (text !== undefined) s.textContent = text;
  return s;
}

/** @param {UsageRow} row @param {boolean} [number] */
function ring(row, number = false) {
  const p = tightest(row);
  const el = span(`usage-ring ${row.agent}${p === null ? " none" : p >= 90 ? " full" : ""}`);
  el.style.setProperty("--p", String(p ?? 0));
  if (number) el.append(span("usage-pct", p === null ? "?" : `${shownPercent(p)}%`));
  return el;
}

/**
 * Liga a pílula e a ilha. @param {{ button: HTMLElement, island: HTMLElement, load: () => Promise<Response>,
 *   onPress: (el: HTMLElement, fn: () => void) => void }} o
 */
export function bindUsage({ button, island, load, onPress }) {
  /** @type {UsageRow[]} */ let rows = parseUsage(null, 0);
  let open = false;
  let readAt = 0;
  let busy = false;
  /** @type {number | undefined} */ let timer;
  const later = (/** @type {() => void} */ fn, /** @type {number} */ ms) => { clearTimeout(timer); timer = window.setTimeout(fn, ms); };

  /** @type {number | undefined} */ let renewal;

  function draw() {
    const now = Date.now();
    rows = dropRenewed(rows, now);
    clearTimeout(renewal);
    const next = Math.min(...rows.flatMap((r) => (r.windows.length ? [r.keptUntil ?? Infinity, ...r.windows.map((w) => w.resetsAt ?? Infinity)] : [])));
    if (next < now + 86_400_000) renewal = window.setTimeout(() => { draw(); void refresh(); }, next - now + 1_000);
    button.replaceChildren(...rows.map((r) => ring(r)));
    button.setAttribute("aria-label", usageSummary(rows));
    island.replaceChildren(...rows.map((r) => {
      const line = span(`usage-row ${r.agent}`);
      const body = span("usage-body");
      const head = span("usage-name", USAGE_AGENTS[r.agent]);
      if (r.readAt !== null) head.append(span("usage-read", `lido ${whenLabel(r.readAt, now)}`));
      body.append(head);
      if (!r.windows.length) body.append(span("usage-window", "sem informação"));
      for (const g of quotaGroups(r.windows)) {
        if (g.group !== null) body.append(span("usage-group", `Usando modelos ${g.group}`));
        for (const w of g.windows) {
          const text = span("usage-window");
          text.append(span("usage-label", w.label), windowText(w, now));
          body.append(text);
        }
      }
      line.append(ring(r, true), body);
      return line;
    }));
    place();
  }

  /** Cresce a partir da pílula, sem sair da tela. */
  function place() {
    const b = button.getBoundingClientRect();
    const width = Math.min(500, window.innerWidth - 16);
    const left = Math.min(Math.max(8, b.right - width), window.innerWidth - width - 8);
    island.style.width = `${width}px`;
    island.style.left = `${left}px`;
    island.style.top = `${b.top}px`;
    island.style.maxHeight = `${Math.max(80, window.innerHeight - b.top - 8)}px`;
    island.style.setProperty("--from-left", `${Math.max(0, b.left - left)}px`);
    island.style.setProperty("--from-right", `${Math.max(0, left + width - b.right)}px`);
    island.style.setProperty("--from-height", `${b.height}px`);
  }

  async function refresh() {
    if (busy || document.hidden) return;
    busy = true;
    try {
      const res = await load();
      // Servidor antigo (404) ou sem a função (503): sem pílula, em vez de anéis vazios.
      if (res.status === 404 || res.status === 503) { button.hidden = true; setOpen(false); return; }
      if (!res.ok) return;
      const now = Date.now();
      rows = keepLast(dropRenewed(rows, now), parseUsage(await res.json(), now), now);
      readAt = Date.now();
      button.hidden = false;
      draw();
    } catch {
      // Rede ruim: ficam os números de antes, com a hora em que foram lidos.
    } finally {
      busy = false;
    }
  }

  /** @param {boolean} on */
  function setOpen(on) {
    clearTimeout(timer);
    if (open === on) return;
    if (on) draw(); // uma janela pode ter renovado desde a última leitura
    open = on;
    island.classList.toggle("open", on);
    island.inert = !on;
    button.setAttribute("aria-expanded", String(on));
    if (on && Date.now() - readAt > 60_000) void refresh();
  }

  const mouse = (/** @type {PointerEvent} */ ev) => ev.pointerType === "mouse";
  let withMouse = false;
  button.addEventListener("pointerdown", (ev) => { withMouse = mouse(ev); });
  onPress(button, () => {
    setOpen(true);
    if (!withMouse) later(() => setOpen(false), USAGE_CLOSE_MS); // com o mouse, quem fecha é a saída dele
  });
  // A ilha abre debaixo do dedo: o toque que a abriu termina nela e não pode fechá-la. Só vale o que começou nela.
  let pressed = false;
  island.addEventListener("pointerdown", (ev) => {
    ev.preventDefault(); // o teclado continua no terminal
    pressed = true;
  });
  island.addEventListener("click", () => {
    if (pressed) setOpen(false);
    pressed = false;
  });
  for (const el of [button, island]) {
    el.addEventListener("pointerenter", (ev) => { if (mouse(ev)) later(() => setOpen(true), open ? 0 : HOVER_OPEN_MS); });
    el.addEventListener("pointerleave", (ev) => { if (mouse(ev)) later(() => setOpen(false), HOVER_CLOSE_MS); });
  }
  document.addEventListener("pointerdown", (ev) => {
    const t = /** @type {Node} */ (ev.target);
    if (open && !island.contains(t) && !button.contains(t)) setOpen(false);
  }, true);
  document.addEventListener("keydown", (ev) => { if (open && ev.key === "Escape") setOpen(false); }, true);
  window.addEventListener("resize", () => setOpen(false));
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) setOpen(false);
    else if (Date.now() - readAt > 60_000) void refresh();
  });
  window.setInterval(() => void refresh(), USAGE_REFRESH_MS);
  island.inert = true;
  draw();
  return { /** Ao conectar: só busca se a última leitura já passou de um minuto. */ refresh: () => { if (Date.now() - readAt > 60_000) void refresh(); } };
}
