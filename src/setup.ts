/**
 * Instalador guiado e interativo do termpad (`npm run setup`).
 * Verifica ambiente, configura serviço launchd + Tailscale + drives em nuvem
 * e exibe o QR Code pronto para parear o iPad.
 */
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { loadOrCreateToken } from "./auth.ts";
import { loadConfig } from "./config.ts";
import { detectCloudDrives, linkCloudDrives } from "./drives.ts";
import { findTailscaleIp } from "./net.ts";
import { localAddresses, pickPrimaryAddress, printConnectionInfo } from "./qr.ts";
import { enableTailscaleHttps, findTailscaleCli } from "./tailscale-serve.ts";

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
    const brewPath = findExecutable(["/opt/homebrew/bin/brew", "/usr/local/bin/brew"]);
    const check = evaluateSetupEnvironment({
      nodeVersion: process.version,
      platform: process.platform,
      addresses,
      tailscaleInstalled: process.platform === "darwin" ? isTailscaleInstalledOnMac() : false,
      hasBrew: brewPath !== null,
    });

    console.log(`1) Ambiente detectado:`);
    console.log(`   - Node.js:   ${process.version} ${check.nodeOk ? "✅" : "⚠️ (recomendado >= 23.6)"}`);
    console.log(`   - Sistema:   ${process.platform} ${check.isMac ? "(macOS ✅)" : "(sem launchd)"}`);
    const tsStatus =
      check.tailscaleState === "connected"
        ? `conectado (${check.tailscaleIp}) ✅`
        : check.tailscaleState === "installed_disconnected"
          ? "instalado, mas desconectado ⚠️"
          : "não instalado ⚠️";
    console.log(`   - Tailscale: ${tsStatus}`);

    if (!check.nodeOk) {
      console.error("\nAtualize o Node.js para >= 23.6 (ex.: `brew install node`) e rode `npm run setup` novamente.");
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
    if (check.isMac) {
      const installSvc = await askYesNo(
        "\n4) Instalar serviço automático (launchd + caffeinate) para o termpad ligar sozinho com o Mac?",
        true,
      );
      if (installSvc) {
        execFileSync(process.execPath, [join(projectDir, "src", "service.ts"), "install"], {
          stdio: "inherit",
          env: { ...process.env, TERMPAD_HOST: chosenHost },
        });
        if (httpsDnsName) {
          const config = loadConfig({ ...process.env, TERMPAD_HOST: chosenHost });
          const token = config.token ?? loadOrCreateToken(config.tokenFile);
          console.log("\nQR Code HTTPS (Tailscale Serve):\n");
          await printConnectionInfo({ host: chosenHost, port: config.port, token, httpsDnsName });
        }
      } else {
        const config = loadConfig({ ...process.env, TERMPAD_HOST: chosenHost });
        const token = config.token ?? loadOrCreateToken(config.tokenFile);
        console.log("\nPara iniciar manualmente quando quiser, rode: `npm start`.\n");
        await printConnectionInfo({ host: chosenHost, port: config.port, token, httpsDnsName });
      }
    } else {
      const config = loadConfig({ ...process.env, TERMPAD_HOST: chosenHost });
      const token = config.token ?? loadOrCreateToken(config.tokenFile);
      const primary = pickPrimaryAddress(addresses);
      console.log(`\nTudo pronto! Rode \`npm start\` para iniciar (host principal: ${primary ?? chosenHost}).\n`);
      await printConnectionInfo({ host: chosenHost, port: config.port, token, httpsDnsName });
    }

    console.log("\n=== Próximo passo no iPad ===");
    console.log("• Modo PWA (sem Xcode e nunca expira): escaneie o QR Code no Safari → Compartilhar → Adicionar à Tela de Início.");
    console.log("• Modo App Nativo iPadOS (atalhos Cmd+T/1..9, QR scanner, notificações): veja INSTALL.md ou rode `npm run ios:deploy`.\n");
  } finally {
    rl.close();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await runWizard();
}
