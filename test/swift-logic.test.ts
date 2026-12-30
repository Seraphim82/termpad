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

// 3b. "Marcar na tela": só site da pessoa, nunca o próprio TermPad nem endereço com senha
let server = "https://mac.tail1.ts.net/"
for ok in ["https://mac.tail1.ts.net:5173/", "http://100.64.0.9:3000/a?b=1", "http://192.168.1.5:8080/"] {
    expect(ConnectionConfig.canPreview(URL(string: ok)!, serverBaseURL: server), "deveria mostrar \\(ok)")
}
for bad in ["https://mac.tail1.ts.net/", "https://mac.tail1.ts.net:443/x", "https://example.com/", "https://u:p@mac.tail1.ts.net:5173/", "file:///etc/hosts", "javascript:alert(1)"] {
    expect(!ConnectionConfig.canPreview(URL(string: bad)!, serverBaseURL: server), "não deveria mostrar \\(bad)")
}
func ask(_ body: Any, main: Bool = true, host: String = "mac.tail1.ts.net") -> PreviewRequest? {
    ConnectionConfig.previewFromPageMessage(body, isMainFrame: main, originScheme: "https", originHost: host, originPort: 0, baseURL: server)
}
let site: [String: Any] = ["url": "https://mac.tail1.ts.net:5173/", "session": "abc", "target": "zsh 1"]
expect(ask(site)?.session == "abc", "pedido certo")
expect(ask(site, main: false) == nil, "iframe não abre")
expect(ask(site, host: "outro.ts.net") == nil, "outra origem não abre")
expect(ask(["url": "https://example.com/", "session": "abc", "target": "x"]) == nil, "site público não abre")
expect(ask(["url": "https://mac.tail1.ts.net:5173/", "session": "", "target": "x"]) == nil, "sem aba não abre")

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

// 11. Validade do app (perfil embutido, conta gratuita = 7 dias) e aviso antes de vencer
let plistXML = """
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>ExpirationDate</key><date>2026-12-05T18:31:09Z</date>
<key>Name</key><string>iOS Team Provisioning Profile</string>
</dict></plist>
"""
var profileData = Data([0x30, 0x82, 0x0F, 0xFF, 0x00, 0x06])   // cabeçalho CMS binário
profileData.append(plistXML.data(using: .utf8)!)
profileData.append(Data([0xA0, 0x82, 0x00, 0x01]))              // assinatura binária no fim
let expiry = ConnectionConfig.provisionExpiry(fromProfileData: profileData)
expect(expiry == ISO8601DateFormatter().date(from: "2026-12-05T18:31:09Z"), "lê ExpirationDate do perfil")
expect(ConnectionConfig.provisionExpiry(fromProfileData: Data([0x00, 0x01, 0x02])) == nil, "perfil inválido = nil")
expect(ConnectionConfig.provisionExpiry(fromProfileData: Data()) == nil, "sem perfil (Simulador/App Store) = nil")

let iso = ISO8601DateFormatter()
let exp = iso.date(from: "2026-12-05T18:31:09Z")!
var utc = Calendar(identifier: .gregorian)
utc.timeZone = TimeZone(identifier: "UTC")!
expect(ConnectionConfig.expiryWarning(expiry: exp, now: iso.date(from: "2026-11-30T12:00:00Z")!, calendar: utc) == nil, "5 dias: sem pop-up")
expect(ConnectionConfig.expiryWarning(expiry: exp, now: iso.date(from: "2026-12-03T19:00:00Z")!, calendar: utc) == nil, "2 dias: ainda sem pop-up (o aviso é 1 dia antes)")
let w1 = ConnectionConfig.expiryWarning(expiry: exp, now: iso.date(from: "2026-12-04T12:00:00Z")!, calendar: utc)
expect(w1 != nil && w1!.contains("falta 1 dia") && w1!.contains("Reinstalar agora"), "1 dia antes: avisa e aponta o botão")
let w0 = ConnectionConfig.expiryWarning(expiry: exp, now: iso.date(from: "2026-12-05T10:00:00Z")!, calendar: utc)
expect(w0 != nil && w0!.contains("vence hoje") && w0!.contains("18:31"), "último dia: vence hoje, com a hora no fuso do calendário")
expect(ConnectionConfig.expiryWarning(expiry: exp, now: iso.date(from: "2026-12-06T00:00:00Z")!, calendar: utc) == nil, "já vencido: nada (o app nem abriria)")

