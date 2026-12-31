/**
 * Monta o pacote pronto do termpad (`npm run pacote -- <alvo> [pasta de saída]`): código, Node.js oficial e
 * node-pty já compilado, para instalar sem git, Homebrew, npm nem compilador. O alvo `mac` monta o TermPad.pkg,
 * com os pacotes dos dois processadores (peças em instalador/mac/).
 *
 * Alvos: darwin-arm64, darwin-x64, linux-x64, linux-arm64, win32-x64. Mac e Windows têm node-pty pronto;
 * no Linux ele é compilado, então o pacote do Linux precisa ser montado num Linux do mesmo processador.
 *
 * Só entra arquivo que está no último commit do Git e na lista abaixo: `ios/Config/Local.xcconfig` (assinatura
 * pessoal), testes e documentos ficam de fora. O app do iPad (`ios/`, exige Xcode) só vai no pacote do Mac.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PowerShell, windowsPowerShellEnv } from "./windows-service-tools.ts";
import { COMMANDS } from "./cli.ts";

import { writeInventory } from "./package-inventory.ts";

export const NODE_VERSION = "24.24.0";

/** SHA-256 do arquivo oficial de cada alvo (https://nodejs.org/dist/v<versão>/SHASUMS256.txt). */
export const NODE_SHA256 = {
  "darwin-arm64": "a729e07b7a04780eaf657544ab0a6d6c25a64a06f835cbc4caf50d9fe4126e14",
  "darwin-x64": "584e8ea7a28ae61bd74d550c23883026b6febf7c0def35588a0ff62128875272",
  "linux-arm64": "b6f6681e3560e4d61ffbcd6686e25640624276f4b6b28015647bbeee0fb9a5a8",
  "win32-x64": "97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc",
  "linux-x64": "dde10a3a9dc4b3a942ecd0aef322dd9ed3ad869eebe7988cfba8101efd6ea937",
} as const;

export type Alvo = keyof typeof NODE_SHA256;

/** Nome do arquivo que identifica uma instalação feita por pacote (sem Git). */
export const PACKAGE_MARKER = "pacote.json";

/** Lista do que o pacote do Windows trouxe: ao atualizar, o que não estiver nela é da pessoa e não se apaga. */
export const PACKAGE_LIST = "arquivos.json";

const FOLDERS = ["src/", "public/", "shell/", "projeto/"];
const FILES = new Set(["package.json", "package-lock.json", "LICENSE", "README.md", "INSTALL.md", "INSTALL-LINUX.md", "README.en.md", "INSTALL.en.md", "INSTALL-LINUX.en.md", "INSTALL-WINDOWS.md", "INSTALL-WINDOWS.en.md", "termpad", "termpad.cmd"]);

export function isAlvo(value: string | undefined): value is Alvo {
  return value !== undefined && Object.hasOwn(NODE_SHA256, value);
}

/** O arquivo versionado entra em todos os pacotes? */
export function belongsInPackage(path: string): boolean {
  return FILES.has(path) || FOLDERS.some((f) => path.startsWith(f));
}

/** O arquivo versionado entra no pacote deste alvo? */
export function belongsInTarget(path: string, alvo: Alvo): boolean {
  if (path.startsWith("ios/")) return alvo.startsWith("darwin-") && path !== "ios/Config/Local.xcconfig";
  return belongsInPackage(path);
}

export function nodeArchive(alvo: Alvo): { url: string; folder: string; sha256: string } {
  const folder = `node-v${NODE_VERSION}-${alvo === "win32-x64" ? "win-x64" : alvo}`;
  return { url: `https://nodejs.org/dist/v${NODE_VERSION}/${folder}.${alvo === "win32-x64" ? "zip" : "tar.gz"}`, folder, sha256: NODE_SHA256[alvo] };
}

/** Por que este computador não consegue montar o alvo (null = consegue). */
export function hostProblem(alvo: Alvo, platform: string = process.platform, arch: string = process.arch): string | null {
  if (alvo === "win32-x64") return null; // node-pty inclui os pré-compilados; pode montar no Mac.
  if (alvo.startsWith("darwin-")) return platform === "darwin" ? null : "O pacote do Mac precisa ser montado num Mac.";
  return `${platform}-${arch}` === alvo ? null : `O pacote ${alvo} compila o node-pty: monte num Linux ${alvo.slice(6)}.`;
}

