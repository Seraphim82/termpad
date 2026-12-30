/**
 * Arquivos da interface web.
 *
 * Em vez de servir uma pasta inteira (risco de "../../" ler arquivos do Mac),
 * usamos uma lista fechada de rotas → arquivos. O que não está aqui é 404.
 */
import { statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const publicDir = join(dirname(fileURLToPath(import.meta.url)), "..", "public");
const xtermDir = dirname(dirname(require.resolve("@xterm/xterm")));
const fitDir = dirname(dirname(require.resolve("@xterm/addon-fit")));
const webLinksDir = dirname(dirname(require.resolve("@xterm/addon-web-links")));
const searchDir = dirname(dirname(require.resolve("@xterm/addon-search")));
// Leitor de QR Code do ícone da Tela de Início (carregado só quando a câmera abre).
const jsqrDir = dirname(dirname(require.resolve("jsqr")));

export interface StaticFile {
  path: string;
  type: string;
  /** Se true, "__VERSION__" no arquivo é trocado pela versão atual (quebra o cache do iPad). */
  template?: boolean;
  /** Outros endereços com que a página pode falar (no lugar dos WebSockets do terminal). */
  connect?: string;
}

export const ROUTES: Readonly<Record<string, StaticFile>> = {
  "/": { path: join(publicDir, "index.html"), type: "text/html; charset=utf-8", template: true },
  "/boot-check.js": { path: join(publicDir, "boot-check.js"), type: "text/javascript; charset=utf-8" },
  "/connection.js": { path: join(publicDir, "connection.js"), type: "text/javascript; charset=utf-8" },
  // Service worker do Web Push (precisa estar na raiz para valer para o app inteiro).
  "/sw.js": { path: join(publicDir, "sw.js"), type: "text/javascript; charset=utf-8" },
  "/keys.js": { path: join(publicDir, "keys.js"), type: "text/javascript; charset=utf-8" },
  "/snippets.js": { path: join(publicDir, "snippets.js"), type: "text/javascript; charset=utf-8" },
  // Colagem segura (editor de colagem de várias linhas).
  "/paste.js": { path: join(publicDir, "paste.js"), type: "text/javascript; charset=utf-8" },
  // Navegador e editor de arquivos (lógica pura; a tela fica em app.js).
  "/files.js": { path: join(publicDir, "files.js"), type: "text/javascript; charset=utf-8" },
  // Git e diff (lógica pura; a tela fica em app.js).
  "/git.js": { path: join(publicDir, "git.js"), type: "text/javascript; charset=utf-8" },
  // Painel de portas (lógica pura; a tela fica em app.js).
  "/ports.js": { path: join(publicDir, "ports.js"), type: "text/javascript; charset=utf-8" },
  "/mark.js": { path: join(publicDir, "mark.js"), type: "text/javascript; charset=utf-8" },
  // Blocos de comando (lógica pura; a tela fica em app.js).
  "/blocks.js": { path: join(publicDir, "blocks.js"), type: "text/javascript; charset=utf-8", template: true },
  // Painel dos agentes (lógica pura; a tela fica em app.js).
  "/agents.js": { path: join(publicDir, "agents.js"), type: "text/javascript; charset=utf-8" },
  // Cartão "Enquanto você saiu" (lógica pura; a tela fica em app.js).
  "/away.js": { path: join(publicDir, "away.js"), type: "text/javascript; charset=utf-8", template: true },
  // Tela do iPad ligada enquanto uma IA trabalha (lógica pura; a tela fica em app.js).
  "/awake.js": { path: join(publicDir, "awake.js"), type: "text/javascript; charset=utf-8" },
  // Responder na aba a agentes sem integração (lógica pura; a tela fica em app.js).
  "/symbols.js": { path: join(publicDir, "symbols.js"), type: "text/javascript; charset=utf-8" },
  // Relógio de uso das IAs (pílula ao lado do "online" que se expande).
  "/usage.js": { path: join(publicDir, "usage.js"), type: "text/javascript; charset=utf-8" },
  "/update-all.js": { path: join(publicDir, "update-all.js"), type: "text/javascript; charset=utf-8" },
  "/redeploy.js": { path: join(publicDir, "redeploy.js"), type: "text/javascript; charset=utf-8" },
  "/reply.js": { path: join(publicDir, "reply.js"), type: "text/javascript; charset=utf-8", template: true },
  // Cartão "Como você quer trabalhar?" (lógica pura; a tela fica em app.js).
  "/start.js": { path: join(publicDir, "start.js"), type: "text/javascript; charset=utf-8" },
  // Link inteiro, mesmo quebrado em várias linhas (lógica pura; a tela fica em app.js).
  "/links.js": { path: join(publicDir, "links.js"), type: "text/javascript; charset=utf-8" },
  // Paleta de comandos e workspaces (lógica pura; a tela fica em app.js).
  "/palette.js": { path: join(publicDir, "palette.js"), type: "text/javascript; charset=utf-8" },
  "/workspaces.js": { path: join(publicDir, "workspaces.js"), type: "text/javascript; charset=utf-8" },
  "/pairs.js": { path: join(publicDir, "pairs.js"), type: "text/javascript; charset=utf-8" },
  "/touch-scroll.js": { path: join(publicDir, "touch-scroll.js"), type: "text/javascript; charset=utf-8" },
  "/themes.js": { path: join(publicDir, "themes.js"), type: "text/javascript; charset=utf-8" },
  "/app.js": { path: join(publicDir, "app.js"), type: "text/javascript; charset=utf-8", template: true },
  "/systems.js": { path: join(publicDir, "systems.js"), type: "text/javascript; charset=utf-8" },
  "/style.css": { path: join(publicDir, "style.css"), type: "text/css; charset=utf-8" },
  "/icon.svg": { path: join(publicDir, "icon.svg"), type: "image/svg+xml" },
  "/apple-touch-icon.png": { path: join(publicDir, "apple-touch-icon.png"), type: "image/png" },
  "/manifest.webmanifest": {
    path: join(publicDir, "manifest.webmanifest"),
    type: "application/manifest+json",
  },
  // Ícone "TP Avisos": tela só de avisos, sem terminal. Os service workers dela valem só para /avisos/s/<sistema>/.
  "/avisos/": { path: join(publicDir, "avisos.html"), type: "text/html; charset=utf-8", template: true, connect: "https://*.ts.net:*" },
  "/avisos.js": { path: join(publicDir, "avisos.js"), type: "text/javascript; charset=utf-8", template: true },
  "/avisos/avisos.css": { path: join(publicDir, "avisos.css"), type: "text/css; charset=utf-8" },
  "/avisos-sw.js": { path: join(publicDir, "avisos-sw.js"), type: "text/javascript; charset=utf-8" },
  "/avisos/manifest.webmanifest": { path: join(publicDir, "avisos.webmanifest"), type: "application/manifest+json" },
  "/avisos/icon-180.png": { path: join(publicDir, "avisos-icon-180.png"), type: "image/png" },
  "/avisos/icon-512.png": { path: join(publicDir, "avisos-icon-512.png"), type: "image/png" },
  "/vendor/xterm.js": { path: join(xtermDir, "lib", "xterm.js"), type: "text/javascript" },
  "/vendor/xterm.css": { path: join(xtermDir, "css", "xterm.css"), type: "text/css" },
  "/vendor/addon-fit.js": { path: join(fitDir, "lib", "addon-fit.js"), type: "text/javascript" },
  "/vendor/addon-web-links.js": { path: join(webLinksDir, "lib", "addon-web-links.js"), type: "text/javascript" },
  "/vendor/addon-search.js": { path: join(searchDir, "lib", "addon-search.js"), type: "text/javascript" },
  "/vendor/jsqr.js": { path: join(jsqrDir, "dist", "jsQR.js"), type: "text/javascript" },
};

/** Encontra o arquivo de uma URL (ignora query string). */
export function resolveRoute(url: string | undefined): StaticFile | undefined {
  const pathname = new URL(url ?? "/", "http://x").pathname;
  return Object.hasOwn(ROUTES, pathname) ? ROUTES[pathname] : undefined;
}

/**
 * Versão dos arquivos = data da última modificação entre eles.
 * Muda sozinha a cada edição, sem precisar reiniciar o servidor. Vai nas URLs
 * (/app.js?v=...), então o app da Tela de Início do iPad não usa arquivo velho.
 */
export function assetVersion(): string {
  let newest = 0;
  for (const file of Object.values(ROUTES)) {
    newest = Math.max(newest, statSync(file.path).mtimeMs);
  }
  return Math.floor(newest).toString(36);
}

/** Põe o nome do sistema (Mac, Linux, Windows) na página, para o título da notificação do app. */
export function applyHostMark(content: string, mark: string): string {
  return content.replaceAll("__HOST_MARK__", mark);
}

/** Troca o marcador de versão pelo valor atual. */
export function applyVersion(content: string, version: string): string {
  return content.replaceAll("__VERSION__", version);
}

/**
 * Os textos da tela falam "no Mac". Num host Linux ou Windows o mesmo texto sai como "no servidor": também é
 * masculino, então "do Mac", "neste Mac" e "O Mac" continuam certos. Vale só para os arquivos do
 * termpad (nunca vendor/) e só para a palavra solta: "Macintosh" (detecção do iPad) não muda.
 */
export function applyHostName(content: string, platform: NodeJS.Platform = process.platform): string {
  if (platform !== "linux" && platform !== "win32") return content;
  // No PowerShell, `ls -la` dá erro; `ls -Force` também mostra os ocultos.
  const text = platform === "win32" ? content.replace('label: "ls -la", cmd: "ls -la\\r"', 'label: "ls -Force", cmd: "ls -Force\\r"') : content;
  return text
    .replace("O painel de portas só funciona com o termpad rodando no macOS.", "O servidor não disponibilizou o painel de portas. Atualize o termpad e tente de novo.")
    .replace(/(^|["'`>])Mac\b/gm, "$1Servidor").replace(/\bMac\b/g, "servidor");
}

/** Arquivo com textos do termpad para a tela? */
export function hasHostTexts(file: StaticFile): boolean {
  return file.path.startsWith(publicDir) && /^text\/(html|javascript)/.test(file.type);
}
