/**
 * Instalador guiado e interativo do termpad (`npm run setup`).
 * Verifica ambiente, configura serviço (launchd no Mac, systemd no Linux) + Tailscale + drives em nuvem
 * e exibe o QR Code pronto para parear o iPad.
 */
import { detectIdioma, idioma, saveIdioma, savedIdioma, setIdioma, tr } from "./idioma.ts";
import { pairingFileFor } from "./pairing.ts";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { dirname, join, win32 } from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { loadOrCreateToken } from "./auth.ts";
import { loadConfig } from "./config.ts";
import { detectCloudDrives, linkCloudDrives } from "./drives.ts";
import { findTailscaleIp } from "./net.ts";
import { localAddresses, pickPrimaryAddress, printConnectionInfo } from "./qr.ts";
import { enableTailscaleHttps, findTailscaleCli } from "./tailscale-serve.ts";
import { CODEX_HOOK_EVENTS, codexHome, codexTrustHint, installTermpadHooks, SettingsFormatError, termpadHookCommandFor, termpadHooksInstalled } from "./notify-setup.ts";

export type TailscaleState = "connected" | "installed_disconnected" | "not_installed";

export interface SetupCheck {
  nodeMajor: number;
  nodeMinor: number;
  nodeOk: boolean;
  isMac: boolean;
  tailscaleIp: string | null;
  tailscaleState: TailscaleState;
  hasBrew: boolean;
  recommendedHost: string;
}

/** Avalia o ambiente atual (função pura para testes). */
export function evaluateSetupEnvironment(opts: {
  nodeVersion: string;
  platform: string;
  addresses: string[];
  tailscaleInstalled?: boolean;
  hasBrew?: boolean;
}): SetupCheck {
  const match = /^v?(\d+)\.(\d+)/.exec(opts.nodeVersion);
  const nodeMajor = Number(match?.[1] ?? 0);
  const nodeMinor = Number(match?.[2] ?? 0);
  const nodeOk = nodeMajor > 23 || (nodeMajor === 23 && nodeMinor >= 6);
  const tailscaleIp = findTailscaleIp(opts.addresses);
  const tailscaleState: TailscaleState = tailscaleIp
    ? "connected"
    : opts.tailscaleInstalled
      ? "installed_disconnected"
      : "not_installed";
  const recommendedHost = tailscaleIp ?? "127.0.0.1";
  return {
    nodeMajor,
    nodeMinor,
    nodeOk,
    isMac: opts.platform === "darwin",
    tailscaleIp,
    tailscaleState,
    hasBrew: Boolean(opts.hasBrew),
    recommendedHost,
  };
}

export type ClaudeNotifyResult = "installed" | "already" | "declined" | "no_claude" | "error";

/**
 * Passo dos avisos do Claude Code no instalador: pergunta e instala os 4 hooks (Stop,
 * Notification, PermissionRequest e UserPromptSubmit) em ~/.claude/settings.json, com backup. Sem o Claude Code neste Mac, só explica.
 * Nunca derruba o instalador: um settings.json quebrado vira um aviso com o que fazer.
 */
