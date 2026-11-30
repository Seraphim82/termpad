/**
 * Compila e executa testes unitários reais em Swift contra ios/Termpad/ConnectionConfig.swift
 * (parsing de links, validação de tokens e operações do ServerVault).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const CONFIG_SWIFT = join(ROOT, "ios", "Termpad", "ConnectionConfig.swift");

test("Swift ConnectionConfig, ServerProfile e ServerVault passam em todos os cenários", {
  skip: process.platform !== "darwin",
}, () => {
  const dir = mkdtempSync(join(tmpdir(), "termpad-swift-test-"));
  const mainSwift = join(dir, "main.swift");
  const bin = join(dir, "swift-tests");

  writeFileSync(
    mainSwift,
    `import Foundation

func expect(_ cond: Bool, _ msg: String) {
    if !cond {
        fputs("FAIL: \\(msg)\\n", stderr)
        exit(1)
    }
}

// 1. Parsing válido com Tailscale + fragmento #t=
let c1 = ConnectionConfig.parse(rawLink: "http://100.64.0.10:7681/#t=ABC_123")
expect(c1 != nil, "deveria aceitar link Tailscale válido")
expect(c1?.baseURL == "http://100.64.0.10:7681/", "baseURL limpa esperada")
expect(c1?.token == "ABC_123", "token extraído do fragmento")
expect(c1?.launchURL?.absoluteString == "http://100.64.0.10:7681/#t=ABC_123", "launchURL correta")

// 2. Parsing sem esquema + token manual
let c2 = ConnectionConfig.parse(rawLink: "192.168.1.50:7681", manualToken: "tok999")
expect(c2?.baseURL == "http://192.168.1.50:7681/", "deveria adicionar http://")
expect(c2?.token == "tok999", "deveria usar token manual")

// 3. Rejeição de links inválidos / inseguros / sem token
expect(ConnectionConfig.parse(rawLink: "") == nil, "vazio deve falhar")
expect(ConnectionConfig.parse(rawLink: "http://100.64.0.10:7681/") == nil, "sem token deve falhar")
expect(ConnectionConfig.parse(rawLink: "javascript:alert(1)#t=abc") == nil, "javascript: deve falhar")
expect(ConnectionConfig.parse(rawLink: "file:///etc/passwd#t=abc") == nil, "file: deve falhar")

// 4. ServerVault: múltiplos servidores, seleção, remoção e fallback do ativo
var vault = ServerVault()
let p1 = ServerProfile.parse(name: "Mac Casa", rawLink: "http://100.64.0.10:7681/#t=t1")!
let p2 = ServerProfile.parse(name: "", rawLink: "http://100.64.0.20:7681/#t=t2")!
expect(p1.name == "Mac Casa", "nome personalizado preservado")
expect(p2.name == "100.64.0.20", "fallback para host quando nome vazio")

vault.upsert(p1)
vault.upsert(p2)
expect(vault.profiles.count == 2, "2 servidores salvos")
expect(vault.activeProfile?.id == p2.id, "último adicionado fica ativo")

vault.select(p1.id)
expect(vault.activeProfile?.id == p1.id, "troca de servidor ativo")

vault.remove(id: p1.id)
expect(vault.profiles.count == 1, "remoção reduz lista")
expect(vault.activeProfile?.id == p2.id, "remover o ativo faz fallback pro próximo")

// 5. Classificação de hosts para confirmação segura de QR Code
expect(ConnectionConfig.classifyHost("100.64.0.10") == .tailscale, "100.64.0.10 é Tailscale")
expect(ConnectionConfig.classifyHost("100.127.255.255") == .tailscale, "100.127.255.255 é Tailscale")
expect(ConnectionConfig.classifyHost("meu-mac.tail1234.ts.net") == .tailscaleName, "*.ts.net é tailscaleName (não confiável automaticamente por causa do Funnel)")
expect(ConnectionConfig.classifyHost("192.168.1.50") == .privateNetwork, "192.168.x é privado")
expect(ConnectionConfig.classifyHost("10.0.0.5") == .privateNetwork, "10.x é privado")
expect(ConnectionConfig.classifyHost("172.16.0.1") == .privateNetwork, "172.16.x é privado")
expect(ConnectionConfig.classifyHost("127.0.0.1") == .privateNetwork, "loopback é privado")
expect(ConnectionConfig.classifyHost("localhost") == .privateNetwork, "localhost é privado")
expect(ConnectionConfig.classifyHost("meu-mac.local") == .privateNetwork, "*.local é privado")
expect(ConnectionConfig.classifyHost("100.1.2.3") == .publicHost, "100.1.2.3 está fora de 100.64/10 (público)")
expect(ConnectionConfig.classifyHost("100.128.0.1") == .publicHost, "100.128.0.1 está fora de 100.64/10 (público)")
expect(ConnectionConfig.classifyHost("172.32.0.1") == .publicHost, "172.32.0.1 é público")
expect(ConnectionConfig.classifyHost("evil.com") == .publicHost, "domínio externo é público")
expect(p1.hostAndPortLabel == "100.64.0.10:7681", "hostAndPortLabel inclui porta")
expect(p1.hostClassification == .tailscale, "ServerProfile classifica host corretamente")

// 6. Política de navegação do WKWebView (downloads blob:, links externos e bloqueio XSS)
let allowed = URL(string: "http://100.64.0.10:7681/")!
expect(ConnectionConfig.navigationDecision(for: URL(string: "blob:http://100.64.0.10:7681/abc")!, allowedURL: allowed, shouldPerformDownload: true) == .download, "blob: dispara download")
expect(ConnectionConfig.navigationDecision(for: URL(string: "http://100.64.0.10:7681/file.pdf")!, allowedURL: allowed, shouldPerformDownload: true) == .download, "shouldPerformDownload dispara download")
expect(ConnectionConfig.navigationDecision(for: URL(string: "http://100.64.0.10:7681/")!, allowedURL: allowed, shouldPerformDownload: false) == .allow, "mesmo host é permitido")
expect(ConnectionConfig.navigationDecision(for: URL(string: "https://github.com/Seraphim82/termpad")!, allowedURL: allowed, shouldPerformDownload: false) == .openExternally, "link externo abre no Safari")
expect(ConnectionConfig.navigationDecision(for: URL(string: "javascript:alert(1)")!, allowedURL: allowed, shouldPerformDownload: false) == .cancel, "javascript: é cancelado")
expect(ConnectionConfig.navigationDecision(for: URL(string: "file:///etc/passwd")!, allowedURL: allowed, shouldPerformDownload: false) == .cancel, "file: é cancelado")

// 7. Reescanear o QR do mesmo servidor (ex.: após token:rotate) atualiza o token sem duplicar
var v7 = ServerVault()
let old = ServerProfile.parse(name: "Mac Casa", rawLink: "https://meu-mac.tail1234.ts.net/#t=tokenVelho")!
let other = ServerProfile.parse(name: "Trabalho", rawLink: "http://100.64.0.20:7681/#t=t2")!
v7.upsert(old)
v7.upsert(other)
let rescanned = ServerProfile.parse(name: "", rawLink: "https://MEU-MAC.tail1234.ts.net/#t=tokenNovo")!
expect(rescanned.id != old.id, "parse gera id novo a cada leitura")
v7.upsert(rescanned)
expect(v7.profiles.count == 2, "mesmo servidor não duplica (host sem diferenciar maiúsculas)")
expect(v7.profiles.first(where: { $0.id == old.id })?.token == "tokenNovo", "token antigo substituído pelo novo")
expect(v7.profiles.first(where: { $0.id == old.id })?.name == "Mac Casa", "nome personalizado mantido")
expect(v7.activeProfile?.id == old.id, "servidor reescaneado fica ativo")
expect(v7.activeProfile?.token == "tokenNovo", "ativo usa o token novo")

// Porta ou esquema diferentes são servidores diferentes
let otherPort = ServerProfile.parse(name: "", rawLink: "https://meu-mac.tail1234.ts.net:8443/#t=x")!
v7.upsert(otherPort)
expect(v7.profiles.count == 3, "porta diferente é outro servidor")

// Cofres antigos com duplicatas são limpos ao salvar o mesmo servidor de novo
var v8 = ServerVault()
let d1 = ServerProfile.parse(name: "", rawLink: "https://dup.tail1234.ts.net/#t=a")!
let d2 = ServerProfile.parse(name: "", rawLink: "https://dup.tail1234.ts.net/#t=b")!
v8.profiles = [d1, d2]
v8.activeID = d2.id
let d3 = ServerProfile.parse(name: "", rawLink: "https://dup.tail1234.ts.net/#t=c")!
v8.upsert(d3)
expect(v8.profiles.count == 1, "duplicatas antigas do mesmo servidor viram uma só")
expect(v8.activeProfile?.token == "c", "fica o token mais recente")

// Mesmo id continua funcionando como antes (edição de um perfil existente)
var edited = old
edited.name = "Mac Escritório"
v7.upsert(edited)
expect(v7.profiles.first(where: { $0.id == old.id })?.name == "Mac Escritório", "upsert por id ainda edita")

// 8. Aviso de app desatualizado (servidor atualizado por git pull, app não reinstalado)
expect(ConnectionConfig.compareVersions("1.2.1", "1.2.1") == 0, "versões iguais")
expect(ConnectionConfig.compareVersions("1.0", "1.2.1") < 0, "1.0 < 1.2.1")
expect(ConnectionConfig.compareVersions("1.10.0", "1.9.9") > 0, "comparação numérica, não alfabética")
expect(ConnectionConfig.compareVersions("2.0", "1.99.99") > 0, "major manda")
expect(ConnectionConfig.compareVersions("1.2", "1.2.0") == 0, "zeros à direita são iguais")
expect(ConnectionConfig.outdatedAppMessage(appVersion: "1.0", serverVersion: "1.2.1") != nil, "app mais velho gera aviso")
expect(ConnectionConfig.outdatedAppMessage(appVersion: "1.0", serverVersion: "1.2.1")!.contains("npm run ios:deploy"), "aviso ensina o comando")
expect(ConnectionConfig.outdatedAppMessage(appVersion: "1.2.1", serverVersion: "1.2.1") == nil, "mesma versão não avisa")
expect(ConnectionConfig.outdatedAppMessage(appVersion: "1.3.0", serverVersion: "1.2.1") == nil, "app mais novo não avisa")
expect(ConnectionConfig.outdatedAppMessage(appVersion: "1.0", serverVersion: "") == nil, "versão vazia não avisa")
expect(ConnectionConfig.outdatedAppMessage(appVersion: "1.0", serverVersion: "<script>") == nil, "versão inválida não avisa")
expect(ConnectionConfig.outdatedAppMessage(appVersion: "1.0", serverVersion: "1.2.1-beta") == nil, "só aceita formato numérico x.y.z")
expect(ConnectionConfig.versionURL(baseURL: "https://meu-mac.tail1234.ts.net/")?.absoluteString == "https://meu-mac.tail1234.ts.net/api/version", "URL da versão")
expect(ConnectionConfig.versionURL(baseURL: "http://100.64.0.10:7681/")?.absoluteString == "http://100.64.0.10:7681/api/version", "URL da versão com porta")

// 9. Token revogado no Mac (token:rotate) e rótulo de versão
expect(ConnectionConfig.tokenStatus(httpStatus: 200) == .valid, "200 = token válido")
expect(ConnectionConfig.tokenStatus(httpStatus: 401) == .rejected, "401 = token recusado")
expect(ConnectionConfig.tokenStatus(httpStatus: 429) == .unknown, "429 (muitas tentativas) não é token revogado")
expect(ConnectionConfig.tokenStatus(httpStatus: 500) == .unknown, "erro do servidor não apaga nada")
expect(ConnectionConfig.tokenStatus(httpStatus: 404) == .unknown, "Mac antigo sem /api/version não conta como recusa")
expect(ConnectionConfig.versionLabel(appVersion: "1.2.1", serverVersion: nil) == "termpad 1.2.1", "só a versão do app")
expect(ConnectionConfig.versionLabel(appVersion: "1.2.1", serverVersion: "1.2.1") == "termpad 1.2.1 · Mac 1.2.1", "app e Mac iguais")
expect(ConnectionConfig.versionLabel(appVersion: "1.0", serverVersion: "1.2.1") == "termpad 1.0 · Mac 1.2.1 (atualize o app)", "app desatualizado")
expect(ConnectionConfig.versionLabel(appVersion: "1.2.1", serverVersion: "<b>") == "termpad 1.2.1", "versão inválida do servidor é ignorada")

// 10. Depois que o token conecta, apaga os outros salvos para o mesmo Mac
var v10 = ServerVault()
let velho1 = ServerProfile.parse(name: "", rawLink: "https://mac.tail1234.ts.net/#t=velho1")!
let velho2 = ServerProfile.parse(name: "", rawLink: "https://MAC.tail1234.ts.net/#t=velho2")!
let outroMac = ServerProfile.parse(name: "Trabalho", rawLink: "http://100.64.0.20:7681/#t=t2")!
let atual = ServerProfile.parse(name: "", rawLink: "https://mac.tail1234.ts.net/#t=novo")!
v10.profiles = [velho1, outroMac, velho2, atual]
v10.activeID = atual.id
expect(v10.pruneOthers(forServerOf: atual.id) == true, "removeu entradas antigas")
expect(v10.profiles.count == 2, "fica o token que conectou + o outro Mac")
expect(v10.profiles.contains(where: { $0.id == atual.id }), "mantém o que conectou")
expect(v10.profiles.contains(where: { $0.id == outroMac.id }), "outro Mac não é tocado")
expect(v10.activeProfile?.token == "novo", "ativo continua o token novo")
expect(v10.pruneOthers(forServerOf: atual.id) == false, "segunda vez não muda nada")
expect(v10.pruneOthers(forServerOf: UUID()) == false, "id desconhecido não apaga nada")

print("SWIFT_TESTS_OK")
`,
  );

  try {
    execFileSync("/usr/bin/swiftc", [CONFIG_SWIFT, mainSwift, "-o", bin], { stdio: "pipe" });
    const out = execFileSync(bin, [], { encoding: "utf8" });
    assert.match(out, /SWIFT_TESTS_OK/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
