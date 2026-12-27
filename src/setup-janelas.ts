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
import { CODEX_HOOK_EVENTS, CODEX_TRUST_HINT, codexHome, installTermpadHooks, termpadHookCommandFor, termpadHooksInstalled } from "./notify-setup.ts";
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

export const CHOICE: Screen = {
  title: "Como você prefere instalar o TermPad no iPad?",
  lines: ["Escolha um. O instalador segue por esse caminho, e dá para mudar depois."],
  buttons: [],
  cards: [
    {
      id: "safari",
      icon: "safari",
      title: "Pelo Safari",
      badge: "Recomendado",
      text: "Você lê um QR com o iPad e o TermPad vira um ícone na Tela de Início. Abre em tela cheia, como um app.",
      items: ["Pronto em poucos minutos", "Não vence", "Avisos com o iPad bloqueado", "Não precisa de cabo"],
      button: "Continuar com o Safari",
    },
    {
      id: "xcode",
      icon: "xcode",
      title: "Pelo Xcode",
      badge: "Aplicativo nativo",
      text: "O Mac monta o aplicativo com o Xcode, o programa da Apple para criar apps, e instala no iPad.",
      items: ["Mais atalhos de teclado", "Precisa do Xcode neste Mac", "Cabo na primeira vez", "Com conta gratuita, reinstalar a cada 7 dias"],
      button: "Continuar com o Xcode",
    },
  ],
};

async function askTailscale(ui: Ui, sys: System): Promise<void> {
  for (;;) {
    const state = sys.tailscale();
    if (state === "connected") return;
    const missing = state === "missing";
    const answer = await ui.ask({
      title: missing ? "Falta instalar o Tailscale" : "Falta ligar o Tailscale",
      lines: [
        "Ele cria um caminho protegido entre este Mac e o iPad, em casa ou na rua.",
        missing ? "Instale no Mac e no iPad e entre com a mesma conta. Depois volte aqui." : "Ligue o Tailscale neste Mac, com a mesma conta do iPad. Depois volte aqui.",
      ],
      buttons: [b("skip", "Seguir sem ele"), missing ? b("get", "Baixar") : b("open", "Abrir"), b("check", missing ? "Já instalei" : "Já liguei")],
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
      title: "Usar pelo Wi-Fi de casa?",
      lines: ["Sem o Tailscale, o iPad só conecta no mesmo Wi-Fi, e a conexão não é protegida.", "Não use assim em Wi-Fi público."],
      buttons: [b("wifi", "Usar pelo Wi-Fi"), b("local", "Agora não")],
    });
    return { host: answer === "wifi" ? "0.0.0.0" : "127.0.0.1", publicUrl: null };
  }
  let first = true;
  let reason = "";
  for (;;) {
    const answer = await ui.ask(
      first
        ? {
            title: "Ativar a conexão segura?",
            lines: ["O TermPad só abre nos aparelhos da sua conta do Tailscale.", "É preciso para receber avisos com o iPad bloqueado."],
            buttons: [b("no", "Agora não"), b("yes", "Ativar")],
          }
        : {
            title: "Não consegui ativar a conexão segura",
            lines: [reason, "Você pode seguir sem ela: o TermPad continua só no seu Tailscale, mas sem avisos com o iPad bloqueado."],
            buttons: [b("no", "Seguir sem ela"), b("yes", "Tentar de novo")],
          },
    );
    if (answer !== "yes") return { host: ip, publicUrl: null };
    const r = await ui.busy({ title: "Ativando a conexão segura…", lines: ["Se o Tailscale abrir uma página no navegador, confirme nela."], buttons: [b("cancel", "Seguir sem ela")] }, sys.enableHttps());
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
    title: `Receber avisos do ${label}?`,
    lines: [
      "O iPad avisa quando ele terminar ou pedir a sua aprovação.",
      "Nada é aprovado sozinho: só quando você tocar.",
      `O TermPad acrescenta ${name === "claude" ? 4 : 3} avisos à configuração do ${label} e guarda uma cópia da atual.`,
    ],
    buttons: [b("no", "Agora não"), b("yes", "Ligar avisos")],
  });
  if (answer !== "yes") return;
  const r = sys.enableAgent(name);
  if (!r.ok) {
    await ui.ask({ title: `Não consegui ligar os avisos do ${label}`, lines: [r.reason, "Nada foi alterado. Dá para ligar depois pelo sino no iPad."], buttons: [b("ok", "Continuar")] });
  } else if (name === "codex") {
    await ui.ask({ title: "Avisos do Codex ligados", lines: [CODEX_TRUST_HINT], buttons: [b("ok", "Continuar")] });
  }
}

