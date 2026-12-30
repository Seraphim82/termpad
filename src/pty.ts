/**
 * Cria o shell real do Mac com node-pty.
 * É o único arquivo que depende de código nativo.
 */
import { spawn } from "node-pty";
import type { Config } from "./config.ts";
import type { SpawnPty } from "./sessions.ts";
import { windowsPowerShellEnv } from "./windows-service-tools.ts";

/**
 * Variáveis que não devem vazar para o shell:
 * - o token não é da conta dos programas;
 * - marcadores de uma sessão do Claude Code que tenha iniciado o termpad. Se vazassem,
 *   o `claude` aberto no iPad se acharia "filho" daquela sessão (sem salvar histórico).
 */
const HIDDEN_ENV = [
  "TERMPAD_TOKEN",
  // Identidade da janela do Terminal.app que rodou `npm start`. Se vazasse, o zsh do
  // iPad gravaria o histórico dentro do histórico daquela janela (~/.zsh_sessions).
  "TERM_PROGRAM",
  "TERM_PROGRAM_VERSION",
  "TERM_SESSION_ID",
  "SHELL_SESSION_ID",
  "AI_AGENT",
  "CLAUDECODE",
  "CLAUDE_PID",
  "CLAUDE_EFFORT",
  "CLAUDE_CODE_ENTRYPOINT",
  "CLAUDE_CODE_EXECPATH",
  "CLAUDE_CODE_SESSION_ID",
  "CLAUDE_CODE_SESSION_ATTENDED",
  "CLAUDE_CODE_CHILD_SESSION",
  "CLAUDE_CODE_CHILD_NOTES_DIR",
  "CLAUDE_CODE_MESSAGING_SOCKET",
  "CLAUDE_CODE_MESSAGING_TOKEN",
  // Avisos do Claude: o termpad define os seus por sessão; nunca herda de outro termpad.
  "TERMPAD_SESSION",
  "TERMPAD_NOTIFY_URL",
  "TERMPAD_NOTIFY_KEY",
  // Chave dos blocos de comando: cada sessão tem a sua; nunca herda de outro termpad.
  "TERMPAD_BLOCKS_NONCE",
];

/** Onde o hook do Claude Code (src/claude-hook.ts) entrega os avisos desta instância. */
export interface NotifyEndpoint {
  url: string;
  key: string;
}

export function shellEnv(
  base: NodeJS.ProcessEnv,
  extra?: { sessionId?: string; notify?: NotifyEndpoint; blocksNonce?: string },
  platform: NodeJS.Platform = process.platform,
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(platform === "win32" ? windowsPowerShellEnv(base) : base)) {
    if (v !== undefined && !HIDDEN_ENV.includes(k)) env[k] = v;
  }
  env.TERM = "xterm-256color";
  env.COLORTERM = "truecolor";
  // No Linux o pt_BR pode não estar instalado, e aí os acentos quebram; o C.UTF-8 sempre existe.
  // No Windows quem manda no idioma é o próprio sistema.
  if (platform !== "win32") env.LANG ??= platform === "linux" ? "C.UTF-8" : "pt_BR.UTF-8";
  env.TERMPAD = "1";
  // Painel dos agentes (item 9): o agy informa o estado pelo terminal (OSC 7501) sem precisar perguntar,
  // e só o estado, sem o texto (comando pendente, pergunta). Quem já definiu as variáveis manda.
  env.AGY_CLI_OSC7501 ??= "on";
  env.AGY_CLI_OSC7501_MESSAGES ??= "brief";
  if (extra?.sessionId) env.TERMPAD_SESSION = extra.sessionId;
  // Só uma chave no formato certo vai para o shell (o script dos blocos confere de novo).
  if (extra?.blocksNonce && /^[0-9a-f]{32}$/.test(extra.blocksNonce)) env.TERMPAD_BLOCKS_NONCE = extra.blocksNonce;
  if (extra?.notify) {
    // Chave que só serve para POST /api/notify (não abre terminal nem outras rotas).
    env.TERMPAD_NOTIFY_URL = extra.notify.url;
    env.TERMPAD_NOTIFY_KEY = extra.notify.key;
  }
  return env;
}

/** Endereço local da rota de avisos (0.0.0.0/:: escutam em tudo, então usa o loopback). */
export function notifyUrlFor(host: string, port: number): string {
  const h = host === "0.0.0.0" || host === "::" || host === "" ? "127.0.0.1" : host;
  const shown = h.includes(":") && !h.startsWith("[") ? `[${h}]` : h;
  return `http://${shown}:${port}/api/notify`;
}

export function createSpawner(config: Config, notify?: NotifyEndpoint): SpawnPty {
  return (cols, rows, sessionId, blocksNonce, cwd) =>
    spawn(config.shell, config.shellArgs, {
      name: "xterm-256color",
      cols,
      rows,
      cwd: cwd ?? config.cwd,
      // O ConPTY que vem no node-pty: o do Windows engole ou reescreve cor, link e mouse (medido no 11).
      ...(process.platform === "win32" ? { useConptyDll: true } : {}),
      env: shellEnv(process.env, { sessionId, notify, blocksNonce }),
    });
}
