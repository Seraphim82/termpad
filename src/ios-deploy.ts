/**
 * Compila e instala (ou renova) o App Nativo Termpad no iPad via cabo USB ou Wi-Fi.
 * Uso: `npm run ios:deploy` (com `-- --renovar`, pede uma assinatura nova mesmo longe do vencimento)
 */
import { tr } from "./idioma.ts";
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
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
    tr("Falta a sua configuração de assinatura (ios/Config/Local.xcconfig).", "Your signing settings are missing (ios/Config/Local.xcconfig)."),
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
    tr(`${name} está pareado, mas o Mac não consegue alcançá-lo agora.`, `${name} is paired, but the Mac cannot reach it right now.`),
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
  if (shouldForceRenewal(expiry, now)) {
    return `⚠️ O app vence em ${date} (falta${days === 1 ? "" : "m"} ${dias}). Rode \`npm run ios:deploy\` antes disso, com o iPad no mesmo Wi-Fi.`;
  }
  return `O app vale até ${date} (faltam ${dias}). Nas últimas 48 h, \`npm run ios:deploy\` renova sozinho; antes disso, use \`npm run ios:deploy -- --renovar\`.`;
}

/** Lê a validade do perfil embutido no app compilado (null se não conseguir). */
function readAppExpiry(appPath: string): Date | null {
  const profile = join(appPath, "embedded.mobileprovision");
  return existsSync(profile) ? parseProvisionExpiry(readProfile(profile)) : null;
}

/** Limites de cada etapa: sem eles, uma busca travada ficava para sempre "em andamento" (23/12/2026). */
export const LIST_TIMEOUT_MS = 30_000;
const BUILD_TIMEOUT_MS = 10 * 60_000;
const INSTALL_TIMEOUT_MS = 3 * 60_000;
/** Perto do vencimento o Xcode reaproveita o perfil velho; faltando até isso, pedimos um novo. */
export const FORCE_RENEW_WITHIN_MS = 48 * 60 * 60 * 1000;

/** Resultado da última reinstalação, em ~/.termpad/ios-deploy.json (sobrevive a reiniciar o serviço). */
export interface DeployResult {
  finishedAt: string;
  ok: boolean;
  expiresAt: string | null;
  message: string;
}

export function parseDeployResult(raw: string): DeployResult | null {
  try {
    const r = JSON.parse(raw) as Partial<DeployResult>;
    if (typeof r.finishedAt !== "string" || Number.isNaN(Date.parse(r.finishedAt))) return null;
    if (typeof r.ok !== "boolean" || typeof r.message !== "string") return null;
    const expiresAt = typeof r.expiresAt === "string" && !Number.isNaN(Date.parse(r.expiresAt)) ? r.expiresAt : null;
    return { finishedAt: r.finishedAt, ok: r.ok, expiresAt, message: r.message };
  } catch {
    return null;
  }
}

