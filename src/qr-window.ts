/**
 * QR Code grande numa janela do Mac (`npm run qr`), para a câmera do iPad ler de longe.
 *
 * O QR do Terminal é feito de letras (▀ ▄ █): o espaço entre linhas, a fonte e o tema
 * deixam frestas e listras. Aqui o QR vira uma imagem de verdade (SVG nítido, preto no branco),
 * aberta no navegador padrão.
 *
 * Segurança:
 *  - só abre para o link com o código de pareamento de uso único (`#p=`, vale 3 minutos);
 *    nunca para o token permanente (`#t=`);
 *  - o arquivo fica em ~/.termpad/qr/ (pasta 0700, arquivo 0600, criado com O_EXCL);
 *  - a página não carrega nada de fora (CSP `default-src 'none'`), esconde o QR quando o
 *    código vence e o arquivo é apagado logo depois (e qualquer sobra, no próximo `npm run qr`).
 */
import { idioma, tr } from "./idioma.ts";
import { spawn, execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmodSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import QRCode from "qrcode";

/** Prefixo dos arquivos da janela (só estes são apagados na limpeza). */
const FILE_RE = /^qr-[0-9a-f]{16}\.html$/;
/** Folga depois do vencimento antes de apagar o arquivo (a página já está carregada). */
export const QR_WINDOW_CLEANUP_GRACE_MS = 20_000;

/** O link é de pareamento (código de uso único)? Só esse pode ir para um arquivo. */
export function isPairingLink(url: string): boolean {
  return /^https?:\/\/[^#\s]+\/#p=[A-Za-z0-9_-]{22}$/.test(url);
}

type QrWindowCheck = {
  platform: string;
  isTTY: boolean;
  env: Record<string, string | undefined>;
  url: string | null;
  noWindow?: boolean;
};

/**
 * Por que a janela NÃO abre (null = abre). Item 8b: antes ela era pulada em silêncio e não dava
 * para saber o motivo quando "não abriu"; agora `npm run qr` diz qual foi.
 */
export function qrWindowSkipReason(o: QrWindowCheck): string | null {
  if (o.platform !== "darwin") return tr("a janela só existe no Mac", "the window only exists on the Mac");
  if (o.noWindow) return tr("pedido com --no-window", "--no-window was used");
  if (o.env.TERMPAD_QR_WINDOW === "0") return tr("TERMPAD_QR_WINDOW=0 está ligado", "TERMPAD_QR_WINDOW=0 is set");
  if (!o.isTTY) return tr("a saída não é um Terminal (serviço, agente ou saída redirecionada); rode npm run qr direto no app Terminal", "the output is not a Terminal (service, agent or redirected output); run npm run qr in the Terminal app");
  if (!o.url || !isPairingLink(o.url)) return tr("só abre com o código de uso único (#p=), nunca com o token", "it only opens with the one-time code (#p=), never with the token");
  return null;
}

/** Abre a janela? Só no Mac, num Terminal de verdade, com link de pareamento e sem `--no-window`. */
export function shouldOpenQrWindow(o: QrWindowCheck): boolean {
  return qrWindowSkipReason(o) === null;
}

/** Texto curto do erro ao abrir (sem caminho de arquivo nem link). */
export function qrWindowErrorText(err: unknown): string {
  const e = err as { code?: unknown; killed?: unknown; signal?: unknown } | null;
  if (e?.killed || e?.signal === "SIGTERM") return tr("o comando open demorou mais de 10 s", "the open command took more than 10 s");
  if (typeof e?.code === "number") return tr(`o comando open falhou (código ${e.code})`, `the open command failed (code ${e.code})`);
  if (typeof e?.code === "string") return `erro ${e.code.replace(/[^A-Z0-9_]/gi, "").slice(0, 20)}`;
  return "erro desconhecido";
}

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** SVG nítido do QR (preto no branco, margem de 4 módulos; correção "L" = quadradinhos maiores). */
export function qrSvg(url: string): Promise<string> {
  return QRCode.toString(url, {
    type: "svg",
    errorCorrectionLevel: "L",
    margin: 4,
    color: { dark: "#000000", light: "#ffffff" },
  });
}

/** Página da janela (função pura, testável). `label` é só texto (escapado). */
export function buildQrWindowHtml(o: { svg: string; expiresAt: number; label: string }): string {
  if (!/^<svg[\s\S]*<\/svg>\s*$/.test(o.svg.trim()) || /<script|on\w+=/i.test(o.svg)) {
    throw new Error("SVG do QR inesperado");
  }
  const expiresAt = Math.floor(o.expiresAt);
  return `<!doctype html>
<html lang="${idioma() === "en" ? "en" : "pt-BR"}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:">
<meta name="referrer" content="no-referrer">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>termpad · ${tr("QR para o iPad", "QR for the iPad")}</title>
<style>
  html, body { margin: 0; height: 100%; background: #0b0d12; color: #e9ecf5; font: 18px/1.45 -apple-system, "Helvetica Neue", Arial, sans-serif; }
  main { min-height: 100%; display: grid; place-items: center; gap: 18px; padding: 24px; box-sizing: border-box; text-align: center; }
  #qr { background: #fff; border-radius: 18px; padding: 8px; width: min(78vh, 86vw); aspect-ratio: 1; box-sizing: border-box; }
  #qr svg { display: block; width: 100%; height: 100%; shape-rendering: crispEdges; }
  h1 { margin: 0; font-size: 26px; letter-spacing: -.01em; }
  p { margin: 0; color: #a3aac0; max-width: 46ch; }
  #left { font-variant-numeric: tabular-nums; color: #4cd685; font-weight: 600; }
  #expired { display: none; }
  .gone #qr, .gone #live { display: none; }
  .gone #expired { display: block; }
  code { background: #1c2233; padding: 2px 8px; border-radius: 6px; color: #e9ecf5; }
</style>
</head>
<body>
<main>
  <div id="live">
    <h1>${tr("Aponte a câmera do iPad para este QR", "Point the iPad camera at this QR")}</h1>
    <p>${esc(o.label)} · ${tr("vale para <b>um</b> aparelho · some em", "works for <b>one</b> device · disappears in")} <span id="left">3:00</span></p>
  </div>
  <div id="qr" role="img" aria-label="${tr("QR Code de pareamento do termpad", "termpad pairing QR code")}">${o.svg.trim()}</div>
  <div id="expired">
    <h1>${tr("Este QR venceu", "This QR has expired")}</h1>
    <p>${tr("Para gerar outro, rode no Terminal do Mac:", "To make a new one, run this in the Mac Terminal:")} <code>npm run qr</code></p>
  </div>
</main>
<script>
  (function () {
    var end = ${expiresAt};
    var left = document.getElementById("left");
    function tick() {
      var ms = end - Date.now();
      if (ms <= 0) {
        document.body.className = "gone";
        var qr = document.getElementById("qr");
        if (qr) qr.parentNode.removeChild(qr);
        return;
      }
      var s = Math.ceil(ms / 1000);
      left.textContent = Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
      setTimeout(tick, 250);
    }
    tick();
  })();
</script>
</body>
</html>
`;
}

/** Apaga sobras de janelas anteriores (só arquivos com o nome exato da janela). */
export function cleanQrWindowDir(dir: string): number {
  let removed = 0;
  let names: string[] = [];
  try {
    names = readdirSync(dir);
  } catch {
    return 0;
  }
  for (const n of names) {
    if (!FILE_RE.test(n)) continue;
    rmSync(join(dir, n), { force: true });
    removed++;
  }
  return removed;
}

/** Apaga o arquivo depois do vencimento, sem prender o Terminal (processo separado). */
function scheduleDeleteDetached(file: string, afterMs: number): void {
  const child = spawn(
    process.execPath,
    ["-e", "setTimeout(()=>{try{require('node:fs').rmSync(process.argv[1],{force:true})}catch{}},Number(process.argv[2]))", file, String(afterMs)],
    { detached: true, stdio: "ignore" },
  );
  child.unref();
}

function openWithMacOs(file: string): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile("/usr/bin/open", [file], { timeout: 10_000 }, (err) => (err ? reject(err) : resolve()));
  });
}