let r = ConnectionConfig.expiryReminderDate(expiry: exp, now: iso.date(from: "2026-11-30T12:00:00Z")!)
expect(r == iso.date(from: "2026-12-04T18:31:09Z"), "lembrete 24h antes de vencer")
expect(ConnectionConfig.expiryReminderDate(expiry: exp, now: iso.date(from: "2026-12-05T00:00:00Z")!) == nil, "menos de 24h: sem lembrete (o pop-up cobre)")

// 12. Botão "Reinstalar agora": URL da rota e mensagem para cada resposta do Mac
expect(ConnectionConfig.redeployURL(baseURL: "https://mac.tail1234.ts.net/")?.absoluteString == "https://mac.tail1234.ts.net/api/redeploy", "URL do redeploy")
expect(ConnectionConfig.redeployResultMessage(httpStatus: 202).contains("fecha sozinho"), "202: avisa que o app vai fechar")
expect(ConnectionConfig.redeployResultMessage(httpStatus: 409).contains("já está"), "409: já em andamento")
expect(ConnectionConfig.redeployResultMessage(httpStatus: 503).contains("npm run ios:deploy"), "503: ensina o comando manual")
expect(ConnectionConfig.redeployResultMessage(httpStatus: 401).contains("token"), "401: token recusado")
expect(ConnectionConfig.redeployResultMessage(httpStatus: 429).contains("10 segundos") && ConnectionConfig.redeployResultMessage(httpStatus: 429).contains("1 minuto"), "429: explica as duas esperas (falha 10 s, sucesso 1 min)")
expect(ConnectionConfig.redeployResultMessage(httpStatus: 500).contains("npm run ios:deploy"), "500: processo não iniciou, ensina o comando manual")
expect(ConnectionConfig.redeployResultMessage(httpStatus: nil).contains("npm run ios:deploy"), "sem rede: ensina o comando manual")

// 13. Status de falha do redeploy e reload quando só o #t= muda
expect(ConnectionConfig.redeployStatusURL(baseURL: "https://mac.tail1234.ts.net/")?.absoluteString == "https://mac.tail1234.ts.net/api/redeploy/status", "URL do status do redeploy")
expect(ConnectionConfig.redeployFailureMessage(state: "idle", exitCode: nil, tail: "") == nil, "idle não avisa")
expect(ConnectionConfig.redeployFailureMessage(state: "succeeded", exitCode: 0, tail: "ok") == nil, "succeeded não avisa")
let failMsg = ConnectionConfig.redeployFailureMessage(state: "failed", exitCode: 1, tail: "l1\\nl2\\nerro: iPad bloqueado")
expect(failMsg != nil && failMsg!.contains("iPad bloqueado") && failMsg!.contains("código 1"), "failed mostra código e fim do log")

let uOld = URL(string: "https://mac.tail1234.ts.net/#t=velho")!
let uNew = URL(string: "https://mac.tail1234.ts.net/#t=novo")!
let uOther = URL(string: "http://100.64.0.20:7681/#t=novo")!
expect(ConnectionConfig.isTokenOnlyChange(from: uOld, to: uNew) == true, "mesmo servidor + fragmento diferente = isTokenOnlyChange")
expect(ConnectionConfig.isTokenOnlyChange(from: uOld, to: uOld) == false, "mesma URL = false")
expect(ConnectionConfig.isTokenOnlyChange(from: uOld, to: uOther) == false, "outro servidor = false")
expect(ConnectionConfig.isTokenOnlyChange(from: nil, to: uNew) == false, "primeira carga = false")