export async function setupClaudeNotify(opts: {
  claudeDir: string;
  projectDir: string;
  nodePath?: string;
  confirm: (question: string) => Promise<boolean>;
  log: (line: string) => void;
}): Promise<ClaudeNotifyResult> {
  const settingsFile = join(opts.claudeDir, "settings.json");
  const commandFor = termpadHookCommandFor(opts.projectDir, opts.nodePath);
  if (!existsSync(opts.claudeDir)) {
    opts.log(tr("   Claude Code não encontrado neste computador. Depois de instalar e abrir o Claude Code uma vez,", "   Claude Code was not found on this computer. After installing it and opening it once,"));
    opts.log(tr("   ligue os avisos pelo sino 🔕 no iPad ou rode: npm run notify:setup", "   turn on alerts with the 🔕 bell on the iPad or run: npm run notify:setup"));
    return "no_claude";
  }
  if (termpadHooksInstalled(settingsFile, commandFor)) {
    opts.log(tr("   ✅ Os avisos já estavam ligados no Claude Code.", "   ✅ Claude Code alerts were already on."));
    return "already";
  }
  opts.log(tr("   O iPad pode avisar quando o Claude terminar uma tarefa ou pedir sua aprovação,", "   The iPad can alert you when Claude finishes a task or asks for your approval,"));
  opts.log(tr("   mesmo bloqueado ou em outro app (só textos fixos, nunca o conteúdo da conversa).", "   even when locked or in another app (fixed texts only, never the conversation itself)."));
  opts.log(tr(`   Para isso o termpad acrescenta 4 hooks em ${settingsFile} (com backup; o resto fica igual).`, `   To do that, termpad adds 4 hooks to ${settingsFile} (with a backup; everything else stays the same).`));
  opts.log(tr("   Pedido de aprovação: o comando aparece só dentro do app, com Permitir uma vez / Negar.", "   Approval requests: the command is shown only inside the app, with Allow once / Deny."));
  opts.log(tr("   Só aprova ou nega se você tocar; a pergunta também fica no terminal; sem resposta em 90 s, nada é aprovado.", "   Nothing is approved or denied unless you tap; the question also stays in the terminal; after 90 s with no answer, nothing is approved."));
  if (!(await opts.confirm(tr("   Ligar os avisos do Claude Code?", "   Turn on Claude Code alerts?")))) {
    opts.log(tr("   Tudo bem. Dá para ligar depois pelo sino 🔕 no iPad ou com: npm run notify:setup", "   No problem. You can turn them on later with the 🔕 bell on the iPad or with: npm run notify:setup"));
    return "declined";
  }
  try {
    const r = installTermpadHooks(settingsFile, commandFor);
    opts.log(tr(`   ✅ Avisos ligados no Claude Code.${r.backup ? ` Backup: ${r.backup}` : ""}`, `   ✅ Claude Code alerts are on.${r.backup ? ` Backup: ${r.backup}` : ""}`));
    opts.log(tr("   No iPad, toque em “Ativar avisos” quando o termpad perguntar (ou no sino 🔕).", "   On the iPad, tap “Ativar avisos” (turn on alerts) when termpad asks, or the 🔕 bell."));
    return "installed";
  } catch (err) {
    if (err instanceof SettingsFormatError) {
      opts.log(tr(`   ⚠️ ${err.message}. Nada foi alterado; depois rode: npm run notify:setup`, `   ⚠️ ${err.message}. Nothing was changed; later run: npm run notify:setup`));
    } else {
      opts.log(tr(`   ⚠️ Não consegui ligar os avisos (${(err as Error).message}). Depois rode: npm run notify:setup`, `   ⚠️ Could not turn on alerts (${(err as Error).message}). Later run: npm run notify:setup`));
    }
    return "error";
  }
}

/**
 * Passo dos avisos do Codex no instalador: só se o Codex estiver neste Mac (pasta ~/.codex).
 * Acrescenta 3 hooks (PermissionRequest, Stop e UserPromptSubmit) em hooks.json, com backup. O de aprovação só
 * aprova ou nega se você tocar no iPad; a pergunta também fica no terminal; sem resposta em 90 s, nada é aprovado.
 * O Codex pede para você confiar neles uma vez.
 */
