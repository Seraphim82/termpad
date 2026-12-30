/**
 * Atualização segura em 1 comando (`npm run update`):
 * baixa e roda o `npm ci` numa cópia ao lado, troca no lugar e volta à versão anterior se o serviço não responder.
 * Instalação por pacote (sem git): package-update.ts.
 * Em caso de erro, explica o que fazer (sem stack trace) e lembra o `ios:deploy` se a versão mudou.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { plistPathForHome } from "./launchd.ts";
import { applyGitUpdate } from "./git-update.ts";
import { findTailscaleIp } from "./net.ts";
import { finishUpdate, installedMarker, restartService, serviceEnv, updatePackage } from "./package-update.ts";
import { localAddresses } from "./qr.ts";
import { unitPathForHome } from "./systemd.ts";
import { npmEnv, prepareGitUpdate } from "./update-all.ts";

export type UpdateStepKey = "pull" | "ci" | "service";

export interface UpdateStep {
  key: UpdateStepKey;
  label: string;
  command: string;
  args: string[];
}

/** Monta os passos de atualização (função pura testável). */
export function buildUpdatePlan(opts: {
  isMac: boolean;
  hasServicePlist: boolean;
  /** Linux: a unit do systemd existe. */
  hasSystemdUnit?: boolean;
  nodePath?: string;
  projectDir?: string;
}): UpdateStep[] {
  const nodePath = opts.nodePath ?? process.execPath;
  const projectDir = opts.projectDir ?? join(dirname(fileURLToPath(import.meta.url)), "..");
  const steps: UpdateStep[] = [
    { key: "pull", label: "Baixando atualizações (git pull --ff-only)", command: "git", args: ["pull", "--ff-only"] },
    { key: "ci", label: "Sincronizando dependências (npm ci)", command: "npm", args: ["ci"] },
  ];
  if ((opts.isMac && opts.hasServicePlist) || (!opts.isMac && opts.hasSystemdUnit)) {
    steps.push({
      key: "service",
      label: opts.isMac ? "Reiniciando serviço launchd" : "Reiniciando serviço systemd",
      command: nodePath,
      args: [join(projectDir, "src", "service.ts"), "install"],
    });
  }
  return steps;
}

/** O que fazer quando um passo falha (mensagem para pessoas, não stack trace). */
export function updateFailureHint(step: UpdateStepKey, platform: NodeJS.Platform = process.platform): string {
  switch (step) {
    case "pull":
      return [
        "Não foi possível baixar as atualizações (git pull --ff-only).",
        "Causas comuns: arquivos alterados localmente ou histórico diferente do GitHub.",
        "  • veja o que mudou:        git status",
        "  • guarde suas alterações:  git stash   (depois: git stash pop)",
        "e rode npm run update de novo. Sem internet? Tente quando a rede voltar.",
      ].join("\n");
    case "ci":
      return [
        "As atualizações foram baixadas, mas a instalação das dependências falhou (npm ci).",
        "Confira a internet e o Node (node -v precisa ser >= 23.6) e rode de novo: npm ci",
        ...(platform === "linux" ? ["No Linux o node-pty é compilado aqui: precisa de python3, make e g++ (Ubuntu/Debian: sudo apt install build-essential)."] : []),
        "Depois reinicie o serviço com: npm run service:install",
      ].join("\n");
    case "service":
      return [
        "O código foi atualizado, mas o serviço não reiniciou.",
        "Tente: npm run service:install   (ou o assistente completo: npm run setup)",
      ].join("\n");
  }
}

/** Lembrete de reinstalar o app no iPad quando a versão do projeto mudou. */
export function versionChangeHint(before: string | null, after: string | null): string | null {
  if (!before || !after || before === after) return null;
  return [
    `📱 A versão mudou de ${before} para ${after}.`,
    "   Atualize também o app no iPad: npm run ios:deploy (iPad no mesmo Wi-Fi e desbloqueado).",
  ].join("\n");
}

/** Aviso final quando o serviço foi atualizado com o Tailscale desligado (null = nada a dizer). */
export function tailscaleOffHint(hasService: boolean, addresses: string[]): string | null {
  if (!hasService || findTailscaleIp(addresses)) return null;
  return "⚠️ O Tailscale está desligado neste computador. Ligue-o para o iPad conseguir conectar.";
}

function readVersion(projectDir: string): string | null {
  try {
    const v = (JSON.parse(readFileSync(join(projectDir, "package.json"), "utf8")) as { version?: unknown }).version;
    return typeof v === "string" ? v : null;
  } catch {
    return null;
  }
}

async function runUpdate(): Promise<void> {
  const projectDir = join(dirname(fileURLToPath(import.meta.url)), "..");
  const isMac = process.platform === "darwin";
  const hasServicePlist = isMac && existsSync(plistPathForHome(homedir()));
  const hasSystemdUnit = process.platform === "linux" && existsSync(unitPathForHome(homedir()));
  const before = readVersion(projectDir);
  const previousEnv = serviceEnv(projectDir);

  let reason: string | null = null;
  try {
    console.log("\n→ Baixando atualizações…");
    const work = await prepareGitUpdate(projectDir, console.log, (next) => { execFileSync("npm", ["ci"], { cwd: next, env: npmEnv(), stdio: "inherit" }); });
    if (!work) { console.log("✅ Você já está na versão mais nova."); return; }
    const ok = await applyGitUpdate(projectDir, work,
      hasServicePlist || hasSystemdUnit ? () => restartService(projectDir, { previousEnv, nodePath: process.execPath, onFailure: (r) => { reason = r ?? reason; } }) : async () => true);
    if (!ok) {
      console.error(`\n❌ Não deu para atualizar. A versão anterior voltou.${reason ? `\n${reason}` : ""}\nSe um arquivo novo seu tem o mesmo nome de um da versão nova, mude o nome dele e tente de novo. Se o termpad não responder: npm run service:install`);
      process.exitCode = 1;
      return;
    }
  } catch (err) {
    console.error(`\n❌ ${(err as Error).message}`);
    if (process.platform === "linux" && /dependências/.test((err as Error).message)) console.error("No Linux o node-pty é compilado aqui: precisa de python3, make e g++ (Ubuntu/Debian: sudo apt install build-essential).");
    process.exitCode = 1;
    return;
  }
  console.log("\n✅ termpad atualizado com sucesso!");
  if (!hasServicePlist && !hasSystemdUnit) {
    console.log("   (Se o servidor estiver rodando manualmente com `npm start`, reinicie-o.)");
  }
  const offHint = tailscaleOffHint(hasServicePlist || hasSystemdUnit, localAddresses());
  if (offHint) console.log(`\n${offHint}`);
  const hint = versionChangeHint(before, readVersion(projectDir));
  if (hint) console.log(`\n${hint}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const projectDir = join(dirname(fileURLToPath(import.meta.url)), "..");
  const [flag, work] = process.argv.slice(2);
  if (!installedMarker(projectDir)) await runUpdate();
  else if (flag === "--aplicar" && work) {
    // Chamado por fora da aba, só pelo próprio update.
    process.exitCode = await finishUpdate(projectDir, work, console.log).then((ok) => (ok ? 0 : 1), (err: Error) => (console.log(`❌ ${err.message}`), 1));
  } else process.exitCode = await updatePackage(projectDir);
}
