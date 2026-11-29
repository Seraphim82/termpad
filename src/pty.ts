/**
 * Cria o shell real do Mac com node-pty.
 * É o único arquivo que depende de código nativo.
 */
import { spawn } from "node-pty";
import type { Config } from "./config.ts";
import type { SpawnPty } from "./sessions.ts";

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
];

export function shellEnv(base: NodeJS.ProcessEnv): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(base)) {
    if (v !== undefined && !HIDDEN_ENV.includes(k)) env[k] = v;
  }
  env.TERM = "xterm-256color";
  env.COLORTERM = "truecolor";
  env.LANG ??= "pt_BR.UTF-8";
  env.TERMPAD = "1";
  return env;
}

export function createSpawner(config: Config): SpawnPty {
  return (cols, rows) =>
    spawn(config.shell, config.shellArgs, {
      name: "xterm-256color",
      cols,
      rows,
      cwd: config.cwd,
      env: shellEnv(process.env),
    });
}
