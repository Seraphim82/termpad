/**
 * Instalador guiado e interativo do termpad (`npm run setup`).
 * Verifica ambiente, configura serviço (launchd no Mac, systemd no Linux) + Tailscale + drives em nuvem
 * e exibe o QR Code pronto para parear o iPad.
 */
import { pairingFileFor } from "./pairing.ts";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { loadOrCreateToken } from "./auth.ts";
import { loadConfig } from "./config.ts";
import { detectCloudDrives, linkCloudDrives } from "./drives.ts";
import { findTailscaleIp } from "./net.ts";
import { localAddresses, pickPrimaryAddress, printConnectionInfo } from "./qr.ts";
import { enableTailscaleHttps, findTailscaleCli } from "./tailscale-serve.ts";
import { CODEX_HOOK_EVENTS, CODEX_TRUST_HINT, codexHome, installTermpadHooks, SettingsFormatError, termpadHookCommandFor, termpadHooksInstalled } from "./notify-setup.ts";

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
    opts.log("   Claude Code não encontrado neste computador. Depois de instalar e abrir o Claude Code uma vez,");
    opts.log("   ligue os avisos pelo sino 🔕 no iPad ou rode: npm run notify:setup");
    return "no_claude";
  }
  if (termpadHooksInstalled(settingsFile, commandFor)) {
    opts.log("   ✅ Os avisos já estavam ligados no Claude Code.");
    return "already";
  }
  opts.log("   O iPad pode avisar quando o Claude terminar uma tarefa ou pedir sua aprovação,");
  opts.log("   mesmo bloqueado ou em outro app (só textos fixos, nunca o conteúdo da conversa).");
  opts.log(`   Para isso o termpad acrescenta 4 hooks em ${settingsFile} (com backup; o resto fica igual).`);
  opts.log("   Pedido de aprovação: o comando aparece só dentro do app, com Permitir uma vez / Negar.");
  opts.log("   Só aprova ou nega se você tocar; a pergunta também fica no terminal; sem resposta em 90 s, nada é aprovado.");
  if (!(await opts.confirm("   Ligar os avisos do Claude Code?"))) {
    opts.log("   Tudo bem. Dá para ligar depois pelo sino 🔕 no iPad ou com: npm run notify:setup");
    return "declined";
  }
  try {
    const r = installTermpadHooks(settingsFile, commandFor);
    opts.log(`   ✅ Avisos ligados no Claude Code.${r.backup ? ` Backup: ${r.backup}` : ""}`);
    opts.log("   No iPad, toque em “Ativar avisos” quando o termpad perguntar (ou no sino 🔕).");
    return "installed";
  } catch (err) {
    if (err instanceof SettingsFormatError) {
      opts.log(`   ⚠️ ${err.message}. Nada foi alterado; depois rode: npm run notify:setup`);
    } else {
      opts.log(`   ⚠️ Não consegui ligar os avisos (${(err as Error).message}). Depois rode: npm run notify:setup`);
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
    opts.log("   ✅ Os avisos já estavam ligados no Codex.");
    return "already";
  }
  opts.log("   O Codex também está neste computador: ele pode avisar o iPad quando pedir aprovação ou terminar.");
  opts.log(`   O termpad acrescenta 3 hooks em ${hooksFile} (com backup). Só aprovam ou negam se você tocar no iPad;`);
  opts.log("   a pergunta também fica no terminal; sem resposta em 90 s, nada é aprovado. Nunca \"permitir sempre\".");
  if (!(await opts.confirm("   Ligar os avisos do Codex?"))) {
    opts.log("   Tudo bem. Dá para ligar depois pelo sino 🔕 no iPad ou com: npm run notify:setup");
    return "declined";
  }
  try {
    const r = installTermpadHooks(hooksFile, commandFor, CODEX_HOOK_EVENTS);
    opts.log(`   ✅ Avisos ligados no Codex.${r.backup ? ` Backup: ${r.backup}` : ""}`);
    opts.log(`   👉 ${CODEX_TRUST_HINT}`);
    return "installed";
  } catch (err) {
    if (err instanceof SettingsFormatError) {
      opts.log(`   ⚠️ ${err.message}. Nada foi alterado; depois rode: npm run notify:setup`);
    } else {
      opts.log(`   ⚠️ Não consegui ligar os avisos do Codex (${(err as Error).message}). Depois rode: npm run notify:setup`);
    }
    return "error";
  }
}