async function startServer(ui: Ui, sys: System, address: Address): Promise<boolean> {
  const answer = await ui.ask({
    title: "Abrir o TermPad junto com o Mac?",
    lines: ["Ele fica pronto para o iPad sem você abrir nada.", "Na tomada, o Mac não dorme enquanto o TermPad estiver ligado."],
    buttons: [b("no", "Só desta vez"), b("yes", "Sim, abrir sempre")],
  });
  for (;;) {
    const r = await ui.busy({ title: "Ligando o TermPad…", lines: ["Leva alguns segundos."], buttons: [] }, sys.startServer(address, answer === "yes"));
    if (r !== "cancel" && r.ok) return true;
    const again = await ui.ask({ title: "O TermPad não ligou", lines: [r === "cancel" ? "" : r.reason], buttons: [b("quit", "Fechar"), b("again", "Tentar de novo")] });
    if (again !== "again") return false;
  }
}

/** Caminho do Xcode. false = a pessoa voltou para o Safari. */
async function installNative(ui: Ui, sys: System): Promise<boolean> {
  const safari = b("safari", "Usar o Safari");
  while (!sys.xcodeReady()) {
    const answer = await ui.ask({
      title: "Falta instalar o Xcode",
      lines: ["Ele é grátis, da Apple, mas é grande e pode demorar para baixar.", "Já instalou? Abra o Xcode uma vez e aceite o que ele pedir.", "Se preferir não esperar, use o TermPad pelo Safari agora."],
      buttons: [safari, b("store", "Abrir a App Store"), b("check", "Já instalei")],
    });
    if (answer === "safari") return false;
    if (answer === "store") sys.open("xcode-store");
  }
  while (!sys.prepareSigning()) {
    const answer = await ui.ask({
      title: "Entre com a sua conta da Apple no Xcode",
      lines: ["No Xcode: Ajustes → Contas → botão +. A conta gratuita serve.", "A senha é digitada só no Xcode. O TermPad não pede nem vê."],
      buttons: [safari, b("open", "Abrir o Xcode"), b("check", "Já entrei")],
    });
    if (answer === "safari") return false;
    if (answer === "open") sys.open("xcode");
  }
  let screen: Screen = {
    title: "Ligue o iPad ao Mac com o cabo",
    lines: ["1. Desbloqueie o iPad e toque em “Confiar”.", "2. No iPad: Ajustes → Privacidade e Segurança → Modo de Desenvolvedor → Ativar. Ele reinicia."],
    buttons: [safari, b("go", "Continuar")],
  };
  for (;;) {
    if ((await ui.ask(screen)) === "safari") return false;
    const job = sys.installOnIpad();
    const r = await ui.busy({ title: "Instalando no iPad…", lines: ["Deixe o iPad ligado ao cabo e desbloqueado. Pode levar alguns minutos."], buttons: [b("cancel", "Cancelar")] }, job.done);
    if (r === "cancel") job.cancel();
    if (r !== "cancel" && r.ok) break;
    screen = {
      title: r === "cancel" ? "Instalação cancelada" : "O app não foi instalado",
      lines: [r === "cancel" ? "O app não foi para o iPad." : r.reason, "Confira o cabo, o iPad desbloqueado e o Modo de Desenvolvedor."],
      buttons: [safari, b("go", "Tentar de novo")],
    };
  }
  await ui.ask({
    title: "O app está no iPad",
    lines: ["1. No iPad: Ajustes → Geral → VPN e Gerenciamento de Dispositivo → toque na sua conta → Confiar.", "2. Abra o TermPad e toque em “Escanear QR Code do Mac”."],
    buttons: [b("qr", "Mostrar o QR")],
  });
  return true;
}