export async function setupCodexNotify(opts: {
  codexDir: string;
  projectDir: string;
  nodePath?: string;
  confirm: (question: string) => Promise<boolean>;
  log: (line: string) => void;
}): Promise<ClaudeNotifyResult> {
  const hooksFile = join(opts.codexDir, "hooks.json");
  const commandFor = termpadHookCommandFor(opts.projectDir, opts.nodePath);
  if (!existsSync(opts.codexDir)) return "no_claude"; // sem Codex: nada a dizer
  if (termpadHooksInstalled(hooksFile, commandFor, CODEX_HOOK_EVENTS)) {
    opts.log(tr("   ✅ Os avisos já estavam ligados no Codex.", "   ✅ Codex alerts were already on."));
    return "already";
  }
  opts.log(tr("   O Codex também está neste computador: ele pode avisar o iPad quando pedir aprovação ou terminar.", "   Codex is on this computer too: it can alert the iPad when it asks for approval or finishes."));
  opts.log(tr(`   O termpad acrescenta 3 hooks em ${hooksFile} (com backup). Só aprovam ou negam se você tocar no iPad;`, `   termpad adds 3 hooks to ${hooksFile} (with a backup). They only approve or deny if you tap on the iPad;`));
  opts.log(tr("   a pergunta também fica no terminal; sem resposta em 90 s, nada é aprovado. Nunca \"permitir sempre\".", "   the question also stays in the terminal; after 90 s with no answer, nothing is approved. Never \"always allow\"."));
  if (!(await opts.confirm(tr("   Ligar os avisos do Codex?", "   Turn on Codex alerts?")))) {
    opts.log(tr("   Tudo bem. Dá para ligar depois pelo sino 🔕 no iPad ou com: npm run notify:setup", "   No problem. You can turn them on later with the 🔕 bell on the iPad or with: npm run notify:setup"));
    return "declined";
  }
  try {
    const r = installTermpadHooks(hooksFile, commandFor, CODEX_HOOK_EVENTS);
    opts.log(tr(`   ✅ Avisos ligados no Codex.${r.backup ? ` Backup: ${r.backup}` : ""}`, `   ✅ Codex alerts are on.${r.backup ? ` Backup: ${r.backup}` : ""}`));
    opts.log(`   👉 ${codexTrustHint()}`);
    return "installed";
  } catch (err) {
    if (err instanceof SettingsFormatError) {
      opts.log(tr(`   ⚠️ ${err.message}. Nada foi alterado; depois rode: npm run notify:setup`, `   ⚠️ ${err.message}. Nothing was changed; later run: npm run notify:setup`));
    } else {
      opts.log(tr(`   ⚠️ Não consegui ligar os avisos do Codex (${(err as Error).message}). Depois rode: npm run notify:setup`, `   ⚠️ Could not turn on Codex alerts (${(err as Error).message}). Later run: npm run notify:setup`));
    }
    return "error";
  }
}

/** Próximos passos no iPad (o QR do fim do instalador vale 3 minutos e um aparelho). */
export function ipadNextSteps(httpsActive: boolean): string[] {
  const lines = [
    tr("=== Próximo passo no iPad ===", "=== Next step on the iPad ==="),
    tr("O QR acima vale 3 minutos e para UM aparelho. Expirou? Rode: npm run qr", "The QR above lasts 3 minutes and works for ONE device. Expired? Run: npm run qr"),
  ];
  if (httpsActive) {
    lines.push(
      tr("• Jeito recomendado (avisos com o iPad bloqueado, sem app extra):", "• Recommended (alerts while the iPad is locked, no extra app):"),
      tr("  1. Leia o QR com a Câmera do iPad: o termpad abre no Safari e mostra as boas-vindas.", "  1. Scan the QR with the iPad Camera: termpad opens in Safari with a welcome screen."),
      tr("  2. Toque em “Preparar ícone” → Compartilhar → Adicionar à Tela de Início.", "  2. Tap “Preparar ícone” (set up icon) → Share → Add to Home Screen."),
      tr("  3. Abra o ícone novo e toque em “Ativar avisos”.", "  3. Open the new icon and tap “Ativar avisos” (turn on alerts)."),
      tr("  Se o ícone pedir acesso: rode npm run qr e toque nele em “📷 Ler QR Code”.", "  If the icon asks for access: run npm run qr and tap “📷 Ler QR Code” (scan QR code) in it."),
    );
  } else {
    lines.push(
      tr("• Leia o QR com a Câmera do iPad (abre no Safari).", "• Scan the QR with the iPad Camera (it opens in Safari)."),
      tr("  Os avisos com o iPad bloqueado precisam do HTTPS do Tailscale (rode npm run setup de novo e aceite o passo 2).", "  Alerts while the iPad is locked need Tailscale HTTPS (run npm run setup again and accept step 2)."),
    );
  }
  lines.push(tr("• App nativo (atalhos Cmd+T/1..9): veja INSTALL.md ou rode `npm run ios:deploy`; leia o QR em Cmd+, → Escanear.", "• Native app (Cmd+T/1..9 shortcuts): see INSTALL.en.md or run `npm run ios:deploy`; scan the QR in Cmd+, → Escanear (scan)."));
  return lines;
}

