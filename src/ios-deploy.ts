/**
 * Compila e instala (ou renova) o App Nativo Termpad no iPad via cabo USB ou Wi-Fi.
 * Uso: `npm run ios:deploy`
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export interface IosDevice {
  identifier: string;
  udid: string;
  name: string;
  platform: string;
  transport: string;
  /** Mac consegue falar com o aparelho agora (cabo ou mesmo Wi-Fi, desbloqueado). */
  reachable: boolean;
}

/**
 * Extrai dispositivos iOS/iPadOS físicos do JSON retornado por `xcrun devicectl list devices`.
 * Função pura testada em test/ios-deploy.test.ts.
 */
export function parseDevicectlDevices(rawJson: string): IosDevice[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return [];
  }
  const devices = (parsed as { result?: { devices?: unknown[] } })?.result?.devices;
  if (!Array.isArray(devices)) return [];

  const out: IosDevice[] = [];
  for (const item of devices) {
    const d = item as Record<string, any>;
    const platform = String(d?.hardwareProperties?.platform ?? "");
    if (platform !== "iOS" && platform !== "iPadOS") continue;
    const pairingState = String(d?.connectionProperties?.pairingState ?? "");
    if (pairingState && pairingState !== "paired") continue;

    const identifier = String(d?.identifier ?? "");
    const udid = String(d?.hardwareProperties?.udid ?? identifier);
    const name = String(d?.deviceProperties?.name ?? "iPad");
    const transport = String(d?.connectionProperties?.transportType ?? "unknown");
    const tunnelState = String(d?.connectionProperties?.tunnelState ?? "");
    // Pareado mas sem transporte (outra rede Wi-Fi, desligado) aparece como "unavailable".
    const reachable = tunnelState !== "unavailable" && (transport === "wired" || transport === "localNetwork");
    if (!identifier || !udid) continue;
    out.push({ identifier, udid, name, platform, transport, reachable });
  }
  return out;
}

/** Instruções quando falta ios/Config/Local.xcconfig (Team ID e Bundle ID pessoais). */
export function missingSigningConfigHelp(localConfigExists: boolean): string | null {
  if (localConfigExists) return null;
  return [
    "Falta a sua configuração de assinatura (ios/Config/Local.xcconfig).",
    "",
    "Crie uma vez, a partir do exemplo:",
    "  cp ios/Config/Local.xcconfig.example ios/Config/Local.xcconfig",
    "e preencha DEVELOPMENT_TEAM (Xcode → Settings → Accounts) e PRODUCT_BUNDLE_IDENTIFIER.",
    "Esse arquivo fica fora do Git, então seus dados nunca vão para o repositório.",
  ].join("\n");
}

/** Escolhe o aparelho para instalar: só os acessíveis, preferindo um iPad. */
export function pickDeployTarget(devices: IosDevice[]): IosDevice | null {
  const reachable = devices.filter((d) => d.reachable);
  return reachable.find((d) => /ipad/i.test(d.name)) ?? reachable[0] ?? null;
}

/** Explicação mostrada ANTES de compilar quando o iPad está pareado mas fora de alcance. */
export function unreachableDeviceHelp(name: string): string {
  return [
    `${name} está pareado, mas o Mac não consegue alcançá-lo agora.`,
    "",
    "Para instalar pelo Wi-Fi:",
    "  • deixe o Mac e o iPad no mesmo Wi-Fi (o Tailscale não serve para instalar);",
    "  • deixe o iPad desbloqueado, com a tela acesa;",
    "  • ou conecte o cabo USB-C.",
    "",
    "Confira com `xcrun devicectl list devices` (o estado deve ser available ou connected)",
    "e rode `npm run ios:deploy` de novo.",
  ].join("\n");
}