/** Próximos passos no iPad (o QR do fim do instalador vale 3 minutos e um aparelho). */
export function ipadNextSteps(httpsActive: boolean): string[] {
  const lines = [
    "=== Próximo passo no iPad ===",
    "O QR acima vale 3 minutos e para UM aparelho. Expirou? Rode: npm run qr",
  ];
  if (httpsActive) {
    lines.push(
      "• Jeito recomendado (avisos com o iPad bloqueado, sem app extra):",
      "  1. Leia o QR com a Câmera do iPad: o termpad abre no Safari e mostra as boas-vindas.",
      "  2. Toque em “Preparar ícone” → Compartilhar → Adicionar à Tela de Início.",
      "  3. Abra o ícone novo e toque em “Ativar avisos”.",
      "  Se o ícone pedir acesso: rode npm run qr e toque nele em “📷 Ler QR Code”.",
    );
  } else {
    lines.push(
      "• Leia o QR com a Câmera do iPad (abre no Safari).",
      "  Os avisos com o iPad bloqueado precisam do HTTPS do Tailscale (rode npm run setup de novo e aceite o passo 2).",
    );
  }
  lines.push("• App nativo (atalhos Cmd+T/1..9): veja INSTALL.md ou rode `npm run ios:deploy`; leia o QR em Cmd+, → Escanear.");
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
    `   - Shell:     ${shell}`,
    `   - Serviço:   ${systemd ? "systemd ✅" : "sem systemd ⚠️ (o termpad precisará ser iniciado à mão: npm start)"}`,
    `   - Docker:    ${docker ? "encontrado (opcional)" : "não encontrado (opcional, o termpad não precisa dele)"}`,
  ];
}

/** Tailscale no Linux: instalar e conectar pedem administrador, então só mostramos os comandos. */
export function linuxTailscaleHint(state: TailscaleState): string[] {
  if (state === "connected") return [];
  if (state === "installed_disconnected") return ["   O Tailscale está instalado, mas desconectado. Conecte com:", "     sudo tailscale up"];
  return [
    "   O Tailscale cria um túnel criptografado entre esta máquina e o iPad (funciona até no 4G/5G).",
    "   Instale seguindo https://tailscale.com/download/linux e depois rode: sudo tailscale up",
  ];
}

