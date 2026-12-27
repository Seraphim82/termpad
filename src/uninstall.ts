/**
 * Desinstala o termpad deste Mac (`npm run uninstall:all`), para recomeçar do zero ou parar de usar.
 *
 * Remove, depois de confirmar:
 *  - o serviço em segundo plano (launchd no Mac, systemd no Linux);
 *  - o HTTPS do Tailscale, só se a porta 443 for usada apenas pelo termpad (senão fica ligado);
 *  - os hooks do termpad no Claude Code e no Codex (com backup; o resto fica igual);
 *  - as instruções do termpad nos agentes (`npm run agents:setup`; com backup);
 *  - o bloco dos blocos de comando no .zshrc (`npm run blocks:setup`; com backup);
 *  - o ajuste do Codex no .zshrc (`npm run codex:setup`; com backup);
 *  - ~/.termpad (token, código de pareamento, chaves de push, inscrições, workspaces, logs).
 *    Sem o token, nenhum iPad pareado antes consegue entrar de novo.
 *
 * NÃO apaga: seus arquivos enviados (~/termpad-uploads), os atalhos de drives
 * (~/termpad-drives) e a própria pasta do projeto (o comando para isso é mostrado no fim).
 */
import { execFileSync } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { packInstalled, removeAgents } from "./agents-setup.ts";
import { bashrcPath, blocksInstalled, removeBlocksCli, zshrcPath } from "./blocks-setup.ts";
import { unlinkCommand } from "./cli.ts";
import { codexBlockInstalled, removeCodexShell } from "./codex-setup.ts";
import { loadConfig } from "./config.ts";
import { plistPathForHome } from "./launchd.ts";
import { codexHooksFile, readClaudeSettings, removeTermpadHooks, SettingsFormatError, writeClaudeSettings } from "./notify-setup.ts";
import { unitPathForHome } from "./systemd.ts";
import { findTailscaleCli } from "./tailscale-serve.ts";

/**
 * O HTTPS do Tailscale (porta 443) é SÓ do termpad? `tailscale serve --https=443 off` desliga
 * a porta inteira, então só pode rodar se todos os caminhos dela apontam para o termpad.
 * Se houver qualquer outra coisa sua na 443, não mexemos (e explicamos como fazer à mão).
 * @returns "only" (só termpad) | "shared" (termpad + outras coisas) | "none" (termpad não está lá)
 */
export function termpadHttpsOwnership(serveStatusJson: string, port: number): "only" | "shared" | "none" {
  let web: unknown;
  try {
    web = (JSON.parse(serveStatusJson) as { Web?: unknown })?.Web;
  } catch {
    return "none";
  }
  if (!web || typeof web !== "object") return "none";
  const ours = `http://127.0.0.1:${port}`;
  let termpad = 0;
  let other = 0;
  for (const [hostPort, entry] of Object.entries(web as Record<string, { Handlers?: Record<string, { Proxy?: unknown }> }>)) {
    if (!hostPort.endsWith(":443")) continue;
    for (const h of Object.values(entry?.Handlers ?? {})) {
      if (typeof h?.Proxy === "string" && h.Proxy.replace(/\/+$/, "") === ours) termpad++;
      else other++;
    }
  }
  if (termpad === 0) return "none";
  return other === 0 ? "only" : "shared";
}

function tailscaleOwnership(port: number): "only" | "shared" | "none" {
  const cli = findTailscaleCli();
  if (!cli) return "none";
  try {
    const raw = execFileSync(cli, ["serve", "status", "--json"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 3_000 });
    return termpadHttpsOwnership(raw, port);
  } catch {
    return "none";
  }
}

export type UninstallStep = "service" | "tailscale" | "hooks" | "agents" | "blocks" | "codex" | "state";

/** O que há para remover (função pura, testável). */
export function buildUninstallPlan(s: {
  isMac: boolean;
  hasServicePlist: boolean;
  /** Linux: a unit do systemd existe. */
  hasSystemdUnit?: boolean;
  tailscaleServeUrl: string | null;
  hooksInstalled: boolean;
  agentsInstalled?: boolean;
  blocksInstalled?: boolean;
  codexShellInstalled?: boolean;
  stateDirExists: boolean;
}): UninstallStep[] {
  const plan: UninstallStep[] = [];
  if ((s.isMac && s.hasServicePlist) || (!s.isMac && s.hasSystemdUnit)) plan.push("service");
  if (s.tailscaleServeUrl) plan.push("tailscale");
  if (s.hooksInstalled) plan.push("hooks");
  if (s.agentsInstalled) plan.push("agents");
  if (s.blocksInstalled) plan.push("blocks");
  if (s.codexShellInstalled) plan.push("codex");
  if (s.stateDirExists) plan.push("state");
  return plan;
}

export const STEP_TEXT: Readonly<Record<UninstallStep, string>> = {
  service: "parar e remover o serviço em segundo plano (launchd ou systemd)",
  tailscale: "desligar o HTTPS do Tailscale (porta 443, usada só pelo termpad)",
  hooks: "tirar os avisos do termpad do Claude Code e do Codex (backup de cada arquivo antes)",
  agents: "tirar as instruções do termpad do Claude Code, do Codex e do agy (backup de cada arquivo antes)",
  blocks: "tirar os blocos de comando do .zshrc ou .bashrc (só o bloco do termpad; backup antes)",
  codex: "tirar o ajuste do Codex do .zshrc ou .bashrc (só o bloco do termpad; backup antes)",
  state: "apagar ~/.termpad (token, pareamento, chaves de aviso, workspaces e logs): iPads pareados perdem o acesso",
};