/** O percurso inteiro, na ordem dos desenhos de docs/instalador/. */
export async function runSetup(ui: Ui, sys: System): Promise<void> {
  if (sys.otherInstall()) {
    await ui.ask({ title: "O TermPad já está neste Mac", lines: ["Ele funciona a partir de outra pasta. Nada foi alterado.", "Para usar este no lugar dele, desinstale o outro antes."], buttons: [b("done", "Fechar")] });
    return;
  }
  const wantsNative = (await ui.ask(CHOICE)) === "xcode";
  await askTailscale(ui, sys);
  const address = await askAddress(ui, sys);

  const drives = sys.drives();
  if (drives.length > 0) {
    const names = drives.length === 1 ? drives[0]! : `${drives.slice(0, -1).join(", ")} e ${drives.at(-1)!}`;
    const answer = await ui.ask({
      title: "Criar atalhos para a nuvem?",
      lines: [`Encontrei: ${names}.`, "Os atalhos ficam na pasta termpad-drives. Seus arquivos não saem do lugar."],
      buttons: [b("no", "Agora não"), b("yes", "Criar atalhos")],
    });
    if (answer === "yes") sys.linkDrives();
  }
  await askAgent(ui, sys, "claude");
  await askAgent(ui, sys, "codex");
  if (!(await startServer(ui, sys, address))) return;

  const native = wantsNative && (await installNative(ui, sys));
  if (address.host === "127.0.0.1" && !address.publicUrl) {
    await ui.ask({ title: "Falta só a conexão com o iPad", lines: ["O TermPad está ligado, mas só neste Mac.", "Quando o Tailscale estiver pronto, abra este instalador de novo."], buttons: [b("done", "Concluir")] });
    return;
  }
  for (;;) {
    const r = await sys.showQr(address);
    const answer = await ui.ask(
      r.ok
        ? {
            title: "Tudo pronto!",
            lines: [
              "O QR abriu no navegador. Ele vale 3 minutos e para um aparelho.",
              native
                ? "No iPad: abra o TermPad e toque em “Escanear QR Code do Mac”."
                : address.publicUrl
                  ? "No iPad: leia o QR com a Câmera, toque em “Preparar ícone” e depois em “Ativar avisos”."
                  : "No iPad: leia o QR com a Câmera. O TermPad abre no Safari.",
            ],
            buttons: [b("again", "Novo QR"), b("done", "Concluir")],
          }
        : { title: "O QR não abriu", lines: [r.reason], buttons: [b("done", "Fechar"), b("again", "Tentar de novo")] },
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
  const answers = async (): Promise<boolean> => {
    for (let i = 0; i < 40; i++) {
      for (const host of ["127.0.0.1", findTailscaleIp(localAddresses())]) {
        if (host && (await fetch(`http://${host}:${port}/`, { signal: AbortSignal.timeout(1000) }).then((r) => r.ok, () => false))) return true;
      }
      await new Promise((r) => setTimeout(r, 250));
    }
    return false;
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
        if (!cli) return resolve({ ok: false, reason: "Não encontrei o Tailscale neste Mac." });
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
        child.on("error", () => resolve({ ok: false, reason: "O Tailscale não respondeu." }));
        child.on("exit", (code) => {
          if (code !== 0) return resolve({ ok: false, reason: "O Tailscale não aceitou. No painel dele, confira se MagicDNS e HTTPS Certificates estão ligados." });
          execFile(cli, ["status", "--json"], { env, maxBuffer: 16 * 1024 * 1024 }, (_err, stdout) => {
            const name = parseTailscaleDnsName(stdout);
            resolve(name ? { ok: true, url: `https://${name}` } : { ok: false, reason: "O MagicDNS não está ligado no painel do Tailscale." });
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
        if (code !== 0) return { ok: false, reason: "O macOS não deixou o TermPad abrir sozinho. Espere alguns segundos e tente de novo." };
      } else {
        runNode(script("main.ts"), { ...envFor(address), TERMPAD_DAEMON: "1" }).child.unref();
      }
      return (await answers()) ? { ok: true } : { ok: false, reason: `O servidor não respondeu na porta ${port}.` };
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
          return { ok: false, reason: fresh ? firstParagraph(last.message) : "O Xcode não terminou a instalação." };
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
      if (!res.primaryUrl || !res.primaryLabel) return { ok: false, reason: "Este Mac está sem rede. Ligue o Wi-Fi e tente de novo." };
      mkdirSync(stateDir, { recursive: true, mode: 0o700 });
      const pairingFile = pairingFileFor(config.tokenFile);
      const { code, expiresAt } = createPairingCode(pairingFile);
      try {
        await openQrWindow({ url: withPairingCode(res.primaryUrl, code), expiresAt, label: res.primaryLabel, dir: join(dirname(pairingFile), "qr") });
        return { ok: true };
      } catch {
        return { ok: false, reason: "O navegador não abriu." };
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