async function runWizard(): Promise<void> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const askYesNo = async (question: string, defaultYes = true): Promise<boolean> => {
    const suffix = defaultYes ? " [S/n]: " : " [s/N]: ";
    const answer = (await rl.question(question + suffix)).trim().toLowerCase();
    if (!answer) return defaultYes;
    return answer.startsWith("s") || answer.startsWith("y");
  };

  try {
    console.log("\n=== Instalador Guiado do termpad ===\n");
    const addresses = localAddresses();
    const isLinux = process.platform === "linux";
    const brewPath = findExecutable(["/opt/homebrew/bin/brew", "/usr/local/bin/brew"]);
    const check = evaluateSetupEnvironment({
      nodeVersion: process.version,
      platform: process.platform,
      addresses,
      tailscaleInstalled: process.platform === "darwin" ? isTailscaleInstalledOnMac() : findTailscaleCli() !== null,
      hasBrew: brewPath !== null,
    });

    console.log(`1) Ambiente detectado:`);
    console.log(`   - Node.js:   ${process.version} ${check.nodeOk ? "✅" : "⚠️ (recomendado >= 23.6)"}`);
    console.log(`   - Sistema:   ${process.platform} ${check.isMac ? "(macOS ✅)" : isLinux ? "✅" : "(sem serviço automático)"}`);
    const tsStatus =
      check.tailscaleState === "connected"
        ? `conectado (${check.tailscaleIp}) ✅`
        : check.tailscaleState === "installed_disconnected"
          ? "instalado, mas desconectado ⚠️"
          : "não instalado ⚠️";
    console.log(`   - Tailscale: ${tsStatus}`);
    if (isLinux) for (const line of linuxHostLines(loadConfig().shell)) console.log(line);

    if (!check.nodeOk) {
      console.error(`\nAtualize o Node.js para >= 23.6 (${isLinux ? "https://nodejs.org/en/download" : "ex.: brew install node"}) e rode npm run setup novamente.`);
      process.exit(1);
    }

    let tailscaleIp = check.tailscaleIp;
    if (!tailscaleIp && check.isMac) {
      if (check.tailscaleState === "not_installed") {
        console.log("\n   O Tailscale cria um túnel criptografado entre seu Mac e o iPad (funciona até no 4G/5G).");
        if (brewPath && (await askYesNo("   Deseja instalar o Tailscale agora via Homebrew?", true))) {
          console.log("\n   Instalando Tailscale (brew install --cask tailscale)…");
          try {
            execFileSync(brewPath, ["install", "--cask", "tailscale"], { stdio: "inherit" });
            execFileSync("/usr/bin/open", ["-a", "Tailscale"], { stdio: "ignore" });
            await rl.question("\n   Faça login no Tailscale que acabou de abrir e aperte Enter para continuar… ");
            tailscaleIp = findTailscaleIp(localAddresses());
          } catch {
            console.log("   Não foi possível instalar via Homebrew automaticamente.");
            console.log("   Baixe direto em: https://tailscale.com/download/mac");
          }
        } else {
          console.log("   Link direto para baixar o Tailscale no Mac: https://tailscale.com/download/mac");
          console.log("   No iPad: baixe 'Tailscale' na App Store e entre com a mesma conta.");
        }
      } else if (check.tailscaleState === "installed_disconnected") {
        if (await askYesNo("\n   O Tailscale está instalado mas desconectado. Abrir o Tailscale agora?", true)) {
          try {
            execFileSync("/usr/bin/open", ["-a", "Tailscale"], { stdio: "ignore" });
          } catch {}
          await rl.question("   Conecte o Tailscale na barra superior do Mac e aperte Enter para continuar… ");
          tailscaleIp = findTailscaleIp(localAddresses());
        }
      }
    }

    if (!tailscaleIp && isLinux) {
      console.log(`\n${linuxTailscaleHint(check.tailscaleState).join("\n")}`);
      await rl.question("   Aperte Enter depois de conectar (ou para continuar sem o Tailscale)… ");
      tailscaleIp = findTailscaleIp(localAddresses());
    }

    let chosenHost = "127.0.0.1";
    let httpsDnsName: string | null = null;
    if (tailscaleIp) {
      if (findTailscaleCli()) {
        const useHttps = await askYesNo(
          "\n2) Ativar HTTPS automático com certificado válido via `tailscale serve --https=443`? (Recomendado: TLS ponta a ponta + PWA completo)",
          true,
        );
        if (useHttps) {
          const port = loadConfig().port;
          const res = enableTailscaleHttps(port);
          if (res.ok) {
            httpsDnsName = res.dnsName;
            chosenHost = "127.0.0.1";
            console.log(`   ✅ HTTPS ativo em https://${httpsDnsName} (proxying 127.0.0.1:${port})`);
          } else {
            console.log(`   ⚠️ Não foi possível ativar tailscale serve automaticamente: ${res.reason}`);
            if (isLinux) {
              console.log("      No Linux, a sua conta precisa de permissão para mexer no Tailscale. Se for esse o caso, rode e tente de novo:");
              console.log(`      sudo tailscale set --operator=${userInfo().username}`);
            }
          }
        }
      }
      if (!httpsDnsName) {
        const lockTailscale = await askYesNo(
          `\n2) Restringir o termpad APENAS ao Tailscale (${tailscaleIp})? (Recomendado: fica invisível em Wi-Fi público)`,
          true,
        );
        chosenHost = lockTailscale ? tailscaleIp : "0.0.0.0";
      }
    } else {
      const exposeLan = await askYesNo(
        "\n2) Tailscale não detectado. Expor na rede Wi-Fi local (0.0.0.0, sem criptografia HTTP)? (Não = apenas 127.0.0.1)",
        false,
      );
      chosenHost = exposeLan ? "0.0.0.0" : "127.0.0.1";
    }

    const home = homedir();
    const drives = detectCloudDrives(home);
    if (drives.length > 0) {
      console.log(`\n3) Drives em nuvem encontrados: ${drives.map((d) => d.label).join(", ")}`);
      if (await askYesNo("   Criar atalhos rápidos em ~/termpad-drives/ para usar no terminal?", true)) {
        linkCloudDrives(home);
        console.log("   ✅ Drives vinculados em ~/termpad-drives/");
      }
    }

    const projectDir = join(dirname(fileURLToPath(import.meta.url)), "..");
    console.log("\n4) Avisos do Claude Code (e do Codex) no iPad");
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

    if (check.isMac || (isLinux && existsSync("/run/systemd/system"))) {
      const installSvc = await askYesNo(
        check.isMac
          ? "\n5) Instalar serviço automático (launchd + caffeinate) para o termpad ligar sozinho com o Mac?"
          : "\n5) Instalar serviço automático (systemd da sua conta, sem sudo) para o termpad ligar sozinho com a máquina?",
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
        console.log("\nPara iniciar manualmente quando quiser, rode: `npm start`.\n");
        await printConnectionInfo({ host: chosenHost, port: config.port, token, httpsDnsName, pairingFile: pairingFileFor(config.tokenFile), openWindow: true });
      }
    } else {
      const config = loadConfig({ ...process.env, TERMPAD_HOST: chosenHost });
      const token = config.token ?? loadOrCreateToken(config.tokenFile);
      const primary = pickPrimaryAddress(addresses);
      console.log(`\nTudo pronto! Rode \`npm start\` para iniciar (host principal: ${primary ?? chosenHost}).\n`);
      await printConnectionInfo({ host: chosenHost, port: config.port, token, httpsDnsName, pairingFile: pairingFileFor(config.tokenFile), openWindow: true });
    }

    console.log(`\n${ipadNextSteps(Boolean(httpsDnsName)).join("\n")}\n`);
  } finally {
    rl.close();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await runWizard();
}
