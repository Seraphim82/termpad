/**
 * Comando `termpad`: o mesmo que `npm run …`, para quem instalou pelo pacote e não tem npm.
 * Cada nome roda o script de mesmo nome do package.json; só entram os que servem a quem usa o termpad.
 */
import { detectIdioma, savedIdioma, setIdioma, tr } from "./idioma.ts";
import { spawnSync } from "node:child_process";
import { lstatSync, mkdirSync, readFileSync, readlinkSync, symlinkSync, unlinkSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";

/** Comando → o que faz (null = existe, mas não aparece na ajuda curta). */
export const COMMANDS: Readonly<Record<string, string | null>> = {
  qr: "mostra um QR novo para conectar um iPad",
  update: "baixa a versão mais nova e reinicia o termpad",
  "service:status": "diz se o termpad está ligado",
  setup: "refaz as perguntas da instalação",
  start: "liga o termpad só nesta janela",
  "service:install": "liga o termpad e deixa abrindo sozinho",
  "service:uninstall": "desliga e não abre mais sozinho",
  "token:rotate": "troca a senha de acesso (os iPads precisam de um QR novo)",
  "notify:setup": "liga os avisos do Claude Code e do Codex",
  "notify:remove": "desliga esses avisos",
  "ios:deploy": "instala o app no iPad (só no Mac, com o Xcode)",
  "uninstall:all": "desinstala o termpad",
  "notify:test": null,
  "agents:setup": null,
  "agents:remove": null,
  "blocks:setup": null,
  "blocks:remove": null,
  "codex:setup": null,
  "codex:remove": null,
  "drives:setup": null,
  "git:check": null,
};

/** A mesma ajuda em inglês. */
export const COMMANDS_EN: Readonly<Record<string, string>> = {
  qr: "shows a new QR to connect an iPad",
  update: "downloads the newest version and restarts termpad",
  "service:status": "tells whether termpad is on",
  setup: "goes through the setup questions again",
  start: "runs termpad only in this window",
  "service:install": "turns termpad on and keeps it starting by itself",
  "service:uninstall": "turns it off and stops it from starting by itself",
  "token:rotate": "changes the access token (iPads need a new QR)",
  "notify:setup": "turns on Claude Code and Codex alerts",
  "notify:remove": "turns those alerts off",
  "ios:deploy": "installs the app on the iPad (Mac only, with Xcode)",
  "uninstall:all": "uninstalls termpad",
};

/** Nomes curtos. */
export const ALIASES: Readonly<Record<string, string>> = {
  status: "service:status",
  uninstall: "uninstall:all",
  atualizar: "update",
  desinstalar: "uninstall:all",
};

/** Arquivo e argumentos do script (`node src/x.ts …`); null se o comando não existe. */
export function resolveCommand(name: string, scripts: Record<string, string>): string[] | null {
  const real = Object.hasOwn(ALIASES, name) ? ALIASES[name]! : name;
  if (!Object.hasOwn(COMMANDS, real)) return null;
  const [node, ...args] = (scripts[real] ?? "").split(" ");
  return node === "node" && args[0]?.startsWith("src/") ? args : null;
}

export function helpText(): string {
  const short = Object.fromEntries(Object.entries(ALIASES).filter(([a]) => a === "status" || a === "uninstall").map(([a, real]) => [real, a]));
  const rows = Object.entries(COMMANDS).flatMap(([name, text]) => (text ? [`  termpad ${(short[name] ?? name).padEnd(18)} ${tr(text, COMMANDS_EN[name] ?? text)}`] : []));
  return [tr("Comandos do termpad:", "termpad commands:"), "", ...rows, `  termpad ${"version".padEnd(18)} ${tr("mostra a versão instalada", "shows the installed version")}`].join("\n");
}

const linkPath = (home: string) => join(home, ".local", "bin", "termpad");

/** O atalho aponta para esta instalação? null = não existe nada lá. */
function linkIsOurs(home: string, projectDir: string): boolean | null {
  const link = linkPath(home);
  try {
    return lstatSync(link).isSymbolicLink() && resolve(dirname(link), readlinkSync(link)) === join(projectDir, "termpad");
  } catch {
    return null;
  }
}

/** Atalho em ~/.local/bin (não pede administrador). Nunca troca um arquivo que não é nosso. */
export function linkCommand(home: string, projectDir: string): boolean {
  const ours = linkIsOurs(home, projectDir);
  if (ours !== null) return ours;
  mkdirSync(dirname(linkPath(home)), { recursive: true });
  symlinkSync(join(projectDir, "termpad"), linkPath(home));
  return true;
}

export function unlinkCommand(home: string, projectDir: string): boolean {
  if (linkIsOurs(home, projectDir) !== true) return false;
  unlinkSync(linkPath(home));
  return true;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const projectDir = join(dirname(fileURLToPath(import.meta.url)), "..");
  setIdioma(detectIdioma(process.env, savedIdioma()));
  const [name = "help", ...rest] = process.argv.slice(2);
  const pkg = JSON.parse(readFileSync(join(projectDir, "package.json"), "utf8")) as { version: string; scripts: Record<string, string> };
  if (["help", "ajuda", "--help", "-h"].includes(name)) {
    console.log(helpText());
  } else if (["version", "--version", "-v"].includes(name)) {
    console.log(`termpad ${pkg.version}`);
  } else if (name === "link") {
    process.exitCode = linkCommand(homedir(), projectDir) ? 0 : 1;
  } else {
    const args = resolveCommand(name, pkg.scripts);
    if (!args) {
      console.error(`${tr(`Não conheço "termpad ${name}".`, `Unknown command: "termpad ${name}".`)}\n\n${helpText()}`);
      process.exit(1);
    }
    // O `--` do npm (npm run qr -- --show-link) também é aceito aqui.
    const extra = rest[0] === "--" ? rest.slice(1) : rest;
    // Ctrl+C é do comando, não deste intermediário.
    process.on("SIGINT", () => {});
    // git:check olha o repositório da pasta atual; os outros acham a própria pasta sozinhos.
    const r = spawnSync(process.execPath, [join(projectDir, args[0]!), ...args.slice(1), ...extra], { stdio: "inherit" });
    process.exitCode = r.status ?? 1;
  }
}