/**
 * Grava a página e abre no navegador padrão. Devolve o caminho do arquivo.
 * `open`/`scheduleDelete` são injetáveis para os testes.
 */
export async function openQrWindow(o: {
  url: string;
  expiresAt: number;
  label: string;
  dir: string;
  now?: number;
  open?: (file: string) => Promise<void>;
  scheduleDelete?: (file: string, afterMs: number) => void;
}): Promise<string> {
  if (!isPairingLink(o.url)) throw new Error("a janela do QR só aceita o link de pareamento (#p=)");
  mkdirSync(o.dir, { recursive: true, mode: 0o700 });
  chmodSync(o.dir, 0o700);
  cleanQrWindowDir(o.dir);
  const html = buildQrWindowHtml({ svg: await qrSvg(o.url), expiresAt: o.expiresAt, label: o.label });
  const file = join(o.dir, `qr-${randomBytes(8).toString("hex")}.html`);
  writeFileSync(file, html, { mode: 0o600, flag: "wx" });
  const now = o.now ?? Date.now();
  (o.scheduleDelete ?? scheduleDeleteDetached)(file, Math.max(0, o.expiresAt - now) + QR_WINDOW_CLEANUP_GRACE_MS);
  try {
    await (o.open ?? openWithMacOs)(file);
  } catch (err) {
    rmSync(file, { force: true });
    throw err;
  }
  return file;
}