/**
 * Quem instala pelo pacote não tem npm: nos textos, "npm run qr" vira "~/termpad/termpad qr" (caminho inteiro, que
 * funciona em qualquer janela). As marcas dos blocos em arquivos da pessoa ficam iguais, senão uma instalação não
 * reconheceria o bloco da outra.
 */
export function packageText(text: string, windows = false): string {
  const command = windows ? "termpad" : "~/termpad/termpad"; // no Windows, o instalador põe a pasta no PATH da conta
  return text
    .split("\n")
    .map((line) =>
      line.includes(":inicio (")
        ? line
        : line
            .replace(/\bnpm run ([a-z]+(?::[a-z]+)?)/g, (all, name: string) => (Object.hasOwn(COMMANDS, name) ? `${command} ${name}` : all))
            .replace(/\bnpm start\b/g, `${command} start`)
            .replaceAll("~/termpad/termpad", command),
    )
    .join("\n");
}

/** O que sobra do node-pty: só o necessário para rodar no alvo (sem fontes ou outro processador). */
export function keepInNodePty(path: string, alvo: Alvo): boolean {
  if (path === "package.json" || path === "LICENSE" || path.startsWith("lib/")) return !path.endsWith(".map") && !path.endsWith(".test.js");
  if (alvo === "win32-x64") return /^prebuilds\/win32-x64\/(?:[^/]+\.node|winpty\.dll|winpty-agent\.exe|conpty\/(?:conpty\.dll|OpenConsole\.exe))$/.test(path);
  if (alvo.startsWith("darwin-")) return path.startsWith(`prebuilds/${alvo}/`);
  return path === "build/Release/pty.node";
}

/** O pacote do Linux tem de abrir em sistemas com esta glibc (Ubuntu 22.04) ou mais nova. */
export const MAX_GLIBC = "2.35";

/** Maior versão da glibc que um binário pede (null = nenhuma). Quem compila num Linux novo exige um Linux novo. */
export function glibcNeeded(binary: Uint8Array): string | null {
  const found = [...Buffer.from(binary).toString("latin1").matchAll(/GLIBC_(\d+)\.(\d+)/g)].map((m) => [Number(m[1]), Number(m[2])] as const);
  const top = found.sort((a, b) => b[0] - a[0] || b[1] - a[1])[0];
  return top ? `${top[0]}.${top[1]}` : null;
}

/** Aviso quando o pacote só abriria em Linux novo (null = tudo certo). */
export function glibcWarning(binary: Uint8Array): string | null {
  const need = glibcNeeded(binary);
  if (!need) return null;
  const [a, b] = need.split(".").map(Number) as [number, number];
  const [c, d] = MAX_GLIBC.split(".").map(Number) as [number, number];
  return a > c || (a === c && b > d) ? `Este pacote só abre em Linux com glibc ${need} ou mais nova. Para publicar, monte num Ubuntu 22.04.` : null;
}

export function checkSha256(data: Uint8Array, expected: string): void {
  const got = createHash("sha256").update(data).digest("hex");
  if (got !== expected) throw new Error(`O arquivo baixado não confere com o SHA-256 esperado (${got}). Nada foi montado.`);
}

function run(file: string, args: string[], cwd: string, env: NodeJS.ProcessEnv = process.env): string {
  if (process.platform === "win32" && file === "npm") {
    const cli = process.env.npm_execpath;
    if (!cli) throw new Error("Monte com npm run pacote (falta npm_execpath).");
    args = [cli, ...args]; file = process.execPath;
  } else if (process.platform === "win32" && file === "tar") {
    file = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe");
  } else if (process.platform === "win32" && file === "git") {
    file = run(join(process.env.SystemRoot ?? "C:\\Windows", "System32", "where.exe"), ["git.exe"], cwd).trim().split(/\r?\n/)[0]!;
  }
  return execFileSync(file, args, { cwd, env, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], maxBuffer: 64 * 1024 * 1024 });
}

