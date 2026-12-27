/**
 * Perguntas do instalador do Mac em janelas (o mesmo papel do `npm run setup`, sem Terminal).
 *
 * Quem desenha é o TermPad.app (instalador/mac/app/main.swift), que abre este programa e conversa por linhas de JSON:
 *   daqui para a janela:  {"id":1,"title":…,"lines":[…],"buttons":[{"id","label"}],"cards":[…]?,"busy":true?}
 *   da janela para cá:    {"id":1,"answer":"<id do botão ou do cartão>"}
 * Janela fechada = fim da entrada: para ali, sem responder nada pela pessoa.
 *
 * `--demo` mostra todas as janelas com respostas de mentira: nada é instalado, ligado ou alterado.
 */
import { detectIdioma, idioma, saveIdioma, savedIdioma, setIdioma, tr } from "./idioma.ts";
import { type ChildProcess, execFile, execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { loadOrCreateToken } from "./auth.ts";
import { loadConfig } from "./config.ts";
import { detectCloudDrives, linkCloudDrives } from "./drives.ts";
import { readDeployResult } from "./ios-deploy.ts";
import { escapeXml, plistPathForHome } from "./launchd.ts";
import { findTailscaleIp } from "./net.ts";
import { CODEX_HOOK_EVENTS, codexHome, codexTrustHint, installTermpadHooks, termpadHookCommandFor, termpadHooksInstalled } from "./notify-setup.ts";
import { serverAnswers } from "./package-update.ts";
import { createPairingCode, pairingFileFor } from "./pairing.ts";
import { openQrWindow } from "./qr-window.ts";
import { localAddresses, resolveConnectionUrls, withPairingCode } from "./qr.ts";
import { buildTailscaleServeArgs, findTailscaleCli, parseTailscaleDnsName } from "./tailscale-serve.ts";

export interface Button {
  id: string;
  label: string;
}
export interface Card {
  id: string;
  icon: "safari" | "xcode";
  title: string;
  badge: string;
  text: string;
  items: string[];
  /** Texto do botão enquanto este cartão está escolhido. */
  button: string;
}
export interface Screen {
  title: string;
  lines: string[];
  /** O último é o botão principal (Enter). */
  buttons: Button[];
  cards?: Card[];
  busy?: boolean;
}
export interface Ui {
  ask(screen: Screen): Promise<string>;
  /** Mostra a espera enquanto `work` anda; "cancel" se a pessoa apertar o botão antes. */
  busy<T>(screen: Screen, work: Promise<T>): Promise<T | "cancel">;
}

export type Outcome = { ok: true } | { ok: false; reason: string };
/** Endereço em que o servidor vai atender. */
export interface Address {
  host: string;
  publicUrl: string | null;
}

/** Tudo o que mexe no Mac fica aqui: os testes e a demonstração usam uma versão de mentira. */
export interface System {
  /** Já há um TermPad funcionando a partir de outra pasta (ex.: cópia do GitHub). */
  otherInstall(): boolean;
  tailscale(): "connected" | "disconnected" | "missing";
  tailscaleIp(): string | null;
  open(what: "tailscale" | "tailscale-site" | "xcode" | "xcode-store"): void;
  enableHttps(): Promise<{ ok: true; url: string } | { ok: false; reason: string }>;
  drives(): string[];
  linkDrives(): void;
  agent(name: "claude" | "codex"): "missing" | "on" | "off";
  enableAgent(name: "claude" | "codex"): Outcome;
  startServer(address: Address, always: boolean): Promise<Outcome>;
  xcodeReady(): boolean;
  /** Prepara a assinatura do app com a conta que está no Xcode; false = nenhuma conta ainda. */
  prepareSigning(): boolean;
  installOnIpad(): { done: Promise<Outcome>; cancel(): void };
  showQr(address: Address): Promise<Outcome>;
}

const b = (id: string, label: string): Button => ({ id, label });

/** Função, e não constante: o idioma só é conhecido quando o programa começa. */
export const choiceScreen = (): Screen => ({
  title: tr("Como você prefere instalar o TermPad no iPad?", "How would you like to install TermPad on the iPad?"),
  lines: [tr("Escolha um. O instalador segue por esse caminho, e dá para mudar depois.", "Pick one. The installer follows that path, and you can change it later.")],
  buttons: [],
  cards: [
    {
      id: "safari",
      icon: "safari",
      title: tr("Pelo Safari", "With Safari"),
      badge: tr("Recomendado", "Recommended"),
      text: tr("Você lê um QR com o iPad e o TermPad vira um ícone na Tela de Início. Abre em tela cheia, como um app.", "Scan a QR with the iPad and TermPad becomes an icon on the Home Screen. It opens full screen, like an app."),
      items: [tr("Pronto em poucos minutos", "Ready in a few minutes"), tr("Não vence", "Never expires"), tr("Avisos com o iPad bloqueado", "Alerts while the iPad is locked"), tr("Não precisa de cabo", "No cable needed")],
      button: tr("Continuar com o Safari", "Continue with Safari"),
    },
    {
      id: "xcode",
      icon: "xcode",
      title: tr("Pelo Xcode", "With Xcode"),
      badge: tr("Aplicativo nativo", "Native app"),
      text: tr("O Mac monta o aplicativo com o Xcode, o programa da Apple para criar apps, e instala no iPad.", "The Mac builds the app with Xcode, Apple's tool for making apps, and installs it on the iPad."),
      items: [tr("Mais atalhos de teclado", "More keyboard shortcuts"), tr("Precisa do Xcode neste Mac", "Needs Xcode on this Mac"), tr("Cabo na primeira vez", "Cable the first time"), tr("Com conta gratuita, reinstalar a cada 7 dias", "With a free account, reinstall every 7 days")],
      button: tr("Continuar com o Xcode", "Continue with Xcode"),
    },
  ],
});

async function askTailscale(ui: Ui, sys: System): Promise<void> {
  for (;;) {
    const state = sys.tailscale();
    if (state === "connected") return;
    const missing = state === "missing";
    const answer = await ui.ask({
      title: missing ? tr("Falta instalar o Tailscale", "Tailscale is not installed") : tr("Falta ligar o Tailscale", "Tailscale is off"),
      lines: [
        tr("Ele cria um caminho protegido entre este Mac e o iPad, em casa ou na rua.", "It creates a protected path between this Mac and the iPad, at home or away."),
        missing ? tr("Instale no Mac e no iPad e entre com a mesma conta. Depois volte aqui.", "Install it on the Mac and the iPad and sign in with the same account. Then come back here.") : tr("Ligue o Tailscale neste Mac, com a mesma conta do iPad. Depois volte aqui.", "Turn on Tailscale on this Mac, with the same account as the iPad. Then come back here."),
      ],
      buttons: [b("skip", tr("Seguir sem ele", "Continue without it")), missing ? b("get", tr("Baixar", "Download")) : b("open", tr("Abrir", "Open")), b("check", missing ? tr("Já instalei", "I installed it") : tr("Já liguei", "It is on now"))],
    });
    if (answer === "skip") return;
    if (answer === "get") sys.open("tailscale-site");
    if (answer === "open") sys.open("tailscale");
  }
}

/** Decide onde o servidor atende. Na dúvida, o mais fechado: nunca abre para a rede sem a pessoa pedir. */
async function askAddress(ui: Ui, sys: System): Promise<Address> {
  const ip = sys.tailscaleIp();
  if (!ip) {
    const answer = await ui.ask({
      title: tr("Usar pelo Wi-Fi de casa?", "Use it over your home Wi-Fi?"),
      lines: [tr("Sem o Tailscale, o iPad só conecta no mesmo Wi-Fi, e a conexão não é protegida.", "Without Tailscale, the iPad only connects on the same Wi-Fi, and the connection is not protected."), tr("Não use assim em Wi-Fi público.", "Do not use it this way on public Wi-Fi.")],
      buttons: [b("wifi", tr("Usar pelo Wi-Fi", "Use Wi-Fi")), b("local", tr("Agora não", "Not now"))],
    });
    return { host: answer === "wifi" ? "0.0.0.0" : "127.0.0.1", publicUrl: null };
  }
  let first = true;
  let reason = "";
  for (;;) {
    const answer = await ui.ask(
      first
        ? {
            title: tr("Ativar a conexão segura?", "Turn on the secure connection?"),
            lines: [tr("O TermPad só abre nos aparelhos da sua conta do Tailscale.", "TermPad only opens on devices in your Tailscale account."), tr("É preciso para receber avisos com o iPad bloqueado.", "You need this to get alerts while the iPad is locked.")],
            buttons: [b("no", tr("Agora não", "Not now")), b("yes", tr("Ativar", "Turn on"))],
          }
        : {
            title: tr("Não consegui ativar a conexão segura", "Could not turn on the secure connection"),
            lines: [reason, tr("Você pode seguir sem ela: o TermPad continua só no seu Tailscale, mas sem avisos com o iPad bloqueado.", "You can continue without it: TermPad stays only on your Tailscale, but without alerts while the iPad is locked.")],
            buttons: [b("no", tr("Seguir sem ela", "Continue without it")), b("yes", tr("Tentar de novo", "Try again"))],
          },
    );
    if (answer !== "yes") return { host: ip, publicUrl: null };
    const r = await ui.busy({ title: tr("Ativando a conexão segura…", "Turning on the secure connection…"), lines: [tr("Se o Tailscale abrir uma página no navegador, confirme nela.", "If Tailscale opens a page in the browser, confirm there.")], buttons: [b("cancel", tr("Seguir sem ela", "Continue without it"))] }, sys.enableHttps());
    if (r === "cancel") return { host: ip, publicUrl: null };
    if (r.ok) return { host: "127.0.0.1", publicUrl: r.url };
    first = false;
    reason = r.reason;
  }
}

async function askAgent(ui: Ui, sys: System, name: "claude" | "codex"): Promise<void> {
  if (sys.agent(name) !== "off") return;
  const label = name === "claude" ? "Claude Code" : "Codex";
  const answer = await ui.ask({
    title: tr(`Receber avisos do ${label}?`, `Get alerts from ${label}?`),
    lines: [
      tr("O iPad avisa quando ele terminar ou pedir a sua aprovação.", "The iPad alerts you when it finishes or asks for your approval."),
      tr("Nada é aprovado sozinho: só quando você tocar.", "Nothing is approved on its own: only when you tap."),
      tr(`O TermPad acrescenta ${name === "claude" ? 4 : 3} avisos à configuração do ${label} e guarda uma cópia da atual.`, `TermPad adds ${name === "claude" ? 4 : 3} alerts to the ${label} settings and keeps a copy of the current ones.`),
    ],
    buttons: [b("no", tr("Agora não", "Not now")), b("yes", tr("Ligar avisos", "Turn on alerts"))],
  });
  if (answer !== "yes") return;
  const r = sys.enableAgent(name);
  if (!r.ok) {
    await ui.ask({ title: tr(`Não consegui ligar os avisos do ${label}`, `Could not turn on ${label} alerts`), lines: [r.reason, tr("Nada foi alterado. Dá para ligar depois pelo sino no iPad.", "Nothing was changed. You can turn them on later with the bell on the iPad.")], buttons: [b("ok", tr("Continuar", "Continue"))] });
  } else if (name === "codex") {
    await ui.ask({ title: tr("Avisos do Codex ligados", "Codex alerts are on"), lines: [codexTrustHint()], buttons: [b("ok", tr("Continuar", "Continue"))] });
  }
}

async function startServer(ui: Ui, sys: System, address: Address): Promise<boolean> {
  const answer = await ui.ask({
    title: tr("Abrir o TermPad junto com o Mac?", "Open TermPad when the Mac starts?"),
    lines: [tr("Ele fica pronto para o iPad sem você abrir nada.", "It is ready for the iPad without you opening anything."), tr("Na tomada, o Mac não dorme enquanto o TermPad estiver ligado.", "While plugged in, the Mac stays awake as long as TermPad is on.")],
    buttons: [b("no", tr("Só desta vez", "Just this time")), b("yes", tr("Sim, abrir sempre", "Yes, always open"))],
  });
  for (;;) {
    const r = await ui.busy({ title: tr("Ligando o TermPad…", "Starting TermPad…"), lines: [tr("Leva alguns segundos.", "This takes a few seconds.")], buttons: [] }, sys.startServer(address, answer === "yes"));
    if (r !== "cancel" && r.ok) return true;
    const again = await ui.ask({ title: tr("O TermPad não ligou", "TermPad did not start"), lines: [r === "cancel" ? "" : r.reason], buttons: [b("quit", tr("Fechar", "Close")), b("again", tr("Tentar de novo", "Try again"))] });
    if (again !== "again") return false;
  }
}

/** Caminho do Xcode. false = a pessoa voltou para o Safari. */
async function installNative(ui: Ui, sys: System): Promise<boolean> {
  const safari = b("safari", tr("Usar o Safari", "Use Safari"));
  while (!sys.xcodeReady()) {
    const answer = await ui.ask({
      title: tr("Falta instalar o Xcode", "Xcode is not installed"),
      lines: [tr("Ele é grátis, da Apple, mas é grande e pode demorar para baixar.", "It is free, from Apple, but it is large and may take a while to download."), tr("Já instalou? Abra o Xcode uma vez e aceite o que ele pedir.", "Already installed? Open Xcode once and accept what it asks."), tr("Se preferir não esperar, use o TermPad pelo Safari agora.", "If you would rather not wait, use TermPad with Safari now.")],
      buttons: [safari, b("store", tr("Abrir a App Store", "Open the App Store")), b("check", tr("Já instalei", "I installed it"))],
    });
    if (answer === "safari") return false;
    if (answer === "store") sys.open("xcode-store");
  }
  while (!sys.prepareSigning()) {
    const answer = await ui.ask({
      title: tr("Entre com a sua conta da Apple no Xcode", "Sign in to Xcode with your Apple Account"),
      lines: [tr("No Xcode: Ajustes → Contas → botão +. A conta gratuita serve.", "In Xcode: Settings → Accounts → + button. A free account works."), tr("A senha é digitada só no Xcode. O TermPad não pede nem vê.", "You type the password only in Xcode. TermPad never asks for it or sees it.")],
      buttons: [safari, b("open", tr("Abrir o Xcode", "Open Xcode")), b("check", tr("Já entrei", "I signed in"))],
    });
    if (answer === "safari") return false;
    if (answer === "open") sys.open("xcode");
  }
  let screen: Screen = {
    title: tr("Ligue o iPad ao Mac com o cabo", "Connect the iPad to the Mac with the cable"),
    lines: [tr("1. Desbloqueie o iPad e toque em “Confiar”.", "1. Unlock the iPad and tap “Trust”."), tr("2. No iPad: Ajustes → Privacidade e Segurança → Modo de Desenvolvedor → Ativar. Ele reinicia.", "2. On the iPad: Settings → Privacy & Security → Developer Mode → turn on. It restarts.")],
    buttons: [safari, b("go", tr("Continuar", "Continue"))],
  };
  for (;;) {
    if ((await ui.ask(screen)) === "safari") return false;
    const job = sys.installOnIpad();
    const r = await ui.busy({ title: tr("Instalando no iPad…", "Installing on the iPad…"), lines: [tr("Deixe o iPad ligado ao cabo e desbloqueado. Pode levar alguns minutos.", "Keep the iPad plugged in and unlocked. This may take a few minutes.")], buttons: [b("cancel", tr("Cancelar", "Cancel"))] }, job.done);
    if (r === "cancel") job.cancel();
    if (r !== "cancel" && r.ok) break;
    screen = {
      title: r === "cancel" ? tr("Instalação cancelada", "Installation canceled") : tr("O app não foi instalado", "The app was not installed"),
      lines: [r === "cancel" ? tr("O app não foi para o iPad.", "The app was not sent to the iPad.") : r.reason, tr("Confira o cabo, o iPad desbloqueado e o Modo de Desenvolvedor.", "Check the cable, that the iPad is unlocked, and Developer Mode.")],
      buttons: [safari, b("go", tr("Tentar de novo", "Try again"))],
    };
  }
  await ui.ask({
    title: tr("O app está no iPad", "The app is on the iPad"),
    lines: [tr("1. No iPad: Ajustes → Geral → VPN e Gerenciamento de Dispositivo → toque na sua conta → Confiar.", "1. On the iPad: Settings → General → VPN & Device Management → tap your account → Trust."), tr("2. Abra o TermPad e toque em “Escanear QR Code do Mac”.", "2. Open TermPad and tap “Escanear QR Code do Mac” (scan the Mac's QR code).")],
    buttons: [b("qr", tr("Mostrar o QR", "Show the QR"))],
  });
  return true;
}

/** O percurso inteiro, na ordem dos desenhos de docs/instalador/. */
export async function runSetup(ui: Ui, sys: System): Promise<void> {
  if (sys.otherInstall()) {
    await ui.ask({ title: tr("O TermPad já está neste Mac", "TermPad is already on this Mac"), lines: [tr("Ele funciona a partir de outra pasta. Nada foi alterado.", "It runs from another folder. Nothing was changed."), tr("Para usar este no lugar dele, desinstale o outro antes.", "To use this one instead, uninstall the other one first.")], buttons: [b("done", tr("Fechar", "Close"))] });
    return;
  }
  const wantsNative = (await ui.ask(choiceScreen())) === "xcode";
  await askTailscale(ui, sys);
  const address = await askAddress(ui, sys);

  const drives = sys.drives();
  if (drives.length > 0) {
    const names = drives.length === 1 ? drives[0]! : `${drives.slice(0, -1).join(", ")} ${tr("e", "and")} ${drives.at(-1)!}`;
    const answer = await ui.ask({
      title: tr("Criar atalhos para a nuvem?", "Create cloud shortcuts?"),
      lines: [tr(`Encontrei: ${names}.`, `Found: ${names}.`), tr("Os atalhos ficam na pasta termpad-drives. Seus arquivos não saem do lugar.", "The shortcuts go in the termpad-drives folder. Your files stay where they are.")],
      buttons: [b("no", tr("Agora não", "Not now")), b("yes", tr("Criar atalhos", "Create shortcuts"))],
    });
    if (answer === "yes") sys.linkDrives();
  }
  await askAgent(ui, sys, "claude");
  await askAgent(ui, sys, "codex");
  if (!(await startServer(ui, sys, address))) return;

  const native = wantsNative && (await installNative(ui, sys));
  if (address.host === "127.0.0.1" && !address.publicUrl) {
    await ui.ask({ title: tr("Falta só a conexão com o iPad", "Only the iPad connection is missing"), lines: [tr("O TermPad está ligado, mas só neste Mac.", "TermPad is on, but only on this Mac."), tr("Quando o Tailscale estiver pronto, abra este instalador de novo.", "When Tailscale is ready, open this installer again.")], buttons: [b("done", tr("Concluir", "Done"))] });
    return;
  }
  for (;;) {
    const r = await sys.showQr(address);
    const answer = await ui.ask(
      r.ok
        ? {
            title: tr("Tudo pronto!", "All set!"),
            lines: [
              tr("O QR abriu no navegador. Ele vale 3 minutos e para um aparelho.", "The QR opened in the browser. It lasts 3 minutes and works for one device."),
              native
                ? tr("No iPad: abra o TermPad e toque em “Escanear QR Code do Mac”.", "On the iPad: open TermPad and tap “Escanear QR Code do Mac” (scan the Mac's QR code).")
                : address.publicUrl
                  ? tr("No iPad: leia o QR com a Câmera, toque em “Preparar ícone” e depois em “Ativar avisos”.", "On the iPad: scan the QR with the Camera, tap “Preparar ícone” (set up icon) and then “Ativar avisos” (turn on alerts).")
                  : tr("No iPad: leia o QR com a Câmera. O TermPad abre no Safari.", "On the iPad: scan the QR with the Camera. TermPad opens in Safari."),
            ],
            buttons: [b("again", tr("Novo QR", "New QR")), b("done", tr("Concluir", "Done"))],
          }
        : { title: tr("O QR não abriu", "The QR did not open"), lines: [r.reason], buttons: [b("done", tr("Fechar", "Close")), b("again", tr("Tentar de novo", "Try again"))] },
    );
    if (answer !== "again") return;
  }
}

/** A janela foi fechada. */
export class ClosedError extends Error {}

/** Conversa com o TermPad.app. Resposta fora de hora ou que não está na tela é ignorada. */
export function lineUi(input: NodeJS.ReadableStream, write: (line: string) => void): Ui {
  let current: { id: number; valid: Set<string>; resolve: (a: string) => void; reject: (e: Error) => void } | null = null;
  let closed = false;
  let lastId = 0;
  const lines = createInterface({ input });
  lines.on("line", (line) => {
    let msg: { id?: unknown; answer?: unknown } | null;
    try {
      msg = JSON.parse(line) as typeof msg;
    } catch {
      return;
    }
    if (!current || msg?.id !== current.id || typeof msg.answer !== "string" || !current.valid.has(msg.answer)) return;
    const { resolve } = current;
    current = null;
    resolve(msg.answer);
  });
  lines.on("close", () => {
    closed = true;
    current?.reject(new ClosedError());
  });
  const ask = (screen: Screen): Promise<string> =>
    new Promise((resolve, reject) => {
      if (closed) return reject(new ClosedError());
      const id = ++lastId;
      current = { id, valid: new Set([...screen.buttons, ...(screen.cards ?? [])].map((x) => x.id)), resolve, reject };
      write(JSON.stringify({ id, ...screen }));
    });
  return {
    ask,
    busy: (screen, work) => Promise.race([work, ask({ ...screen, busy: true }).then(() => "cancel" as const)]),
  };
}

const TAILSCALE_LINK = /https:\/\/login\.tailscale\.com\/[\w/?=&.-]+/;
const DEVELOPER_DIR = "/Applications/Xcode.app/Contents/Developer";

/** Time de assinatura da conta ligada no Xcode, a partir de `defaults export com.apple.dt.Xcode` em JSON. */
export function pickTeam(prefsJson: string): string | null {
  try {
    const p = JSON.parse(prefsJson) as { teams?: Record<string, { teamID?: unknown }[]>; last?: unknown };
    const ids = Object.values(p.teams ?? {}).flat().map((t) => t?.teamID).filter((t): t is string => typeof t === "string" && /^[A-Z0-9]{10}$/.test(t));
    return ids.find((t) => t === p.last) ?? ids[0] ?? null;
  } catch {
    return null;
  }
}

/** Assinatura pessoal (fica fora do Git). O nome do app leva o time: precisa ser único na Apple. */
export function signingConfig(team: string): string {
  return `// Criado pelo instalador do TermPad.\nDEVELOPMENT_TEAM = ${team}\nPRODUCT_BUNDLE_IDENTIFIER = io.termpad.${team.toLowerCase()}\n`;
}

/** Só o começo do erro: o resto são comandos de Terminal, que não servem para quem está nas janelas. */
export function firstParagraph(message: string): string {
  return message.split("\n\n")[0]!.replaceAll("\n", " ").trim();
}

/** O serviço instalado roda a partir desta pasta? */
export function servesFrom(plistXml: string, projectDir: string): boolean {
  return plistXml.includes(`<string>${escapeXml(join(projectDir, "src", "main.ts"))}</string>`);
}

function readXcodeTeams(): string {
  const pick = (key: string): unknown => {
    try {
      const xml = execFileSync("/usr/bin/defaults", ["export", "com.apple.dt.Xcode", "-"], { stdio: ["ignore", "pipe", "ignore"], maxBuffer: 64 * 1024 * 1024 });
      return JSON.parse(execFileSync("/usr/bin/plutil", ["-extract", key, "json", "-o", "-", "-"], { input: xml, encoding: "utf8", stdio: ["pipe", "pipe", "ignore"] }));
    } catch {
      return undefined;
    }
  };
  let last: string | undefined;
  try {
    last = execFileSync("/usr/bin/defaults", ["read", "com.apple.dt.Xcode", "IDEProvisioningTeamManagerLastSelectedTeamID"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {}
  return JSON.stringify({ teams: pick("IDEProvisioningTeamByIdentifier"), last });
}

function runNode(script: string, env: NodeJS.ProcessEnv): { child: ChildProcess; done: Promise<number | null> } {
  // Sem saída: o stdout é a conversa com a janela. Grupo próprio, para cancelar também o xcodebuild.
  const child = spawn(process.execPath, [script], { env, stdio: ["ignore", "ignore", "ignore"], detached: true });
  return { child, done: new Promise((resolve) => child.on("error", () => resolve(null)).on("exit", (code) => resolve(code))) };
}

function realSystem(projectDir: string): System {
  const home = homedir();
  const stateDir = join(home, ".termpad");
  const port = loadConfig().port;
  const script = (name: string) => join(projectDir, "src", name);
  const open = (...args: string[]) => void execFile("/usr/bin/open", args, () => {});
  const envFor = (a: Address): NodeJS.ProcessEnv => {
    const env: NodeJS.ProcessEnv = { ...process.env, TERMPAD_HOST: a.host };
    if (a.publicUrl) env.TERMPAD_PUBLIC_URL = a.publicUrl;
    else delete env.TERMPAD_PUBLIC_URL;
    return env;
  };
  const agentFile = (name: "claude" | "codex") => (name === "claude" ? join(home, ".claude", "settings.json") : join(codexHome(process.env, home), "hooks.json"));
  const commandFor = termpadHookCommandFor(projectDir);

  return {
    otherInstall: () => {
      const plist = plistPathForHome(home);
      return existsSync(plist) && !servesFrom(readFileSync(plist, "utf8"), projectDir);
    },
    tailscale: () => (findTailscaleIp(localAddresses()) ? "connected" : findTailscaleCli() ? "disconnected" : "missing"),
    tailscaleIp: () => findTailscaleIp(localAddresses()),
    open: (what) => {
      if (what === "tailscale") open("-a", "Tailscale");
      else if (what === "tailscale-site") open("https://tailscale.com/download/mac");
      else if (what === "xcode") open("-a", "/Applications/Xcode.app");
      else open("macappstore://apps.apple.com/app/id497799835");
    },
    enableHttps: () =>
      new Promise((resolve) => {
        const cli = findTailscaleCli();
        if (!cli) return resolve({ ok: false, reason: tr("Não encontrei o Tailscale neste Mac.", "Tailscale was not found on this Mac.") });
        const env = { ...process.env, TAILSCALE_BE_CLI: "1" };
        const child = spawn(cli, buildTailscaleServeArgs(port), { env, stdio: ["ignore", "pipe", "pipe"], timeout: 180_000 });
        let out = "";
        let opened = false;
        const onData = (d: Buffer) => {
          out += d.toString();
          const link = TAILSCALE_LINK.exec(out)?.[0];
          // Só abre depois da linha inteira, para não cortar o link.
          if (link && !opened && /\s/.test(out.slice(out.indexOf(link) + link.length))) {
            opened = true;
            open(link);
          }
        };
        child.stdout.on("data", onData);
        child.stderr.on("data", onData);
        child.on("error", () => resolve({ ok: false, reason: tr("O Tailscale não respondeu.", "Tailscale did not answer.") }));
        child.on("exit", (code) => {
          if (code !== 0) return resolve({ ok: false, reason: tr("O Tailscale não aceitou. No painel dele, confira se MagicDNS e HTTPS Certificates estão ligados.", "Tailscale refused. In its admin console, check that MagicDNS and HTTPS Certificates are on.") });
          execFile(cli, ["status", "--json"], { env, maxBuffer: 16 * 1024 * 1024 }, (_err, stdout) => {
            const name = parseTailscaleDnsName(stdout);
            resolve(name ? { ok: true, url: `https://${name}` } : { ok: false, reason: tr("O MagicDNS não está ligado no painel do Tailscale.", "MagicDNS is off in the Tailscale admin console.") });
          });
        });
      }),
    drives: () => detectCloudDrives(home).map((d) => d.label),
    linkDrives: () => void linkCloudDrives(home),
    agent: (name) => {
      const file = agentFile(name);
      if (!existsSync(dirname(file))) return "missing";
      return (name === "claude" ? termpadHooksInstalled(file, commandFor) : termpadHooksInstalled(file, commandFor, CODEX_HOOK_EVENTS)) ? "on" : "off";
    },
    enableAgent: (name) => {
      try {
        if (name === "claude") installTermpadHooks(agentFile(name), commandFor);
        else installTermpadHooks(agentFile(name), commandFor, CODEX_HOOK_EVENTS);
        return { ok: true };
      } catch (err) {
        return { ok: false, reason: firstParagraph((err as Error).message) };
      }
    },
    startServer: async (address, always) => {
      if (always) {
        const code = await new Promise<number | null>((resolve) => {
          const c = spawn(process.execPath, [script("service.ts"), "install"], { env: envFor(address), stdio: "ignore" });
          c.on("error", () => resolve(null)).on("exit", resolve);
        });
        if (code !== 0) return { ok: false, reason: tr("O macOS não deixou o TermPad abrir sozinho. Espere alguns segundos e tente de novo.", "macOS did not let TermPad open by itself. Wait a few seconds and try again.") };
      } else {
        runNode(script("main.ts"), { ...envFor(address), TERMPAD_DAEMON: "1" }).child.unref();
      }
      return (await serverAnswers(port, ["127.0.0.1", findTailscaleIp(localAddresses())])) ? { ok: true } : { ok: false, reason: tr(`O servidor não respondeu na porta ${port}.`, `The server did not answer on port ${port}.`) };
    },
    xcodeReady: () => {
      try {
        // Falha também quando a licença ainda não foi aceita.
        execFileSync("/usr/bin/xcodebuild", ["-version"], { env: { ...process.env, DEVELOPER_DIR }, stdio: "ignore", timeout: 20_000 });
        return existsSync(DEVELOPER_DIR);
      } catch {
        return false;
      }
    },
    prepareSigning: () => {
      const file = join(projectDir, "ios", "Config", "Local.xcconfig");
      if (existsSync(file)) return true;
      const team = pickTeam(readXcodeTeams());
      if (!team) return false;
      writeFileSync(file, signingConfig(team), { mode: 0o600, flag: "wx" });
      return true;
    },
    installOnIpad: () => {
      const started = Date.now();
      const { child, done } = runNode(script("ios-deploy.ts"), { ...process.env, DEVELOPER_DIR });
      return {
        done: done.then((code) => {
          if (code === 0) return { ok: true };
          const last = readDeployResult(join(stateDir, "ios-deploy.json"));
          const fresh = last && !last.ok && Date.parse(last.finishedAt) >= started;
          return { ok: false, reason: fresh ? firstParagraph(last.message) : tr("O Xcode não terminou a instalação.", "Xcode did not finish the installation.") };
        }),
        cancel: () => {
          try {
            if (child.pid) process.kill(-child.pid, "SIGTERM");
          } catch {}
        },
      };
    },
    showQr: async (address) => {
      const config = loadConfig(envFor(address));
      const token = config.token ?? loadOrCreateToken(config.tokenFile);
      const res = resolveConnectionUrls({ host: address.host, port, token, addresses: localAddresses(), publicUrl: address.publicUrl });
      if (!res.primaryUrl || !res.primaryLabel) return { ok: false, reason: tr("Este Mac está sem rede. Ligue o Wi-Fi e tente de novo.", "This Mac has no network. Turn on Wi-Fi and try again.") };
      mkdirSync(stateDir, { recursive: true, mode: 0o700 });
      const pairingFile = pairingFileFor(config.tokenFile);
      const { code, expiresAt } = createPairingCode(pairingFile);
      try {
        await openQrWindow({ url: withPairingCode(res.primaryUrl, code), expiresAt, label: res.primaryLabel, dir: join(dirname(pairingFile), "qr") });
        return { ok: true };
      } catch {
        return { ok: false, reason: tr("O navegador não abriu.", "The browser did not open.") };
      }
    },
  };
}

/** Demonstração: passa por todas as janelas, sem tocar em nada do Mac. */
export function demoSystem(waitMs = 1500): System {
  let tailscale = false;
  let xcode = false;
  let account = false;
  const later = <T>(v: T): Promise<T> => new Promise((r) => setTimeout(() => r(v), waitMs));
  return {
    otherInstall: () => false,
    tailscale: () => (tailscale ? "connected" : ((tailscale = true), "missing")),
    tailscaleIp: () => "100.64.0.1",
    open: () => {},
    enableHttps: () => later({ ok: true as const, url: "https://exemplo.ts.net" }),
    drives: () => ["iCloud Drive", "Google Drive"],
    linkDrives: () => {},
    agent: () => "off",
    enableAgent: () => ({ ok: true }),
    startServer: () => later({ ok: true as const }),
    xcodeReady: () => xcode || ((xcode = true), false),
    prepareSigning: () => account || ((account = true), false),
    installOnIpad: () => ({ done: later({ ok: true as const }), cancel: () => {} }),
    showQr: () => Promise.resolve({ ok: true }),
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  // O stdout é só da conversa com a janela.
  console.log = console.error;
  // O TermPad.app manda o idioma do Mac em TERMPAD_LANG.
  setIdioma(detectIdioma(process.env, savedIdioma()));
  if (!process.argv.includes("--demo")) saveIdioma(idioma());
  const projectDir = join(dirname(fileURLToPath(import.meta.url)), "..");
  const ui = lineUi(process.stdin, (line) => process.stdout.write(`${line}\n`));
  try {
    await runSetup(ui, process.argv.includes("--demo") ? demoSystem() : realSystem(projectDir));
  } catch (err) {
    if (!(err instanceof ClosedError)) {
      console.error((err as Error).message);
      process.exit(1);
    }
  }
  process.exit(0);
}