function findExecutable(candidates: string[]): string | null {
  for (const p of candidates) {
    if (existsSync(p)) return p;
  }
  return null;
}

function isTailscaleInstalledOnMac(): boolean {
  return (
    existsSync("/Applications/Tailscale.app") ||
    findExecutable(["/opt/homebrew/bin/tailscale", "/usr/local/bin/tailscale"]) !== null
  );
}

/** O que o instalador mostra no Linux: detectado, nunca suposto. */
export function linuxHostLines(shell: string, exists: (p: string) => boolean = existsSync): string[] {
  const docker = ["/usr/bin/docker", "/usr/local/bin/docker", "/snap/bin/docker"].some(exists);
  const systemd = exists("/run/systemd/system");
  return [
    tr(`   - Shell:     ${shell}`, `   - Shell:     ${shell}`),
    tr(`   - Serviço:   ${systemd ? "systemd ✅" : "sem systemd ⚠️ (o termpad precisará ser iniciado à mão: npm start)"}`, `   - Service:   ${systemd ? "systemd ✅" : "no systemd ⚠️ (you will have to start termpad by hand: npm start)"}`),
    tr(`   - Docker:    ${docker ? "encontrado (opcional)" : "não encontrado (opcional, o termpad não precisa dele)"}`, `   - Docker:    ${docker ? "found (optional)" : "not found (optional, termpad does not need it)"}`),
  ];
}

/** Tailscale no Linux: instalar e conectar pedem administrador, então só mostramos os comandos. */
export function linuxTailscaleHint(state: TailscaleState): string[] {
  if (state === "connected") return [];
  if (state === "installed_disconnected") return [tr("   O Tailscale está instalado, mas desconectado. Conecte com:", "   Tailscale is installed but disconnected. Connect with:"), "     sudo tailscale up"];
  return [
    tr("   O Tailscale cria um túnel criptografado entre esta máquina e o iPad (funciona até no 4G/5G).", "   Tailscale creates an encrypted tunnel between this machine and the iPad (it even works on 4G/5G)."),
    tr("   Instale seguindo https://tailscale.com/download/linux e depois rode: sudo tailscale up", "   Install it from https://tailscale.com/download/linux and then run: sudo tailscale up"),
  ];
}

/** Tailscale no Windows: o programa dele instala e conecta; aqui só dizemos o que fazer. */
export function windowsTailscaleHint(state: TailscaleState): string[] {
  if (state === "connected") return [];
  if (state === "installed_disconnected") return [tr("   O Tailscale está instalado, mas desconectado. Abra o ícone dele perto do relógio e entre na sua conta.", "   Tailscale is installed but disconnected. Open its icon near the clock and sign in.")];
  return [
    tr("   O Tailscale cria um túnel criptografado entre este computador e o iPad (funciona até no 4G/5G).", "   Tailscale creates an encrypted tunnel between this computer and the iPad (it even works on 4G/5G)."),
    tr("   Instale por https://tailscale.com/download/windows e entre na sua conta.", "   Install it from https://tailscale.com/download/windows and sign in."),
  ];
}

/** O pacote do Windows não traz npm: o comando completo, com o endereço escolhido, para colar no PowerShell. */
export function windowsStartCommand(projectDir: string, host: string): string {
  return `$env:TERMPAD_HOST='${host}'; & '${win32.join(projectDir, "termpad.cmd").replaceAll("'", "''")}' start`;
}