// 14. Reload de verdade quando só o #t= muda: URL com parâmetro novo (não é troca de âncora)
let tokOld = URL(string: "https://mac.tail1234.ts.net/#t=velho")!
let tokNew = URL(string: "https://mac.tail1234.ts.net/#t=novo")!
let forced = ConnectionConfig.forcedReloadURL(tokNew, nonce: "abc123")
expect(forced.absoluteString == "https://mac.tail1234.ts.net/?termpad_reload=abc123#t=novo", "acrescenta o parâmetro e mantém o token no #t=")
expect(ConnectionConfig.isTokenOnlyChange(from: tokOld, to: tokNew), "mesmo servidor, só o token mudou")
let again = ConnectionConfig.forcedReloadURL(forced, nonce: "xyz")
expect(again.absoluteString == "https://mac.tail1234.ts.net/?termpad_reload=xyz#t=novo", "troca o parâmetro anterior em vez de acumular")
let withPort = ConnectionConfig.forcedReloadURL(URL(string: "http://100.64.0.10:7681/#t=k")!, nonce: "1")
expect(withPort.host == "100.64.0.10" && withPort.port == 7681 && withPort.fragment == "t=k", "preserva host, porta e token")

// 15. Chave do aviso de falha do redeploy (persistida para não repetir a cada abertura)
expect(ConnectionConfig.redeployFailureKey(baseURL: "https://mac.tail1234.ts.net/", finishedAt: "2026-11-30T12:01:00.000Z") == "https://mac.tail1234.ts.net/|2026-11-30T12:01:00.000Z", "chave = servidor + fim do deploy")
expect(ConnectionConfig.redeployFailureKey(baseURL: "https://a/", finishedAt: nil) == "https://a/|", "sem data de fim")

// Pareamento de uso único (#p=, 3 minutos)
let pairCode = "AbCdEfGhIjKlMnOpQrSt_-"
let pl = ConnectionConfig.parsePairingLink("https://mac.tail1234.ts.net/#p=\\(pairCode)")
expect(pl == PairingLink(baseURL: "https://mac.tail1234.ts.net/", code: pairCode), "lê endereço e código do QR novo")
expect(ConnectionConfig.parsePairingLink("http://100.64.0.10:7681/#p=\\(pairCode)")?.baseURL == "http://100.64.0.10:7681/", "aceita IP do Tailscale com porta")
expect(ConnectionConfig.parsePairingLink("https://mac.tail1234.ts.net/#t=tokenAntigo123") == nil, "QR antigo (#t=) não é link de pareamento")
expect(ConnectionConfig.parsePairingLink("https://mac.tail1234.ts.net/#p=curto") == nil, "código com tamanho errado")
expect(ConnectionConfig.parsePairingLink("https://mac.tail1234.ts.net/#p=AbCdEfGhIjKlMnOpQrSt%2F") == nil, "código com caractere estranho")
expect(ConnectionConfig.parsePairingLink("javascript:alert(1)#p=\\(pairCode)") == nil, "só http/https")
expect(ConnectionConfig.parsePairingLink("") == nil, "vazio")
expect(ServerProfile.parse(name: "", rawLink: "https://mac.tail1234.ts.net/#p=\\(pairCode)") == nil, "QR novo não vira servidor sem trocar o código")
expect(ConnectionConfig.pairURL(baseURL: "https://mac.tail1234.ts.net/")?.absoluteString == "https://mac.tail1234.ts.net/api/pair", "rota de pareamento")