function filesUnder(dir: string, prefix = ""): string[] {
  return readdirSync(join(dir, prefix), { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? filesUnder(dir, `${prefix}${e.name}/`) : [`${prefix}${e.name}`],
  );
}

/** Ícone do TermPad.app no formato do Mac (cantos redondos e margem), a partir da arte quadrada do app do iPad. */
export function buildIcon(projectDir: string, icns: string): void {
  const work = mkdtempSync(join(tmpdir(), "termpad-icone-"));
  try {
    const art = join(projectDir, "ios", "Termpad", "Assets.xcassets", "AppIcon.appiconset", "AppIcon.png");
    const tool = join(work, "icone");
    const icon = join(work, "icone.png");
    run("swiftc", [join(projectDir, "instalador", "mac", "icone.swift"), "-o", tool], work);
    run(tool, [art, icon], work);
    const iconset = join(work, "TermPad.iconset");
    mkdirSync(iconset);
    for (const size of [16, 32, 128, 256, 512]) {
      run("sips", ["-z", `${size}`, `${size}`, icon, "--out", join(iconset, `icon_${size}x${size}.png`)], work);
      run("sips", ["-z", `${size * 2}`, `${size * 2}`, icon, "--out", join(iconset, `icon_${size}x${size}@2x.png`)], work);
    }
    run("iconutil", ["-c", "icns", iconset, "-o", icns], work);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

/** TermPad.app: as perguntas em janelas, compilado para o processador do alvo (assinatura local, sem conta paga). */
export function buildSetupApp(projectDir: string, alvo: Alvo, version: string, dest: string): string {
  const source = join(projectDir, "instalador", "mac", "app");
  const bundle = join(dest, "TermPad.app");
  const contents = join(bundle, "Contents");
  mkdirSync(join(contents, "MacOS"), { recursive: true });
  mkdirSync(join(contents, "Resources"));
  writeFileSync(join(contents, "Info.plist"), readFileSync(join(source, "Info.plist"), "utf8").replaceAll("@VERSAO@", version));
  buildIcon(projectDir, join(contents, "Resources", "TermPad.icns"));
  const arch = alvo === "darwin-arm64" ? "arm64" : "x86_64";
  run("swiftc", ["-O", "-target", `${arch}-apple-macos13.5`, join(source, "main.swift"), "-o", join(contents, "MacOS", "TermPad")], dest);
  run("codesign", ["--force", "--sign", "-", bundle], dest);
  return bundle;
}

/** Monta a pasta `termpad` pronta para rodar dentro de `work` e devolve o caminho dela. */
async function assemble(projectDir: string, alvo: Alvo, work: string): Promise<string> {
  const app = join(work, "termpad");
  mkdirSync(app);

  const files = run("git", ["ls-tree", "-r", "--name-only", "-z", "HEAD"], projectDir).split("\0").filter((f) => belongsInTarget(f, alvo));
  const source = join(work, "codigo.tar");
  run("git", ["archive", "--format=tar", "-o", source, "HEAD", "--", ...files], projectDir);
  run("tar", ["-xf", source, "-C", app], work);

  for (const f of files) {
    if (!/^(src|public|shell|ios)\/.*\.(ts|js|html|swift|sh|bash|zsh)$/.test(f) || lstatSync(join(app,f)).isSymbolicLink()) continue;
    const before = readFileSync(join(app, f), "utf8");
    const after = packageText(before, alvo === "win32-x64");
    if (after !== before) writeFileSync(join(app, f), after);
  }

  const node = nodeArchive(alvo);
  console.log(`Baixando ${node.url}…`);
  const res = await fetch(node.url);
  if (!res.ok) throw new Error(`Não consegui baixar o Node.js (HTTP ${res.status}).`);
  const data = new Uint8Array(await res.arrayBuffer());
  checkSha256(data, node.sha256);
  const nodeTar = join(work, alvo === "win32-x64" ? "node.zip" : "node.tar.gz");
  writeFileSync(nodeTar, data);
  if (alvo === "win32-x64") {
    if (process.platform === "win32") new PowerShell().json(`Add-Type -AssemblyName System.IO.Compression.FileSystem; [IO.Compression.ZipFile]::ExtractToDirectory($d.zip,$d.dest); $true | ConvertTo-Json`, { zip: nodeTar, dest: work }, 120000);
    else run("/usr/bin/unzip", ["-q", nodeTar, "-d", work], work);
    mkdirSync(join(app, "runtime"));
    renameSync(join(work, node.folder, "node.exe"), join(app, "runtime", "node.exe"));
  } else {
    run("tar", ["-xzf", nodeTar, "-C", work], work);
    mkdirSync(join(app, "runtime", "bin"), { recursive: true });
    renameSync(join(work, node.folder, "bin", "node"), join(app, "runtime", "bin", "node"));
  }
  renameSync(join(work, node.folder, "LICENSE"), join(app, "runtime", "LICENSE"));

  console.log("Instalando as dependências travadas…");
  run("npm", ["ci", "--omit=dev", "--ignore-scripts", "--no-audit", "--no-fund"], app);
  const pty = join(app, "node_modules", "node-pty");
  if (alvo.startsWith("linux-")) run("npm", ["rebuild", "node-pty", "--foreground-scripts"], app);
  const slim = join(work, "node-pty");
  for (const f of filesUnder(pty)) if (keepInNodePty(f, alvo)) { mkdirSync(dirname(join(slim, f)), { recursive: true }); cpSync(join(pty, f), join(slim, f)); }
  rmSync(pty, { recursive: true });
  renameSync(slim, pty);
  if (alvo.startsWith("darwin-")) chmodSync(join(pty, "prebuilds", alvo, "spawn-helper"), 0o755);

  const { version } = JSON.parse(readFileSync(join(app, "package.json"), "utf8")) as { version: string };
  const commit = run("git", ["rev-parse", "HEAD"], projectDir).trim();
  if (alvo.startsWith("darwin-")) buildSetupApp(projectDir, alvo, version, join(app, "instalador", "mac"));
  writeFileSync(join(app, PACKAGE_MARKER), `${JSON.stringify({ version, commit, alvo, node: NODE_VERSION }, null, 2)}\n`);
  return app;
}

/** Abre um shell de verdade com o Node e o node-pty do pacote (só quando o alvo é este computador). */
function smokeTest(app: string): void {
  const windows = process.platform === "win32";
  const code = `
    import { createRequire } from "node:module";
    const pty = createRequire(process.cwd() + "/package.json")("node-pty");
    let out = "";
    const p = pty.spawn(${JSON.stringify(windows ? join(process.env.SystemRoot ?? "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe") : "/bin/sh")}, ${JSON.stringify(windows ? ["-NoProfile", "-Command", "Write-Output ('pacote-'+(40+2))"] : ["-c", "echo pacote-$((40 + 2))"])}, { cols: 80, rows: 24, useConptyDll: ${windows} });
    p.onData((d) => (out += d));
    p.onExit(({ exitCode }) => process.exit(exitCode === 0 && out.includes("pacote-42") ? 0 : 1));
    setTimeout(() => process.exit(2), 10000);`;
  run(windows ? join(app, "runtime", "node.exe") : join(app, "runtime", "bin", "node"), ["--input-type=module", "-e", code], app, windows ? windowsPowerShellEnv() : { PATH: "/usr/bin:/bin" });
}

export async function buildPackage(projectDir: string, alvo: Alvo, outDir: string): Promise<string> {
  const problem = hostProblem(alvo);
  if (problem) throw new Error(problem);
  const work = mkdtempSync(join(tmpdir(), "termpad-pacote-"));
  try {
    const app = await assemble(projectDir, alvo, work);
    if (alvo === `${process.platform}-${process.arch}`) {
      smokeTest(app);
      console.log("✅ O Node e o terminal do pacote funcionam neste computador.");
    } else {
      console.log("⚠️ Pacote de outro processador: montado, mas não testado aqui.");
    }
    if (alvo.startsWith("linux-")) {
      const warning = glibcWarning(readFileSync(join(app, "node_modules", "node-pty", "build", "Release", "pty.node")));
      if (warning && process.env.CI) throw new Error(warning);
      if (warning) console.log(`⚠️ ${warning}`);
    }
    if (alvo === "win32-x64") writeFileSync(join(app, PACKAGE_LIST), JSON.stringify([...filesUnder(app), PACKAGE_LIST].map((f) => f.replaceAll("\\", "/")).sort()));
    writeInventory(app);
    mkdirSync(outDir, { recursive: true });
    const name = `termpad-${alvo}.${alvo === "win32-x64" ? "zip" : "tar.gz"}`;
    const out = join(outDir, name);
    // COPYFILE_DISABLE: sem os arquivos "._" que o tar do Mac cria.
    if (alvo === "win32-x64") {
      if (process.platform === "win32") new PowerShell().json(`Add-Type -AssemblyName System.IO.Compression.FileSystem; [IO.Compression.ZipFile]::CreateFromDirectory($d.app,$d.zip,[IO.Compression.CompressionLevel]::Optimal,$true); $true | ConvertTo-Json`, { app, zip: out }, 120000);
      else run("/usr/bin/zip", ["-qry", out, "termpad"], work);
    } else run("tar", ["-czf", out, "-C", work, "termpad"], work, { ...process.env, COPYFILE_DISABLE: "1" });
    writeFileSync(`${out}.sha256`, `${createHash("sha256").update(readFileSync(out)).digest("hex")}  ${name}\n`);
    // Lido pelo `termpad update` antes de baixar o resto.
    cpSync(join(app, PACKAGE_MARKER), join(outDir, `termpad-${alvo}.json`));
    return out;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

/** Preenche a versão no roteiro do instalador do Mac. */
export function distributionXml(template: string, version: string): string {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`Versão inesperada: ${version}`);
  return template.replaceAll("@VERSAO@", version);
}

/** TermPad.pkg: os dois pacotes do Mac num instalador só, sem assinatura (não há conta paga da Apple). */
export async function buildMacInstaller(projectDir: string, outDir: string): Promise<string> {
  const problem = hostProblem("darwin-arm64");
  if (problem) throw new Error(problem);
  const pieces = join(projectDir, "instalador", "mac");
  const { version } = JSON.parse(readFileSync(join(projectDir, "package.json"), "utf8")) as { version: string };
  const work = mkdtempSync(join(tmpdir(), "termpad-pkg-"));
  try {
    const root = join(work, "raiz");
    await Promise.all([buildPackage(projectDir, "darwin-arm64", root), buildPackage(projectDir, "darwin-x64", root)]);
    run("pkgbuild", ["--root", root, "--scripts", join(pieces, "scripts"), "--identifier", "io.github.seraphim82.termpad", "--version", version,
      "--install-location", "/Library/Caches/termpad-instalador", join(work, "termpad-arquivos.pkg")], work);
    const xml = join(work, "distribution.xml");
    writeFileSync(xml, distributionXml(readFileSync(join(pieces, "distribution.xml"), "utf8"), version));
    mkdirSync(outDir, { recursive: true });
    const out = join(outDir, "TermPad.pkg");
    run("productbuild", ["--distribution", xml, "--resources", join(pieces, "recursos"), "--package-path", work, out], work);
    writeFileSync(`${out}.sha256`, `${createHash("sha256").update(readFileSync(out)).digest("hex")}  TermPad.pkg\n`);
    // Soltos também: é deles que o `termpad update` se serve.
    for (const f of readdirSync(root)) cpSync(join(root, f), join(outDir, f));
    return out;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [alvo, out = "pacotes"] = process.argv.slice(2);
  const projectDir = join(dirname(fileURLToPath(import.meta.url)), "..");
  if (alvo !== "mac" && !isAlvo(alvo)) {
    console.error(`Uso: npm run pacote -- <mac | ${Object.keys(NODE_SHA256).join(" | ")}> [pasta de saída]`);
    process.exit(1);
  }
  try {
    if (!existsSync(join(projectDir, ".git"))) throw new Error("Monte o pacote numa cópia do GitHub (falta a pasta .git).");
    console.log(`✅ ${await (alvo === "mac" ? buildMacInstaller(projectDir, resolve(out)) : buildPackage(projectDir, alvo, resolve(out)))}`);
  } catch (err) {
    console.error(`❌ ${(err as Error).message}`);
    process.exit(1);
  }
}
