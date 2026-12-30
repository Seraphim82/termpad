/** Link do TP Avisos montado pelo app (AvisosSetup, em ConnectionConfig.swift) e lido pela tela (public/avisos.js). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
// @ts-ignore: módulo JS do navegador, testado direto no Node.
import { invitesFrom } from "../public/avisos.js";

const root = fileURLToPath(new URL("..", import.meta.url));

test("o app monta um link só, e o ícone lê todos os computadores dele", { skip: process.platform !== "darwin" }, () => {
  const dir = mkdtempSync(join(tmpdir(), "termpad-avisos-swift-"));
  try {
    writeFileSync(join(dir, "main.swift"), `import Foundation
func expect(_ ok: Bool, _ msg: String) { if !ok { fputs("FAIL: \\(msg)\\n", stderr); exit(1) } }
func p(_ name: String, _ url: String, _ platform: String?) -> ServerProfile { ServerProfile(id: UUID(), name: name, baseURL: url, token: "segredo", platform: platform) }
expect(AvisosSetup.origin("https://Mac.rede.ts.net/") == "https://mac.rede.ts.net", "origem limpa")
expect(AvisosSetup.origin("https://mac.rede.ts.net:443/") == "https://mac.rede.ts.net", "porta padrão")
for bad in ["http://100.64.0.1:7681/", "https://exemplo.com/", "https://x.ts.net/pasta", ""] { expect(AvisosSetup.origin(bad) == nil, bad) }
expect(AvisosSetup.codeURL(baseURL: "https://l.ts.net:8443/")?.absoluteString == "https://l.ts.net:8443/api/avisos/code", "endereço do código")
let a = String(repeating: "a", count: 22), b = String(repeating: "b", count: 22)
expect(AvisosSetup.code(from: Data("{\\"code\\":\\"\\(a)\\",\\"expiresInSec\\":180}".utf8)) == a, "código")
expect(AvisosSetup.code(from: Data("{\\"code\\":\\"x&m=1\\"}".utf8)) == nil, "código estranho")
let linux = p("Linux", "https://linux.rede.ts.net/", "linux"), win = p("Win", "https://win.rede.ts.net/", nil), mac = p("Mac", "https://mac.rede.ts.net:8443/", "darwin")
expect(AvisosSetup.ordered([linux, win, mac], activeID: win.id).map(\\.name) == ["Mac", "Win", "Linux"], "Mac primeiro, depois o ativo")
expect(AvisosSetup.problem(baseURL: mac.baseURL, httpStatus: 201, hasCode: true) == nil, "entrou")
expect(AvisosSetup.problem(baseURL: mac.baseURL, httpStatus: 404, hasCode: false)!.contains("atualizar"), "versão antiga")
expect(AvisosSetup.problem(baseURL: mac.baseURL, httpStatus: nil, hasCode: false) == "fora do ar", "fora do ar")
expect(AvisosSetup.problem(baseURL: "http://100.64.0.1:7681/", httpStatus: nil, hasCode: false)!.contains("HTTPS"), "sem HTTPS")
expect(AvisosSetup.link([]) == nil, "nada para ligar")
expect(AvisosSetup.link([.init(baseURL: linux.baseURL, code: b)])?.absoluteString == "https://linux.rede.ts.net/avisos/#p=\\(b)", "um só")
print(AvisosSetup.link([.init(baseURL: mac.baseURL, code: a), .init(baseURL: "http://100.64.0.1/", code: a), .init(baseURL: linux.baseURL, code: b)])!.absoluteString)
`);
    const bin = join(dir, "t");
    execFileSync("swiftc", [join(root, "ios/Termpad/ConnectionConfig.swift"), join(dir, "main.swift"), "-o", bin], { stdio: "pipe" });
    const link = execFileSync(bin, { encoding: "utf8" }).trim();
    assert.ok(!link.includes("segredo"), "o token não vai no link");
    assert.deepEqual(invitesFrom(link, "https://mac.rede.ts.net:8443"), [
      { origin: "https://mac.rede.ts.net:8443", code: "a".repeat(22) },
      { origin: "https://linux.rede.ts.net", code: "b".repeat(22) },
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("os nomes citados na tela existem no app", () => {
  const swift = readFileSync(join(root, "ios/Termpad/ContentView.swift"), "utf8");
  const html = readFileSync(join(root, "public/avisos.html"), "utf8");
  for (const label of ["Copiar link dos avisos", "Adicionar computador"]) {
    assert.ok(swift.includes(label), label);
    assert.ok(html.includes(label), label);
  }
  assert.ok(readFileSync(join(root, "ios/Termpad/TermpadApp.swift"), "utf8").includes("Configurar servidor"));
});