/** Lê a data de validade (ExpirationDate) de um perfil de provisionamento decodificado. */
export function parseProvisionExpiry(plistXml: string): Date | null {
  const m = /<key>ExpirationDate<\/key>\s*<date>([^<]+)<\/date>/.exec(plistXml);
  if (!m) return null;
  const d = new Date(m[1]!.trim());
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Frase sobre a validade do app instalado (conta Apple gratuita vence a cada 7 dias). */
export function describeProvisionExpiry(expiry: Date, now = new Date()): string {
  const date = expiry.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric" });
  const days = Math.floor((expiry.getTime() - now.getTime()) / 86_400_000);
  if (expiry.getTime() <= now.getTime()) {
    return `⚠️ A assinatura deste app venceu em ${date}. Rode \`npm run ios:deploy\` de novo.`;
  }
  const dias = `${days} ${days === 1 ? "dia" : "dias"}`;
  if (days <= 2) {
    return `⚠️ O app vence em ${date} (falta${days === 1 ? "" : "m"} ${dias}). Rode \`npm run ios:deploy\` antes disso, com o iPad no mesmo Wi-Fi.`;
  }
  return `O app vale até ${date} (faltam ${dias}). Renove com \`npm run ios:deploy\` antes disso.`;
}

/** Lê a validade do perfil embutido no app compilado (null se não conseguir). */
function readAppExpiry(appPath: string): Date | null {
  const profile = join(appPath, "embedded.mobileprovision");
  if (!existsSync(profile)) return null;
  try {
    const xml = execFileSync("/usr/bin/security", ["cms", "-D", "-i", profile], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    return parseProvisionExpiry(xml);
  } catch {
    return null;
  }
}

function listConnectedDevices(): IosDevice[] {
  const dir = mkdtempSync(join(tmpdir(), "termpad-dev-"));
  const outFile = join(dir, "devices.json");
  try {
    execFileSync("/usr/bin/xcrun", ["devicectl", "list", "devices", "--json-output", outFile], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    return parseDevicectlDevices(readFileSync(outFile, "utf8"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function deploy(): void {
  if (process.platform !== "darwin") {
    console.error("O deploy do app iPadOS exige um Mac com Xcode.");
    process.exit(1);
  }
  const projectDir = join(dirname(fileURLToPath(import.meta.url)), "..");
  const xcodeproj = join(projectDir, "ios", "Termpad.xcodeproj");
  const derivedData = join(projectDir, "ios", "build", "deploy");

  const signingHelp = missingSigningConfigHelp(existsSync(join(projectDir, "ios", "Config", "Local.xcconfig")));
  if (signingHelp) {
    console.error(signingHelp);
    process.exit(1);
  }

  let devices: IosDevice[];
  try {
    devices = listConnectedDevices();
  } catch {
    console.error("Não foi possível executar `xcrun devicectl`. Verifique se o Xcode está instalado.");
    process.exit(1);
  }

  if (devices.length === 0) {
    console.error("Nenhum iPad/iPhone pareado encontrado (cabo ou Wi-Fi).");
    console.error("\nComo habilitar instalação sem cabo (1 única vez):");
    console.error("  1. Conecte o iPad no Mac por cabo USB e abra o Xcode.");
    console.error("  2. Vá em Window → Devices and Simulators → selecione seu iPad.");
    console.error("  3. Marque 'Connect via network' e aguarde o ícone de rede aparecer.");
    console.error("  4. Depois pode desconectar o cabo e rodar `npm run ios:deploy` pelo Wi-Fi!\n");
    process.exit(1);
  }

  const target = pickDeployTarget(devices);
  if (!target) {
    const paired = devices.find((d) => /ipad/i.test(d.name)) ?? devices[0]!;
    console.error(unreachableDeviceHelp(paired.name));
    process.exit(1);
  }
  console.log(`Dispositivo encontrado: ${target.name} (${target.transport})`);
  console.log("Compilando Termpad para iPadOS…\n");

  execFileSync(
    "/usr/bin/xcodebuild",
    [
      "-project",
      xcodeproj,
      "-target",
      "Termpad",
      "-sdk",
      "iphoneos",
      "-configuration",
      "Debug",
      `SYMROOT=${join(derivedData, "Build", "Products")}`,
      "-allowProvisioningUpdates",
      "build",
    ],
    { stdio: "inherit" },
  );

  const appPath = join(derivedData, "Build", "Products", "Debug-iphoneos", "Termpad.app");
  if (!existsSync(appPath)) {
    console.error(`Build concluído, mas Termpad.app não foi encontrado em ${appPath}`);
    process.exit(1);
  }

  console.log(`\nInstalando em ${target.name}…`);
  execFileSync(
    "/usr/bin/xcrun",
    ["devicectl", "device", "install", "app", "--device", target.identifier, appPath],
    { stdio: "inherit" },
  );
  console.log(`\n✅ Termpad instalado/renovado em ${target.name}!`);
  const expiry = readAppExpiry(appPath);
  if (expiry) console.log(describeProvisionExpiry(expiry));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  deploy();
}