// Item 8b: colar o link do QR novo (#p=) no campo funciona igual ao scanner
let fixedID = UUID()
let pasted = AddServerInput.classify(id: fixedID, name: "  Mac Casa ", rawLink: "  https://mac.tail1234.ts.net/#p=\\(pairCode)\\n")
expect(pasted == .pairing(ServerProfile(id: fixedID, name: "Mac Casa", baseURL: "https://mac.tail1234.ts.net/", token: ""), code: pairCode), "link #p= colado vira pareamento (com espaços e quebra de linha em volta)")
if case .pairing(let p, _) = AddServerInput.classify(name: "", rawLink: "https://mac.tail1234.ts.net/#p=\\(pairCode)") {
    expect(p.name == "mac.tail1234.ts.net" && p.token.isEmpty, "sem nome usa o host; token só depois de trocar o código")
} else { expect(false, "deveria ser pareamento") }
if case .token(let p) = AddServerInput.classify(name: "", rawLink: "http://100.64.0.10:7681/#t=tok123") {
    expect(p.token == "tok123", "link #t= continua salvando direto")
} else { expect(false, "deveria ser token") }
if case .token(let p) = AddServerInput.classify(name: "", rawLink: "http://100.64.0.10:7681/", manualToken: "manual1") {
    expect(p.token == "manual1", "token digitado no campo continua valendo")
} else { expect(false, "deveria usar o token digitado") }
expect(AddServerInput.classify(name: "", rawLink: "https://mac.tail1234.ts.net/#p=curto") == nil, "código ruim colado = inválido")
expect(AddServerInput.classify(name: "", rawLink: "javascript:alert(1)#p=\\(pairCode)") == nil, "só http/https")
expect(AddServerInput.classify(name: "", rawLink: "") == nil, "vazio")