async function runWizard(): Promise<void> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const askYesNo = async (question: string, defaultYes = true): Promise<boolean> => {
    const suffix = defaultYes ? tr(" [S/n]: ", " [Y/n]: ") : tr(" [s/N]: ", " [y/N]: ");
    const answer = (await rl.question(question + suffix)).trim().toLowerCase();
    if (!answer) return defaultYes;
    return answer.startsWith("s") || answer.startsWith("y");
  };

  try {
    console.log(tr("\n=== Instalador Guiado do termpad ===\n", "\n=== termpad guided setup ===\n"));
    const addresses = localAddresses();
    const isLinux = process.platform === "linux";
    const isWindows = process.platform === "win32";
    const brewPath = findExecutable(["/opt/homebrew/bin/brew", "/usr/local/bin/brew"]);
    const check = evaluateSetupEnvironment({
      nodeVersion: process.version,
      platform: process.platform,
      addresses,
      tailscaleInstalled: process.platform === "darwin" ? isTailscaleInstalledOnMac() : findTailscaleCli() !== null,
      hasBrew: brewPath !== null,
    });

    console.log(tr(`1) Ambiente detectado:`, `1) What I found:`));
    console.log(tr(`   - Node.js:   ${process.version} ${check.nodeOk ? "✅" : "⚠️ (recomendado >= 23.6)"}`, `   - Node.js:   ${process.version} ${check.nodeOk ? "✅" : "⚠️ (23.6 or newer recommended)"}`));
    console.log(tr(`   - Sistema:   ${process.platform} ${check.isMac ? "(macOS ✅)" : isLinux || isWindows ? "✅" : "(sem serviço automático)"}`, `   - System:    ${process.platform} ${check.isMac ? "(macOS ✅)" : isLinux || isWindows ? "✅" : "(no automatic service)"}`));
    const tsStatus =
      check.tailscaleState === "connected"
        ? tr(`conectado (${check.tailscaleIp}) ✅`, `connected (${check.tailscaleIp}) ✅`)
        : check.tailscaleState === "installed_disconnected"
          ? tr("instalado, mas desconectado ⚠️", "installed but disconnected ⚠️")
          : tr("não instalado ⚠️", "not installed ⚠️");
    console.log(`   - Tailscale: ${tsStatus}`);
    if (isLinux) for (const line of linuxHostLines(loadConfig().shell)) console.log(line);

    if (!check.nodeOk) {
      console.error(tr(`\nAtualize o Node.js para >= 23.6 (${isLinux ? "https://nodejs.org/en/download" : "ex.: brew install node"}) e rode npm run setup novamente.`, `\nUpdate Node.js to 23.6 or newer (${isLinux ? "https://nodejs.org/en/download" : "e.g. brew install node"}) and run npm run setup again.`));
      process.exit(1);
    }

    let tailscaleIp = check.tailscaleIp;
    if (!tailscaleIp && check.isMac) {
      if (check.tailscaleState === "not_installed") {
        console.log(tr("\n   O Tailscale cria um túnel criptografado entre seu Mac e o iPad (funciona até no 4G/5G).", "\n   Tailscale creates an encrypted tunnel between your Mac and the iPad (it even works on 4G/5G)."));
        if (brewPath && (await askYesNo(tr("   Deseja instalar o Tailscale agora via Homebrew?", "   Install Tailscale now with Homebrew?"), true))) {
          console.log(tr("\n   Instalando Tailscale (brew install --cask tailscale)…", "\n   Installing Tailscale (brew install --cask tailscale)…"));
          try {
            execFileSync(brewPath, ["install", "--cask", "tailscale"], { stdio: "inherit" });
            execFileSync("/usr/bin/open", ["-a", "Tailscale"], { stdio: "ignore" });
            await rl.question(tr("\n   Faça login no Tailscale que acabou de abrir e aperte Enter para continuar… ", "\n   Sign in to Tailscale, which just opened, and press Enter to continue… "));
            tailscaleIp = findTailscaleIp(localAddresses());
          } catch {
            console.log(tr("   Não foi possível instalar via Homebrew automaticamente.", "   Homebrew could not install it."));
            console.log(tr("   Baixe direto em: https://tailscale.com/download/mac", "   Download it from: https://tailscale.com/download/mac"));
          }
        } else {
          console.log(tr("   Link direto para baixar o Tailscale no Mac: https://tailscale.com/download/mac", "   Download Tailscale for the Mac: https://tailscale.com/download/mac"));
          console.log(tr("   No iPad: baixe 'Tailscale' na App Store e entre com a mesma conta.", "   On the iPad: get 'Tailscale' from the App Store and sign in with the same account."));
        }
      } else if (check.tailscaleState === "installed_disconnected") {
        if (await askYesNo(tr("\n   O Tailscale está instalado mas desconectado. Abrir o Tailscale agora?", "\n   Tailscale is installed but disconnected. Open Tailscale now?"), true)) {
          try {
            execFileSync("/usr/bin/open", ["-a", "Tailscale"], { stdio: "ignore" });
          } catch {}
          await rl.question(tr("   Conecte o Tailscale na barra superior do Mac e aperte Enter para continuar… ", "   Connect Tailscale from the Mac menu bar and press Enter to continue… "));
          tailscaleIp = findTailscaleIp(localAddresses());
        }
      }
    }

    if (!tailscaleIp && (isLinux || isWindows)) {
      console.log(`\n${(isWindows ? windowsTailscaleHint : linuxTailscaleHint)(check.tailscaleState).join("\n")}`);
      await rl.question(tr("   Aperte Enter depois de conectar (ou para continuar sem o Tailscale)… ", "   Press Enter once connected (or to continue without Tailscale)… "));
      tailscaleIp = findTailscaleIp(localAddresses());
    }

    let chosenHost = "127.0.0.1";
    let httpsDnsName: string | null = null;
    if (tailscaleIp) {
      if (findTailscaleCli()) {
        const useHttps = await askYesNo(
          tr("\n2) Ativar HTTPS automático com certificado válido via `tailscale serve --https=443`? (Recomendado: TLS ponta a ponta + PWA completo)", "\n2) Turn on automatic HTTPS with a valid certificate through `tailscale serve --https=443`? (Recommended: end-to-end TLS + full web app)"),
          true,
        );
        if (useHttps) {
          const port = loadConfig().port;
          const res = enableTailscaleHttps(port);
          if (res.ok) {
            httpsDnsName = res.dnsName;
            chosenHost = "127.0.0.1";
            console.log(tr(`   ✅ HTTPS ativo em https://${httpsDnsName} (proxying 127.0.0.1:${port})`, `   ✅ HTTPS is on at https://${httpsDnsName} (proxying 127.0.0.1:${port})`));
          } else {
            console.log(tr(`   ⚠️ Não foi possível ativar tailscale serve automaticamente: ${res.reason}`, `   ⚠️ Could not turn on tailscale serve: ${res.reason}`));
            if (isLinux) {
              console.log(tr("      No Linux, a sua conta precisa de permissão para mexer no Tailscale. Se for esse o caso, rode e tente de novo:", "      On Linux, your account needs permission to change Tailscale. If that is the problem, run this and try again:"));
              console.log(`      sudo tailscale set --operator=${userInfo().username}`);
            }
          }
        }
      }
      if (!httpsDnsName) {
        const lockTailscale = await askYesNo(
          tr(`\n2) Restringir o termpad APENAS ao Tailscale (${tailscaleIp})? (Recomendado: fica invisível em Wi-Fi público)`, `\n2) Allow termpad ONLY through Tailscale (${tailscaleIp})? (Recommended: invisible on public Wi-Fi)`),
          true,
        );
        chosenHost = lockTailscale ? tailscaleIp : "0.0.0.0";
      }
    } else {
      const exposeLan = await askYesNo(
        tr("\n2) Tailscale não detectado. Expor na rede Wi-Fi local (0.0.0.0, sem criptografia HTTP)? (Não = apenas 127.0.0.1)", "\n2) Tailscale not found. Open termpad to the local Wi-Fi (0.0.0.0, unencrypted HTTP)? (No = only 127.0.0.1)"),
        false,
      );
      chosenHost = exposeLan ? "0.0.0.0" : "127.0.0.1";
    }

    const home = homedir();
    // No Windows, criar atalho de pasta pede administrador, e o Explorador já mostra os drives.
    const drives = isWindows ? [] : detectCloudDrives(home);
    if (drives.length > 0) {
      console.log(tr(`\n3) Drives em nuvem encontrados: ${drives.map((d) => d.label).join(", ")}`, `\n3) Cloud drives found: ${drives.map((d) => d.label).join(", ")}`));
      if (await askYesNo(tr("   Criar atalhos rápidos em ~/termpad-drives/ para usar no terminal?", "   Create shortcuts in ~/termpad-drives/ to use in the terminal?"), true)) {
        linkCloudDrives(home);
        console.log(tr("   ✅ Drives vinculados em ~/termpad-drives/", "   ✅ Drives linked in ~/termpad-drives/"));
      }
    }

    const projectDir = join(dirname(fileURLToPath(import.meta.url)), "..");
    console.log(tr("\n4) Avisos do Claude Code (e do Codex) no iPad", "\n4) Claude Code (and Codex) alerts on the iPad"));
    await setupClaudeNotify({
      claudeDir: join(home, ".claude"),
      projectDir,
      confirm: (q) => askYesNo(q, true),
      log: (line) => console.log(line),
    });
    await setupCodexNotify({
      codexDir: codexHome(process.env, home),
      projectDir,
      confirm: (q) => askYesNo(q, true),
      log: (line) => console.log(line),
    });

    if (check.isMac || isWindows || (isLinux && existsSync("/run/systemd/system"))) {
      const installSvc = await askYesNo(
        check.isMac
          ? tr("\n5) Instalar serviço automático (launchd + caffeinate) para o termpad ligar sozinho com o Mac?", "\n5) Install the automatic service (launchd + caffeinate) so termpad starts with the Mac?")
          : isWindows
            ? tr("\n5) Ligar o termpad sozinho quando você entrar nesta conta do Windows (sem administrador)?", "\n5) Start termpad by itself when you sign in to this Windows account (no administrator)?")
            : tr("\n5) Instalar serviço automático (systemd da sua conta, sem sudo) para o termpad ligar sozinho com a máquina?", "\n5) Install the automatic service (your account's systemd, no sudo) so termpad starts with this machine?"),
        true,
      );
      if (installSvc) {
        const svcEnv: Record<string, string | undefined> = { ...process.env, TERMPAD_HOST: chosenHost };
        if (httpsDnsName) svcEnv.TERMPAD_PUBLIC_URL = `https://${httpsDnsName}`;
        else delete svcEnv.TERMPAD_PUBLIC_URL;
        execFileSync(process.execPath, [join(projectDir, "src", "service.ts"), "install"], {
          stdio: "inherit",
          env: svcEnv,
        });
      } else {
        const config = loadConfig({ ...process.env, TERMPAD_HOST: chosenHost });
        const token = config.token ?? loadOrCreateToken(config.tokenFile);
        const start = isWindows ? windowsStartCommand(projectDir, chosenHost) : "npm start";
        console.log(tr(`\nPara iniciar manualmente quando quiser, rode: \`${start}\`.\n`, `\nTo start it by hand whenever you want, run: \`${start}\`.\n`));
        await printConnectionInfo({ host: chosenHost, port: config.port, token, httpsDnsName, pairingFile: pairingFileFor(config.tokenFile), openWindow: true });
      }
    } else {
      const config = loadConfig({ ...process.env, TERMPAD_HOST: chosenHost });
      const token = config.token ?? loadOrCreateToken(config.tokenFile);
      const primary = pickPrimaryAddress(addresses);
      console.log(tr(`\nTudo pronto! Rode \`npm start\` para iniciar (host principal: ${primary ?? chosenHost}).\n`, `\nAll set! Run \`npm start\` to start (main host: ${primary ?? chosenHost}).\n`));
      await printConnectionInfo({ host: chosenHost, port: config.port, token, httpsDnsName, pairingFile: pairingFileFor(config.tokenFile), openWindow: true });
    }

    console.log(`\n${ipadNextSteps(Boolean(httpsDnsName)).join("\n")}\n`);
  } finally {
    rl.close();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  setIdioma(detectIdioma(process.env, savedIdioma()));
  saveIdioma(idioma());
  await runWizard();
}