export function readDeployResult(path: string): DeployResult | null {
  try {
    return parseDeployResult(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

/** Falta pouco (ou já venceu): vale pedir um perfil novo em vez de reaproveitar o guardado. */
export function shouldForceRenewal(expiry: Date | null, now = new Date()): boolean {
  return expiry !== null && expiry.getTime() - now.getTime() <= FORCE_RENEW_WITHIN_MS;
}

/** O que dizer no fim: só fala em "renovado" se a validade mudou de verdade. */
export function deployOutcome(before: Date | null, after: Date | null): string {
  if (!after) return "App reinstalado. Não consegui ler até quando ele vale.";
  const until = after.toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
  if (before && after.getTime() <= before.getTime()) return `App reinstalado, mas a assinatura NÃO renovou: continua valendo até ${until}.`;
  return before ? `App reinstalado e renovado: vale até ${until}.` : `App reinstalado: vale até ${until}.`;
}

export const TRUST_HINT =
  "Se o iPad não abrir o app, confie no desenvolvedor: Ajustes → Geral → VPN e Gerenciamento de Dispositivo.";

/** O perfil é do app com este bundle ID? (application-identifier = <team>.<bundle>) */
export function profileMatchesBundle(plistXml: string, bundleId: string): boolean {
  const id = /<key>application-identifier<\/key>\s*<string>([^<]+)<\/string>/.exec(plistXml)?.[1] ?? "";
  return bundleId !== "" && id.slice(id.indexOf(".") + 1) === bundleId;
}

class DeployError extends Error {}

function step(message: string): void {
  console.log(`[${new Date().toLocaleTimeString("pt-BR")}] ${message}`);
}

/** Roda uma etapa com limite de tempo; estourou = mensagem clara em vez de espera sem fim. */
function runStep(label: string, file: string, args: string[], timeout: number, quiet = false): void {
  try {
    execFileSync(file, args, { stdio: quiet ? ["ignore", "pipe", "pipe"] : "inherit", timeout, killSignal: "SIGKILL" });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ETIMEDOUT") {
      throw new DeployError(tr(`${label} não terminou em ${Math.round(timeout / 1000)} s e foi interrompida. Desbloqueie o iPad e tente de novo.`, `This step did not finish in ${Math.round(timeout / 1000)} s and was stopped (${label}). Unlock the iPad and try again.`));
    }
    throw new DeployError(tr(`${label} falhou. Veja os detalhes acima.`, `This step failed: ${label}. See the details above.`));
  }
}

function listConnectedDevices(): IosDevice[] {
  const dir = mkdtempSync(join(tmpdir(), "termpad-dev-"));
  const outFile = join(dir, "devices.json");
  try {
    runStep(tr("A busca pelo iPad", "looking for the iPad"), "/usr/bin/xcrun", ["devicectl", "list", "devices", "--json-output", outFile], LIST_TIMEOUT_MS, true);
    return parseDevicectlDevices(readFileSync(outFile, "utf8"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function readProfile(path: string): string {
  try {
    return execFileSync("/usr/bin/security", ["cms", "-D", "-i", path], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 10_000 });
  } catch {
    return "";
  }
}

/** Perfis deste app guardados pelo Xcode (caminho e validade). */
function cachedProfiles(bundleId: string): { path: string; expiry: Date | null }[] {
  const out: { path: string; expiry: Date | null }[] = [];
  for (const dir of ["Library/Developer/Xcode/UserData/Provisioning Profiles", "Library/MobileDevice/Provisioning Profiles"]) {
    const full = join(homedir(), dir);
    if (!existsSync(full)) continue;
    for (const name of readdirSync(full)) {
      if (!name.endsWith(".mobileprovision")) continue;
      const xml = readProfile(join(full, name));
      if (profileMatchesBundle(xml, bundleId)) out.push({ path: join(full, name), expiry: parseProvisionExpiry(xml) });
    }
  }
  return out;
}

function deploy(stateDir: string, forceRenew: boolean): { expiry: Date | null; message: string } {
  if (process.platform !== "darwin") throw new DeployError(tr("O deploy do app iPadOS exige um Mac com Xcode.", "Installing the iPad app needs a Mac with Xcode."));
  const projectDir = join(dirname(fileURLToPath(import.meta.url)), "..");
  const xcodeproj = join(projectDir, "ios", "Termpad.xcodeproj");
  const derivedData = join(projectDir, "ios", "build", "deploy");
  const localConfig = join(projectDir, "ios", "Config", "Local.xcconfig");

  const signingHelp = missingSigningConfigHelp(existsSync(localConfig));
  if (signingHelp) throw new DeployError(signingHelp);

  step("Procurando o iPad…");
  const devices = listConnectedDevices();
  if (devices.length === 0) {
    throw new DeployError(
      [
        tr("Nenhum iPad/iPhone pareado encontrado (cabo ou Wi-Fi).", "No paired iPad or iPhone was found (cable or Wi-Fi)."),
        "",
        "Como habilitar instalação sem cabo (1 única vez):",
        "  1. Conecte o iPad no Mac por cabo USB e abra o Xcode.",
        "  2. Vá em Window → Devices and Simulators → selecione seu iPad.",
        "  3. Marque 'Connect via network' e aguarde o ícone de rede aparecer.",
        "  4. Depois pode desconectar o cabo e rodar `npm run ios:deploy` pelo Wi-Fi!",
      ].join("\n"),
    );
  }

  const target = pickDeployTarget(devices);
  if (!target) {
    const paired = devices.find((d) => /ipad/i.test(d.name)) ?? devices[0]!;
    throw new DeployError(unreachableDeviceHelp(paired.name));
  }
  step(`Dispositivo encontrado: ${target.name} (${target.transport})`);

  const bundleId = /^\s*PRODUCT_BUNDLE_IDENTIFIER\s*=\s*(\S+)/m.exec(readFileSync(localConfig, "utf8"))?.[1] ?? "";
  const profiles = cachedProfiles(bundleId);
  const latest = profiles.reduce<Date | null>((max, p) => (p.expiry && (!max || p.expiry > max) ? p.expiry : max), null);
  const previous = readDeployResult(join(stateDir, "ios-deploy.json"))?.expiresAt;
  const before = latest ?? (previous ? new Date(previous) : null);

  const build = () =>
    runStep(
      tr("A compilação", "building the app"),
      "/usr/bin/xcodebuild",
      [
        "-project", xcodeproj, "-target", "Termpad", "-sdk", "iphoneos", "-configuration", "Debug",
        `SYMROOT=${join(derivedData, "Build", "Products")}`, "-allowProvisioningUpdates", "build",
      ],
      BUILD_TIMEOUT_MS,
    );

  if (profiles.length > 0 && (forceRenew || shouldForceRenewal(latest))) {
    // Guardado, nunca apagado: se a Apple não der um perfil novo, o antigo volta e o app é instalado com ele.
    const aside = mkdtempSync(join(stateDir, "perfis-"));
    const moved = profiles.map((p, i) => ({ from: p.path, to: join(aside, `${i}.mobileprovision`) }));
    const restore = () => {
      for (const m of moved) if (existsSync(m.to) && !existsSync(m.from)) copyFileSync(m.to, m.from);
    };
    try {
      for (const m of moved) {
        copyFileSync(m.from, m.to);
        rmSync(m.from);
      }
      step("Pedindo uma assinatura nova à Apple e compilando…");
      build();
    } catch (err) {
      restore();
      step(`Não consegui a assinatura nova (${(err as Error).message}) Tentando com a atual…`);
      build();
    } finally {
      rmSync(aside, { recursive: true, force: true });
    }
  } else {
    step("Compilando Termpad para iPadOS…");
    build();
  }

  const appPath = join(derivedData, "Build", "Products", "Debug-iphoneos", "Termpad.app");
  if (!existsSync(appPath)) throw new DeployError(`Build concluído, mas Termpad.app não foi encontrado em ${appPath}`);

  step(`Instalando em ${target.name}…`);
  runStep(tr("A instalação", "installing the app"), "/usr/bin/xcrun", ["devicectl", "device", "install", "app", "--device", target.identifier, appPath], INSTALL_TIMEOUT_MS);
  const expiry = readAppExpiry(appPath);
  return { expiry, message: deployOutcome(before, expiry) };
}

function saveResult(stateDir: string, result: DeployResult): void {
  try {
    const tmp = join(stateDir, `.ios-deploy-${process.pid}.tmp`);
    writeFileSync(tmp, `${JSON.stringify(result)}\n`, { mode: 0o600 });
    renameSync(tmp, join(stateDir, "ios-deploy.json"));
  } catch (err) {
    console.error(`Não consegui guardar o resultado: ${(err as Error).message}`);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const stateDir = join(homedir(), ".termpad");
  mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  try {
    const { expiry, message } = deploy(stateDir, process.argv.includes("--renovar"));
    saveResult(stateDir, { finishedAt: new Date().toISOString(), ok: true, expiresAt: expiry?.toISOString() ?? null, message });
    step(`✅ ${message}`);
    if (expiry) console.log(describeProvisionExpiry(expiry));
    console.log(TRUST_HINT);
  } catch (err) {
    const message = err instanceof DeployError ? err.message : tr(`Erro inesperado: ${(err as Error).message}`, `Unexpected error: ${(err as Error).message}`);
    saveResult(stateDir, { finishedAt: new Date().toISOString(), ok: false, expiresAt: null, message });
    step(`❌ ${message}`);
    process.exit(1);
  }
}