// Item 8b: token aceito pela página só vale do frame principal, da mesma origem, com formato de token
let tsBase = "https://mac.tail1234.ts.net/"
expect(ConnectionConfig.isSameOrigin(scheme: "https", host: "MAC.tail1234.ts.net", port: 0, baseURL: tsBase), "porta 0 = padrão; host sem diferenciar maiúsculas")
expect(ConnectionConfig.isSameOrigin(scheme: "https", host: "mac.tail1234.ts.net", port: 443, baseURL: tsBase), "443 explícita")
expect(ConnectionConfig.isSameOrigin(scheme: "http", host: "100.64.0.10", port: 7681, baseURL: "http://100.64.0.10:7681/"), "IP com porta")
expect(!ConnectionConfig.isSameOrigin(scheme: "http", host: "mac.tail1234.ts.net", port: 0, baseURL: tsBase), "esquema diferente")
expect(!ConnectionConfig.isSameOrigin(scheme: "https", host: "outro.ts.net", port: 0, baseURL: tsBase), "host diferente")
expect(!ConnectionConfig.isSameOrigin(scheme: "http", host: "100.64.0.10", port: 7682, baseURL: "http://100.64.0.10:7681/"), "porta diferente")
func pageToken(_ body: Any, main: Bool = true, host: String = "mac.tail1234.ts.net", current: String = "antigo123") -> String? {
    ConnectionConfig.tokenFromPageMessage(body, isMainFrame: main, originScheme: "https", originHost: host, originPort: 0, baseURL: tsBase, currentToken: current)
}
expect(pageToken(["token": "novoToken_123-abc"]) == "novoToken_123-abc", "token novo da página aceito")
expect(pageToken(["token": "novoToken_123-abc"], main: false) == nil, "iframe não vale")
// Item 11: texto que a página pede para o app copiar (seleção com o dedo)
func pageCopy(_ body: Any, main: Bool = true, host: String = "mac.tail1234.ts.net") -> String? {
    ConnectionConfig.copyTextFromPageMessage(body, isMainFrame: main, originScheme: "https", originHost: host, originPort: 0, baseURL: tsBase)
}
expect(pageCopy(["text": "git status\\nok"]) == "git status\\nok", "seleção da página copiada como veio")
expect(pageCopy(["text": "x"], main: false) == nil, "copiar: iframe não vale")
expect(pageCopy(["text": "x"], host: "outro.ts.net") == nil, "copiar: outra origem não vale")
expect(pageCopy(["text": ""]) == nil, "copiar: vazio não")
expect(pageCopy(["text": 42]) == nil, "copiar: só texto")
expect(pageCopy("solto") == nil, "copiar: só objeto { text }")
expect(pageCopy(["text": String(repeating: "a", count: ConnectionConfig.maxPageCopyChars)]) != nil, "copiar: no limite passa")
expect(pageCopy(["text": String(repeating: "a", count: ConnectionConfig.maxPageCopyChars + 1)]) == nil, "copiar: acima do limite não")
// 2.5, item 2: "Mac" ou "servidor" conforme o que o servidor informa; sem informar, continua "Mac"
expect(HostSystem.from(platform: nil) == .mac && HostSystem.from(platform: "") == .mac, "servidor antigo: Mac")
expect(HostSystem.from(platform: "darwin") == .mac, "darwin: Mac")
expect(HostSystem.from(platform: "linux") == .other && HostSystem.from(platform: "win32") == .other, "outros sistemas: servidor")
expect(HostSystem.cleanPlatform("linux") == "linux" && HostSystem.cleanPlatform("win32") == "win32", "nome de sistema aceito")
for odd in [nil, "", "Linux", "li nux", "<b>", "línux", String(repeating: "a", count: 17)] as [String?] {
    expect(HostSystem.cleanPlatform(odd) == nil, "nome estranho não é guardado: \\(odd ?? "nil")")
}
let outLinux = ConnectionConfig.outdatedAppMessage(appVersion: "1.0", serverVersion: "2.5.0", system: .other)!
expect(outLinux.hasPrefix("O servidor está na versão 2.5.0") && outLinux.contains("por um Mac") && outLinux.contains("npm run ios:deploy"), "versão no Linux: servidor, e a atualização é pelo Mac")
expect(ConnectionConfig.outdatedAppMessage(appVersion: "1.0", serverVersion: "2.5.0")!.hasPrefix("O Mac está na versão 2.5.0"), "versão no Mac: igual a antes")
expect(ConnectionConfig.outdatedAppMessage(appVersion: "2.5.0", serverVersion: "2.5.0", system: .other) == nil, "mesma versão não avisa no Linux")
expect(ConnectionConfig.versionLabel(appVersion: "2.5.0", serverVersion: "2.5.0", system: .other) == "termpad 2.5.0 · servidor 2.5.0", "rótulo no Linux")
for status in [nil, 202, 401, 503] as [Int?] {
    expect(ConnectionConfig.redeployResultMessage(httpStatus: status, system: .other) == ConnectionConfig.reinstallOnMac, "reinstalar ligado ao Linux: explica que é pelo Mac")
}
expect(ConnectionConfig.redeployResultMessage(httpStatus: 202).hasPrefix("O Mac começou"), "reinstalar no Mac: igual a antes")
let expLinux = ISO8601DateFormatter().date(from: "2026-12-05T18:31:09Z")!
let nowLinux = ISO8601DateFormatter().date(from: "2026-12-04T19:00:00Z")!
let warnLinux = ConnectionConfig.expiryWarning(expiry: expLinux, now: nowLinux, system: .other)!
expect(warnLinux.contains("vence") && warnLinux.contains(ConnectionConfig.reinstallOnMac) && !warnLinux.contains("Toque em Reinstalar agora"), "vencimento no Linux: pelo Mac, sem botão que não existe")
expect(ConnectionConfig.expiryWarning(expiry: expLinux, now: nowLinux)!.contains("Toque em Reinstalar agora"), "vencimento no Mac: igual a antes")
expect(ConnectionConfig.expiryReminderBody().hasPrefix("Abra o termpad e toque em Reinstalar agora"), "lembrete no Mac: igual a antes")
expect(ConnectionConfig.expiryReminderBody(system: .other).contains("seu Mac"), "lembrete no Linux: pelo Mac")
// Lista salva antes da 2.5 (sem o campo) continua abrindo, com os tokens
let oldVaultJSON = "{\\"profiles\\":[{\\"id\\":\\"\\(UUID().uuidString)\\",\\"name\\":\\"Mac Casa\\",\\"baseURL\\":\\"http://100.64.0.10:7681/\\",\\"token\\":\\"t1\\"}]}"
let oldVault = try? JSONDecoder().decode(ServerVault.self, from: Data(oldVaultJSON.utf8))
expect(oldVault?.profiles.first?.token == "t1" && oldVault?.profiles.first?.system == .mac, "lista antiga abre como Mac")
// Mac e Linux lado a lado: trocar, gravar, ler e reescanear não perde token nem sistema
var both = ServerVault()
let hostMac = ServerProfile.parse(name: "Mac", rawLink: "http://100.64.0.10:7681/#t=tokMac")!
let hostLinux = ServerProfile.parse(name: "Linux", rawLink: "http://100.64.0.30:7681/#t=tokLinux")!
both.upsert(hostMac)
both.upsert(hostLinux)
expect(both.setPlatform("linux", for: hostLinux.id) && both.setPlatform("darwin", for: hostMac.id), "sistema guardado")
expect(!both.setPlatform("linux", for: hostLinux.id), "igual: nada a gravar")
expect(!both.setPlatform("linux", for: UUID()), "servidor fora da lista: nada muda")
both = try! JSONDecoder().decode(ServerVault.self, from: JSONEncoder().encode(both))
expect(both.activeProfile?.token == "tokLinux" && both.activeProfile?.system == .other, "Linux ativo")
both.select(hostMac.id)
expect(both.activeProfile?.token == "tokMac" && both.activeProfile?.system == .mac, "trocou para o Mac com o token dele")
both.select(hostLinux.id)
expect(both.activeProfile?.token == "tokLinux" && both.activeProfile?.system == .other, "voltou para o Linux com o token dele")
both.upsert(ServerProfile.parse(name: "", rawLink: "http://100.64.0.30:7681/#t=tokNovo")!)
expect(both.profiles.count == 2 && both.activeProfile?.token == "tokNovo" && both.activeProfile?.system == .other, "QR novo do Linux: token novo, mesmo sistema")
expect(both.setPlatform(nil, for: hostLinux.id) && both.activeProfile?.system == .mac, "servidor que deixou de informar volta a Mac")
// Item 18: a página pede para manter a tela ligada
func pageAwake(_ body: Any, main: Bool = true, host: String = "mac.tail1234.ts.net") -> Bool? {
    ConnectionConfig.awakeFromPageMessage(body, isMainFrame: main, originScheme: "https", originHost: host, originPort: 0, baseURL: tsBase)
}
expect(pageAwake(["on": true]) == true, "tela: liga")
expect(pageAwake(["on": false]) == false, "tela: desliga")
expect(pageAwake(["on": true], main: false) == nil, "tela: iframe não vale")
expect(pageAwake(["on": true], host: "outro.ts.net") == nil, "tela: outra origem não vale")
expect(pageAwake(["on": "true"]) == nil, "tela: texto não vale")
expect(pageAwake(["outro": true]) == nil, "tela: sem o campo")
expect(pageAwake(true) == nil, "tela: só objeto { on }")
expect(pageToken(["token": "novoToken_123-abc"], host: "evil.example") == nil, "outra origem não vale")
expect(pageToken(["token": "antigo123"]) == nil, "igual ao salvo: nada a fazer")
expect(pageToken(["token": ""]) == nil, "vazio")
expect(pageToken(["token": String(repeating: "a", count: 201)]) == nil, "longo demais")
expect(pageToken(["token": "a b"]) == nil, "com espaço")
expect(pageToken(["token": "a#t=b"]) == nil, "com #")
expect(pageToken(["token": "a&b"]) == nil, "com &")
expect(pageToken(["token": "a\\nb"]) == nil, "com quebra de linha")
expect(pageToken(["token": "açúcar"]) == nil, "fora do ASCII")
expect(pageToken(["token": 123]) == nil, "não é texto")
expect(pageToken("novoToken") == nil, "corpo sem objeto")
expect(ConnectionConfig.tokenFromPairResponse(Data(#"{"token":"abc123"}"#.utf8)) == "abc123", "lê o token da resposta")
expect(ConnectionConfig.tokenFromPairResponse(Data(#"{"token":""}"#.utf8)) == nil, "token vazio é recusado")
expect(ConnectionConfig.tokenFromPairResponse(Data("não é json".utf8)) == nil, "resposta inválida")
expect(ConnectionConfig.pairFailureMessage(httpStatus: 401).contains("3 minutos"), "explica que o QR expirou")
expect(ConnectionConfig.pairFailureMessage(httpStatus: nil).contains("Tailscale"), "sem resposta do Mac")
expect(ConnectionConfig.pairFailureMessage(httpStatus: 500).contains("500"), "outro erro mostra o código")

// Itens 15 e 17: colar imagem, servidores no ar e resultado da reinstalação
expect(ConnectionConfig.shouldPasteImage(hasImages: true, hasStrings: false), "só imagem: cola a imagem")
expect(!ConnectionConfig.shouldPasteImage(hasImages: true, hasStrings: true), "com texto junto, vale o texto")
expect(!ConnectionConfig.shouldPasteImage(hasImages: false, hasStrings: false), "nada para colar")
expect(ConnectionConfig.pastedImageFormat(types: ["public.heic", "public.jpeg"])?.mime == "image/jpeg", "usa o formato que a IA lê")
expect(ConnectionConfig.pastedImageFormat(types: ["public.jpeg", "public.png"])?.uti == "public.png", "PNG primeiro")
expect(ConnectionConfig.pastedImageFormat(types: ["public.heic"]) == nil, "HEIC: precisa converter")

expect(ConnectionConfig.Reachability.from(httpStatus: 200) == .online, "200: no ar")
expect(ConnectionConfig.Reachability.from(httpStatus: 503) == .online, "qualquer resposta HTTP: no ar")
expect(ConnectionConfig.Reachability.from(httpStatus: 401) == .refused, "401: no ar com outro token")
expect(ConnectionConfig.Reachability.from(httpStatus: nil) == .offline, "sem resposta: fora do ar")

let doneAt = "2026-12-26T12:00:00.000Z"
let isoMs = ISO8601DateFormatter()
isoMs.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
let soonAfter = isoMs.date(from: "2026-12-26T12:03:00.000Z")!
expect(ConnectionConfig.redeploySuccessMessage(state: "succeeded", message: " vale até 02/01 ", finishedAt: doneAt, now: soonAfter) == "vale até 02/01", "conta o resultado")
expect(ConnectionConfig.redeploySuccessMessage(state: "failed", message: "x", finishedAt: doneAt, now: soonAfter) == nil, "falha tem o próprio aviso")
expect(ConnectionConfig.redeploySuccessMessage(state: "succeeded", message: nil, finishedAt: doneAt, now: soonAfter) == nil, "Mac antigo não manda a frase")
expect(ConnectionConfig.redeploySuccessMessage(state: "succeeded", message: "x", finishedAt: doneAt, now: isoMs.date(from: "2026-12-28T12:00:00.000Z")!) == nil, "resultado velho não volta a aparecer")
expect(ConnectionConfig.redeploySuccessMessage(state: "succeeded", message: "x", finishedAt: "ontem", now: soonAfter) == nil, "data inválida")

var v17 = ServerVault()
v17.upsert(old)
expect(v17.otherProfiles.isEmpty, "um servidor só: nada a oferecer")
v17.upsert(other)
expect(v17.otherProfiles.map(\\.id) == [old.id], "oferece os outros, nunca o ativo")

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
