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
    if (!identifier || !udid) continue;
    out.push({ identifier, udid, name, platform, transport });
  }
  return out;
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

  const target = devices.find((d) => /ipad/i.test(d.name)) ?? devices[0]!;
  console.log(`Dispositivo encontrado: ${target.name} (${target.transport})`);
  console.log("Compilando Termpad para iPadOS…\n");

  execFileSync(
    "/usr/bin/xcodebuild",
    [
      "-project",
      xcodeproj,
      "-target",
      "Termpad",
      "-configuration",
      "Debug",
      "-destination",
      `id=${target.udid}`,
      "-derivedDataPath",
      derivedData,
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
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  deploy();
}
