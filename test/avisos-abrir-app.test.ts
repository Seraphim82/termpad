/** Tocar no aviso do TP Avisos leva ao app: termpad://abrir?c=<impressão digital do computador>. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
// @ts-ignore: módulo JS do navegador, testado direto no Node.
import { appLink, scopeOf } from "../public/avisos.js";

const root = fileURLToPath(new URL("..", import.meta.url));
const read = (p: string) => readFileSync(join(root, p), "utf8");
const idOf = async (origin: string) => /\/s\/([0-9a-f]{16})\/$/.exec(await scopeOf(origin))![1]!;

test("o endereço leva só a impressão digital do computador", async () => {
  const id = await idOf("https://linux.rede.ts.net");
  assert.equal(appLink(id), `termpad://abrir?c=${id}`);
  for (const bad of [null, undefined, "", "abc", `${id}0`, id.toUpperCase(), `${id}&t=x`, 3, {}]) assert.equal(appLink(bad), null, String(bad));
});

test("app e página calculam a mesma impressão; endereço estranho não escolhe servidor", { skip: process.platform !== "darwin" }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "termpad-abrir-swift-"));
  const linux = await idOf("https://linux.rede.ts.net"), mac = await idOf("https://mac.rede.ts.net:8443");
  try {
    writeFileSync(join(dir, "main.swift"), `import Foundation
func expect(_ ok: Bool, _ msg: String) { if !ok { fputs("FAIL: \\(msg)\\n", stderr); exit(1) } }
func p(_ name: String, _ url: String) -> ServerProfile { ServerProfile(id: UUID(), name: name, baseURL: url, token: "segredo", platform: nil) }
let all = [p("Http", "http://100.64.0.1:7681/"), p("Mac", "https://mac.rede.ts.net:8443/"), p("Linux", "https://Linux.rede.ts.net/")]
func pick(_ s: String) -> String? { URL(string: s).flatMap { AvisosSetup.profile(for: $0, in: all) }?.name }
expect(pick("termpad://abrir?c=${linux}") == "Linux", "Linux")
expect(pick("termpad://abrir/?c=${mac}") == "Mac", "Mac com porta")
expect(AvisosSetup.fingerprint("http://100.64.0.1:7681/") == nil, "sem HTTPS")
expect(AvisosSetup.profile(for: URL(string: "termpad://abrir?c=${linux}")!, in: []) == nil, "nada salvo")
for bad in ["termpad://abrir", "termpad://abrir?c=", "termpad://abrir?c=0123456789abcdef", "termpad://apagar?c=${linux}", "https://abrir?c=${linux}",
  "termpad://abrir/x?c=${linux}", "termpad://abrir?c=${linux}&t=token", "termpad://abrir?c=${linux}&c=${mac}", "termpad://abrir?c=${linux}#t=token",
  "termpad://u:s@abrir?c=${linux}", "termpad://abrir:1?c=${linux}", "termpad://abrir?d=${linux}", "termpad:abrir?c=${linux}"] { expect(pick(bad) == nil, bad) }
func settings(_ body: Any, _ main: Bool = true, _ host: String = "mac.rede.ts.net") -> Bool {
  ConnectionConfig.isSettingsRequest(body, isMainFrame: main, originScheme: "https", originHost: host, originPort: 8443, baseURL: "https://mac.rede.ts.net:8443/") }
expect(settings(true), "página do servidor pede a configuração")
expect(!settings(true, false) && !settings(true, true, "outro.ts.net") && !settings(false) && !settings("true") && !settings(["on": true]), "o resto não")
`);
    const bin = join(dir, "t");
    execFileSync("swiftc", [join(root, "ios/Termpad/ConnectionConfig.swift"), join(dir, "main.swift"), "-o", bin], { stdio: "pipe" });
    execFileSync(bin, { stdio: "pipe" });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("app: registra só termpad://, não troca com a configuração aberta e solta o canal da página", () => {
  const plist = read("ios/Termpad/Info.plist");
  assert.match(plist, /<key>CFBundleURLSchemes<\/key>\s*<array>\s*<string>termpad<\/string>\s*<\/array>/);
  const view = read("ios/Termpad/ContentView.swift");
  assert.match(view, /\.onOpenURL \{ url in\s*guard !showSettings, let target = AvisosSetup\.profile\(for: url, in: vault\.profiles\)/);
  const web = read("ios/Termpad/TerminalWebView.swift");
  assert.match(web, /add\(context\.coordinator, name: "termpadSettings"\)/);
  assert.match(web, /removeScriptMessageHandler\(forName: "termpadSettings"\)/);
});

test("toque no aviso: tela fechada abre com o computador; tela aberta recebe a mensagem e vem para a frente", async () => {
  const id = await idOf("https://linux.rede.ts.net");
  const on: Record<string, (e: unknown) => void> = {};
  const log: unknown[] = [];
  let windows: unknown[] = [];
  const self = {
    addEventListener: (n: string, f: (e: unknown) => void) => (on[n] = f),
    skipWaiting() {},
    registration: { scope: `https://mac.rede.ts.net/avisos/s/${id}/`, showNotification() {} },
    clients: { matchAll: async () => windows, openWindow: (u: string) => log.push(["abre", u]) },
  };
  vm.runInNewContext(read("public/avisos-sw.js"), { self, URL });
  const tap = async () => {
    const waits: Promise<unknown>[] = [];
    on.notificationclick!({ notification: { close() {} }, waitUntil: (p: Promise<unknown>) => waits.push(p) });
    await Promise.all(waits);
  };
  await tap();
  windows = [{ url: "https://mac.rede.ts.net/avisos/#p=x", postMessage: (m: { aviso: string }) => log.push(["mensagem", m.aviso]), focus: () => log.push(["frente"]) }];
  await tap();
  assert.deepEqual(log, [["abre", `/avisos/?c=${id}`], ["mensagem", id], ["frente"]]);
});