/** Tira só os hooks do termpad; devolve se mudou algo. Nunca mexe em um settings.json quebrado. */
export function removeClaudeHooks(settingsFile: string): { changed: boolean; backup: string | null } {
  const { data, existed } = readClaudeSettings(settingsFile);
  const { settings, changed } = removeTermpadHooks(data);
  if (!changed) return { changed: false, backup: null };
  return { changed: true, backup: writeClaudeSettings(settingsFile, settings, existed) };
}

function hooksPresent(settingsFile: string): boolean {
  try {
    return removeTermpadHooks(readClaudeSettings(settingsFile).data).changed;
  } catch {
    return false;
  }
}

async function confirm(question: string): Promise<boolean> {
  if (!process.stdin.isTTY) return false;
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const a = (await rl.question(`${question} [s/N]: `)).trim().toLowerCase();
    return a.startsWith("s") || a.startsWith("y");
  } finally {
    rl.close();
  }
}

async function main(yes: boolean): Promise<void> {
  const home = homedir();
  const projectDir = join(dirname(fileURLToPath(import.meta.url)), "..");
  const stateDir = join(home, ".termpad");
  const settingsFile = join(home, ".claude", "settings.json");
  const codexFile = codexHooksFile(process.env, home);
  const plistPath = plistPathForHome(home);
  const isMac = process.platform === "darwin";
  const port = loadConfig({ ...process.env }).port;
  const isLinux = process.platform === "linux";
  const httpsOwnership = isMac || isLinux ? tailscaleOwnership(port) : "none";

  const plan = buildUninstallPlan({
    isMac,
    hasServicePlist: existsSync(plistPath),
    hasSystemdUnit: isLinux && existsSync(unitPathForHome(home)),
    tailscaleServeUrl: httpsOwnership === "only" ? "termpad" : null,
    hooksInstalled: hooksPresent(settingsFile) || hooksPresent(codexFile),
    agentsInstalled: packInstalled(process.env, home),
    blocksInstalled: blocksInstalled(zshrcPath(process.env, home)) || blocksInstalled(bashrcPath(home)),
    codexShellInstalled: codexBlockInstalled(zshrcPath(process.env, home)) || codexBlockInstalled(bashrcPath(home)),
    stateDirExists: existsSync(stateDir),
  });

  console.log("\n=== Desinstalar o termpad ===\n");
  if (plan.length === 0) {
    console.log("Nada do termpad instalado nesta máquina (serviço, avisos e ~/.termpad já não existem).");
  } else {
    console.log("Vou:");
    for (const step of plan) console.log(`  • ${STEP_TEXT[step]}`);
    if (httpsOwnership === "shared") {
      console.log("  • (o HTTPS do Tailscale na porta 443 também serve outras coisas suas: fica ligado;");
      console.log("     para tirar só o termpad, veja: tailscale serve status)");
    }
    console.log("\nFicam como estão: ~/termpad-uploads (seus arquivos), ~/termpad-drives e esta pasta do projeto.");
    if (!yes && !(await confirm("\nContinuar?"))) {
      console.log("Nada foi alterado.");
      return;
    }
  }

  for (const step of plan) {
    try {
      if (step === "service") {
        execFileSync(process.execPath, [join(projectDir, "src", "service.ts"), "uninstall"], { stdio: "inherit" });
      } else if (step === "tailscale") {
        const cli = findTailscaleCli();
        if (cli) execFileSync(cli, ["serve", "--https=443", "off"], { stdio: "inherit", timeout: 30_000 });
        console.log("✅ HTTPS do Tailscale para o termpad desligado.");
      } else if (step === "hooks") {
        if (hooksPresent(settingsFile)) {
          const r = removeClaudeHooks(settingsFile);
          console.log(`✅ Avisos tirados do Claude Code.${r.backup ? ` Backup: ${r.backup}` : ""}`);
        }
        if (hooksPresent(codexFile)) {
          const r = removeClaudeHooks(codexFile); // mesmo formato: só as entradas do termpad saem
          console.log(`✅ Avisos tirados do Codex.${r.backup ? ` Backup: ${r.backup}` : ""}`);
        }
      } else if (step === "agents") {
        // Já confirmado acima, junto com o resto do plano.
        const code = await removeAgents({ env: process.env, home, yes: true, confirm: async () => true, log: (l) => console.log(l) });
        if (code !== 0) process.exitCode = 1;
      } else if (step === "blocks") {
        const code = await removeBlocksCli({ env: process.env, home, yes: true, confirm: async () => true, log: (l) => console.log(l) });
        if (code !== 0) process.exitCode = 1;
      } else if (step === "codex") {
        const code = await removeCodexShell({ env: process.env, home, yes: true, confirm: async () => true, log: (l) => console.log(l) });
        if (code !== 0) process.exitCode = 1;
      } else if (step === "state") {
        rmSync(stateDir, { recursive: true, force: true });
        console.log("✅ ~/.termpad apagado.");
      }
    } catch (err) {
      const why = err instanceof SettingsFormatError ? err.message : (err as Error).message.split("\n")[0];
      console.error(`⚠️  Não consegui ${STEP_TEXT[step]}: ${why}`);
      process.exitCode = 1;
    }
  }

  if (unlinkCommand(home, projectDir)) console.log("✅ Comando termpad removido.");

  console.log("\n=== No iPad ===");
  console.log("• Segure o ícone do termpad na Tela de Início → Remover App.");
  console.log("• App nativo (se instalou): segure o ícone → Remover App.");
  console.log("• Safari: Ajustes › Apps › Safari › Avançado › Dados de Sites → apague o endereço do termpad.");
  console.log("\nPara apagar também esta pasta do projeto:");
  console.log(`  cd ~ && rm -rf "${projectDir}"`);
  console.log("Para instalar de novo do zero, use o comando de 1 linha do README.\n");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await main(process.argv.includes("--yes"));
}
