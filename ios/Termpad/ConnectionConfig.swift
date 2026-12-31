import Foundation
import CoreFoundation
import CryptoKit

/// Decisão pura de navegação para `WKNavigationDelegate.decidePolicyFor`.
enum NavigationDecision: Equatable {
    case allow
    case download
    case openExternally
    case cancel
}

/// Classificação de confiança do host para alertar o usuário antes de aceitar um QR Code.
enum HostClassification: Equatable {
    /// IP 100.64.0.0/10 (só alcançável dentro da própria tailnet do usuário).
    case tailscale
    /// Nome *.ts.net (pode ser MagicDNS próprio ou Tailscale Funnel público — exige conferência).
    case tailscaleName
    case privateNetwork
    case publicHost
}

/// Sistema do servidor (2.5, item 2), pelo cabeçalho `X-Termpad-Platform` do `/api/version`. Só o Mac tem
/// Xcode, então só ele reinstala o app. Servidor antigo não manda o cabeçalho: vale "Mac", como sempre foi.
enum HostSystem: Equatable {
    case mac
    case other

    static func from(platform: String?) -> HostSystem {
        guard let platform, !platform.isEmpty else { return .mac }
        return platform == "darwin" ? .mac : .other
    }

    /// Valor do cabeçalho pronto para guardar: só nome curto em letras minúsculas e números; o resto vira nil.
    static func cleanPlatform(_ raw: String?) -> String? {
        guard let raw, (1...16).contains(raw.count),
              raw.allSatisfy({ $0.isASCII && ($0.isLowercase || $0.isNumber) })
        else { return nil }
        return raw
    }

    /// "Mac" ou "servidor", para o meio da frase.
    var noun: String { self == .mac ? "Mac" : "servidor" }

    var rotateTokenCommand: String { self == .mac ? "npm run token:rotate" : "termpad token:rotate" }
}

/// QR de pareamento: endereço do Mac + código de uso único.
struct PairingLink: Equatable {
    let baseURL: String
    let code: String
}

/// Configuração legada (v1) mantida para migração automática sem perder o servidor salvo.
struct ConnectionConfig: Codable, Equatable {
    let baseURL: String
    let token: String

    var launchURL: URL? {
        guard var components = URLComponents(string: baseURL) else { return nil }
        components.fragment = "t=\(token)"
        return components.url
    }

    /// Versão no formato numérico x.y(.z) — rejeita qualquer outra coisa vinda do servidor.
    static func parseVersion(_ raw: String) -> [Int]? {
        let parts = raw.split(separator: ".", omittingEmptySubsequences: false)
        guard (1...4).contains(parts.count) else { return nil }
        var nums: [Int] = []
        for p in parts {
            guard !p.isEmpty, p.count <= 6, p.allSatisfy({ $0.isASCII && $0.isNumber }), let n = Int(p) else {
                return nil
            }
            nums.append(n)
        }
        return nums
    }

    /// Compara versões numéricas: negativo se a < b, zero se iguais, positivo se a > b.
    static func compareVersions(_ a: String, _ b: String) -> Int {
        let va = parseVersion(a) ?? [0]
        let vb = parseVersion(b) ?? [0]
        for i in 0..<max(va.count, vb.count) {
            let x = i < va.count ? va[i] : 0
            let y = i < vb.count ? vb[i] : 0
            if x != y { return x < y ? -1 : 1 }
        }
        return 0
    }

    /// Mensagem de aviso quando o Mac roda uma versão mais nova que o app instalado.
    static func outdatedAppMessage(appVersion: String, serverVersion: String, system: HostSystem = .mac) -> String? {
        guard parseVersion(appVersion) != nil, parseVersion(serverVersion) != nil,
              compareVersions(appVersion, serverVersion) < 0
        else { return nil }
        if system == .other {
            return "O servidor está na versão \(serverVersion) e este app está na \(appVersion). "
                + "Algumas funções podem não funcionar. O app é atualizado por um Mac: atualize o termpad nele e rode `npm run ios:deploy` com o iPad conectado."
        }
        return "O Mac está na versão \(serverVersion) e este app está na \(appVersion). "
            + "Algumas funções podem não funcionar. Para atualizar, rode `npm run ios:deploy` no Mac com o iPad conectado."
    }

    /// Lê a validade do perfil de provisionamento embutido no app (embedded.mobileprovision).
    /// O arquivo é um CMS assinado com o plist em texto no meio; nil se não houver (Simulador).
    static func provisionExpiry(fromProfileData data: Data) -> Date? {
        guard let start = data.range(of: Data("<?xml".utf8)) ?? data.range(of: Data("<plist".utf8)),
              let end = data.range(of: Data("</plist>".utf8), in: start.lowerBound..<data.endIndex)
        else { return nil }
        let plistData = data.subdata(in: start.lowerBound..<end.upperBound)
        guard let dict = try? PropertyListSerialization.propertyList(from: plistData, format: nil) as? [String: Any]
        else { return nil }
        return dict["ExpirationDate"] as? Date
    }

    /// Dias de calendário até vencer (0 = vence hoje), no fuso do aparelho.
    private static func calendarDaysUntil(_ expiry: Date, now: Date, calendar cal: Calendar) -> Int {
        return cal.dateComponents([.day], from: cal.startOfDay(for: now), to: cal.startOfDay(for: expiry)).day ?? 0
    }

    /// Texto do pop-up a partir de 1 dia antes de vencer. Depois de vencido o app nem abre, então nil.
    static func expiryWarning(
        expiry: Date, now: Date = Date(), calendar: Calendar = .current, system: HostSystem = .mac
    ) -> String? {
        guard expiry > now else { return nil }
        let days = calendarDaysUntil(expiry, now: now, calendar: calendar)
        guard days <= 1 else { return nil }
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "pt_BR")
        formatter.timeZone = calendar.timeZone
        formatter.dateFormat = "dd/MM 'às' HH:mm"
        let when: String
        switch days {
        case ...0: when = "vence hoje (\(formatter.string(from: expiry)))"
        default: when = "vence em \(formatter.string(from: expiry)) — falta 1 dia"
        }
        if system == .other {
            return "A assinatura deste app \(when). Depois disso ele não abre até ser reinstalado. " + reinstallOnMac
        }
        return "A assinatura deste app \(when). Depois disso ele não abre até ser reinstalado. "
            + "Toque em Reinstalar agora (o Mac roda `npm run ios:deploy`; o iPad precisa estar no mesmo Wi-Fi). "
            + "O app fecha sozinho ao terminar; é só abrir de novo."
    }

    /// Ligado a um servidor sem Xcode (Linux): quem reinstala o app é o Mac.
    static let reinstallOnMac = "Quem reinstala o app é um Mac com Xcode, não este servidor. "
        + "Em Servidores, conecte ao Mac e peça Reinstalar app agora, ou rode `npm run ios:deploy` no Mac, com o iPad no mesmo Wi-Fi."

    /// Texto do lembrete (notificação local) da véspera do vencimento.
    static func expiryReminderBody(system: HostSystem = .mac) -> String {
        if system == .other {
            return "Conecte o termpad ao seu Mac e peça Reinstalar app agora para renovar. Depois de vencido, abra o endereço do Mac no Safari: ⌘ → Reinstalar o app."
        }
        return "Abra o termpad e toque em Reinstalar agora para renovar. Depois de vencido, peça pelo Safari: ⌘ → Reinstalar o app."
    }

    /// Quando disparar o lembrete (notificação local): 24h antes de vencer; nil se já passou disso.
    static func expiryReminderDate(expiry: Date, now: Date = Date()) -> Date? {
        let reminder = expiry.addingTimeInterval(-24 * 60 * 60)
        return reminder > now ? reminder : nil
    }

    /// Rota autenticada que pede ao Mac para reinstalar o app (roda `npm run ios:deploy`).
    static func redeployURL(baseURL: String) -> URL? {
        guard let base = URL(string: baseURL) else { return nil }
        return URL(string: "api/redeploy", relativeTo: base)?.absoluteURL
    }

    /// Rota autenticada que consulta o resultado da última reinstalação (`GET /api/redeploy/status`).
    static func redeployStatusURL(baseURL: String) -> URL? {
        guard let base = URL(string: baseURL) else { return nil }
        return URL(string: "api/redeploy/status", relativeTo: base)?.absoluteURL
    }

    /// Mensagem mostrada depois de tocar em "Reinstalar agora" (nil = sem resposta do Mac).
    static func redeployResultMessage(httpStatus: Int?, system: HostSystem = .mac) -> String {
        if system == .other { return reinstallOnMac }
        switch httpStatus {
        case 202:
            return "O Mac começou a reinstalar o app. Em 1 a 2 minutos o termpad fecha sozinho; é só abrir de novo. "
                + "Deixe o iPad desbloqueado e no mesmo Wi-Fi do Mac."
        case 409:
            return "A reinstalação já está em andamento. Aguarde o app fechar sozinho e abra de novo."
        case 429:
            return "Aguarde um pouco antes de pedir outra reinstalação: 10 segundos depois de uma falha ou 1 minuto depois de uma reinstalação concluída."
        case 401:
            return "O Mac recusou o token salvo. Escaneie o QR novo e tente de novo."
        default:
            return "Não consegui pedir a reinstalação ao Mac. Rode `npm run ios:deploy` no Mac com o iPad no mesmo Wi-Fi."
        }
    }

    /// Mensagem de alerta quando a última reinstalação falhou no Mac (nil se não falhou).
    static func redeployFailureMessage(state: String, exitCode: Int?, tail: String) -> String? {
        guard state == "failed" else { return nil }
        let trimmed = tail.trimmingCharacters(in: .whitespacesAndNewlines)
        let lines = trimmed.split(separator: "\n").suffix(4).joined(separator: "\n")
        let codeLabel = exitCode.map { " (código \($0))" } ?? ""
        if lines.isEmpty {
            return "A última reinstalação do app falhou no Mac\(codeLabel). Confira ~/.termpad/deploy.log ou rode `npm run ios:deploy`."
        }
        return "A última reinstalação falhou no Mac\(codeLabel):\n\n\(lines)"
    }

    /// Item 17: o que contar ao reabrir o app depois de uma reinstalação que deu certo ("vale até…" ou
    /// "não renovou"). Só a frase do Mac, e só se terminou há menos de um dia; Mac antigo não manda a frase.
    static func redeploySuccessMessage(state: String, message: String?, finishedAt: String?, now: Date = Date()) -> String? {
        guard state == "succeeded",
              let text = message?.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty,
              let finishedAt
        else { return nil }
        let iso = ISO8601DateFormatter()
        iso.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        guard let end = iso.date(from: finishedAt), abs(now.timeIntervalSince(end)) < 24 * 60 * 60 else { return nil }
        return text
    }

    /// Item 17: resposta de um servidor salvo, para a lista mostrar quais estão no ar.
    enum Reachability: Equatable {
        case online, refused, offline

        /// Qualquer resposta HTTP prova que ele está no ar; 401 = no ar, mas com outro token.
        static func from(httpStatus: Int?) -> Reachability {
            guard let httpStatus else { return .offline }
            return httpStatus == 401 ? .refused : .online
        }

        var label: String {
            switch self {
            case .online: return "no ar"
            case .refused: return "no ar, mas recusou o token"
            case .offline: return "não respondeu"
            }
        }
    }

    /// Item 15: maior imagem colada (o mesmo limite do envio de arquivos no Mac).
    static let maxPastedImageBytes = 20 * 1024 * 1024

    /// Item 15: colar imagem só quando não há texto junto (com texto, vale o texto).
    static func shouldPasteImage(hasImages: Bool, hasStrings: Bool) -> Bool {
        hasImages && !hasStrings
    }

    /// Item 15: formato da área de transferência que a IA sabe ler, sem converter. nil = converter para PNG.
    static func pastedImageFormat(types: [String]) -> (uti: String, mime: String)? {
        let known = [
            ("public.png", "image/png"), ("public.jpeg", "image/jpeg"),
            ("com.compuserve.gif", "image/gif"), ("org.webmproject.webp", "image/webp"),
        ]
        guard let match = known.first(where: { types.contains($0.0) }) else { return nil }
        return (uti: match.0, mime: match.1)
    }

    /// URL que força recarregar a página inteira quando só o `#t=` mudou: um parâmetro de
    /// controle novo faz o WebKit tratar como outra URL (não troca de âncora). O servidor ignora
    /// a query nas rotas estáticas e o token continua no fragmento.
    static func forcedReloadURL(_ url: URL, nonce: String) -> URL {
        guard var c = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return url }
        var items = (c.queryItems ?? []).filter { $0.name != "termpad_reload" }
        items.append(URLQueryItem(name: "termpad_reload", value: nonce))
        c.queryItems = items
        return c.url ?? url
    }

    /// Chave que identifica uma falha de reinstalação já avisada (servidor + horário de término).
    static func redeployFailureKey(baseURL: String, finishedAt: String?) -> String {
        "\(baseURL)|\(finishedAt ?? "")"
    }

    /// Indica se apenas o fragmento (`#t=...`) mudou entre duas URLs do mesmo servidor,
    /// caso em que o WKWebView precisa de reload completo para não ficar preso num cliente web antigo.
    static func isTokenOnlyChange(from previous: URL?, to next: URL) -> Bool {
        guard let previous else { return false }
        return previous.scheme == next.scheme
            && previous.host?.lowercased() == next.host?.lowercased()
            && previous.port == next.port
            && previous.path == next.path
            && previous.fragment != next.fragment
    }

    /// A página (frame principal) é do mesmo servidor do perfil? Esquema, host e porta iguais;
    /// porta 0 (WKSecurityOrigin) ou ausente (URL) = a padrão do esquema.
    static func isSameOrigin(scheme: String, host: String, port: Int, baseURL: String) -> Bool {
        guard let base = URLComponents(string: baseURL),
              let baseScheme = base.scheme?.lowercased(),
              let baseHost = base.host?.lowercased()
        else { return false }
        let s = scheme.lowercased()
        guard s == baseScheme, host.lowercased() == baseHost else { return false }
        let defaultPort = s == "https" ? 443 : s == "http" ? 80 : -1
        let pagePort = port == 0 ? defaultPort : port
        return pagePort == (base.port ?? defaultPort)
    }

    /// Item 8b: token novo que a página aceitou (tela de acesso ou link `#p=`) e avisou ao app pela
    /// mensagem `termpadToken`. Só vale do frame principal, da mesma origem do servidor ativo, com
    /// formato de token (1 a 200 caracteres visíveis, sem espaço, `#` ou `&`) e diferente do salvo.
    /// Mesmo assim o app ainda confere no Mac antes de gravar no Keychain.
    static func tokenFromPageMessage(
        _ body: Any,
        isMainFrame: Bool,
        originScheme: String,
        originHost: String,
        originPort: Int,
        baseURL: String,
        currentToken: String
    ) -> String? {
        guard isMainFrame,
              isSameOrigin(scheme: originScheme, host: originHost, port: originPort, baseURL: baseURL),
              let dict = body as? [String: Any],
              let token = dict["token"] as? String,
              !token.isEmpty, token.count <= 200,
              token.unicodeScalars.allSatisfy({ $0.value > 0x20 && $0.value < 0x7f && $0 != "#" && $0 != "&" }),
              token != currentToken
        else { return nil }
        return token
    }

    /// Item 11: maior texto que a página pode pedir para o app copiar (seleção do terminal).
    static let maxPageCopyChars = 200_000

    /// Item 11: texto que a página pede para o app gravar na área de transferência do iPad (mensagem
    /// `termpadCopy`, seleção feita com o dedo; dentro do app a gravação pela página não chegava ao
    /// iPad). Só do frame principal, da mesma origem do servidor ativo, texto não vazio e com limite.
    static func copyTextFromPageMessage(
        _ body: Any,
        isMainFrame: Bool,
        originScheme: String,
        originHost: String,
        originPort: Int,
        baseURL: String
    ) -> String? {
        guard isMainFrame,
              isSameOrigin(scheme: originScheme, host: originHost, port: originPort, baseURL: baseURL),
              let dict = body as? [String: Any],
              let text = dict["text"] as? String,
              !text.isEmpty, text.count <= maxPageCopyChars
        else { return nil }
        return text
    }

    /// Endereço que a tela "Marcar" pode mostrar: site da pessoa (Tailscale ou rede privada), nunca o próprio TermPad.
    static func canPreview(_ url: URL, serverBaseURL: String) -> Bool {
        guard let scheme = url.scheme?.lowercased(), scheme == "http" || scheme == "https",
              let host = url.host, !host.isEmpty, url.user == nil, url.password == nil else { return false }
        let port = url.port ?? (scheme == "https" ? 443 : 80)
        if isSameOrigin(scheme: scheme, host: host, port: port, baseURL: serverBaseURL) { return false }
        if let server = URL(string: serverBaseURL)?.host, server.lowercased() == host.lowercased() { return true }
        return classifyHost(host) != .publicHost
    }

    /// 3.1: a página pede para abrir um site na tela "Marcar" (`termpadPreview`). Só do frame principal do servidor ativo.
    static func previewFromPageMessage(
        _ body: Any,
        isMainFrame: Bool,
        originScheme: String,
        originHost: String,
        originPort: Int,
        baseURL: String
    ) -> PreviewRequest? {
        guard isMainFrame,
              isSameOrigin(scheme: originScheme, host: originHost, port: originPort, baseURL: baseURL),
              let dict = body as? [String: Any],
              let raw = dict["url"] as? String, raw.count <= 2_048, let url = URL(string: raw),
              canPreview(url, serverBaseURL: baseURL),
              let session = dict["session"] as? String, !session.isEmpty, session.count <= 100,
              let target = dict["target"] as? String
        else { return nil }
        return PreviewRequest(url: url, session: session, target: String(target.prefix(80)))
    }

    /// Item 18: por quanto tempo vale um "manter a tela ligada" da página. Ela renova a cada 15 s; se
    /// travar ou sumir sem avisar, o iPad volta a bloquear sozinho.
    static let pageAwakeSeconds: UInt64 = 60

    /// Item 18: a página pede para manter a tela ligada (`true`) ou soltar (`false`), pela mensagem
    /// `termpadAwake`. Só do frame principal e da mesma origem do servidor ativo.
    static func awakeFromPageMessage(
        _ body: Any,
        isMainFrame: Bool,
        originScheme: String,
        originHost: String,
        originPort: Int,
        baseURL: String
    ) -> Bool? {
        guard isMainFrame,
              isSameOrigin(scheme: originScheme, host: originHost, port: originPort, baseURL: baseURL),
              let dict = body as? [String: Any]
        else { return nil }
        return dict["on"] as? Bool
    }

    /// A página pede para abrir "Configurar servidor" (`termpadSettings`, sempre `true`). Mesmas exigências das outras.
    static func isSettingsRequest(_ body: Any, isMainFrame: Bool, originScheme: String, originHost: String,
                                  originPort: Int, baseURL: String) -> Bool {
        isMainFrame && isSameOrigin(scheme: originScheme, host: originHost, port: originPort, baseURL: baseURL)
            && body as? Bool == true
    }

    enum TokenStatus: Equatable { case valid, rejected, unknown }

    /// Só 401 significa token revogado (ex.: `npm run token:rotate`). 429, 5xx e 404
    /// (Mac antigo sem /api/version) não provam nada e nunca levam a apagar servidor.
    static func tokenStatus(httpStatus: Int) -> TokenStatus {
        switch httpStatus {
        case 200: return .valid
        case 401: return .rejected
        default: return .unknown
        }
    }

    /// Texto curto de versão mostrado na tela de servidores.
    static func versionLabel(appVersion: String, serverVersion: String?, system: HostSystem = .mac) -> String {
        guard let serverVersion, parseVersion(serverVersion) != nil else {
            return "termpad \(appVersion)"
        }
        let outdated = outdatedAppMessage(appVersion: appVersion, serverVersion: serverVersion) != nil
        return "termpad \(appVersion) · \(system.noun) \(serverVersion)" + (outdated ? " (atualize o app)" : "")
    }

    /// Endpoint autenticado que devolve a versão do servidor.
    static func versionURL(baseURL: String) -> URL? {
        guard let base = URL(string: baseURL) else { return nil }
        return URL(string: "api/version", relativeTo: base)?.absoluteURL
    }

    /// Decide como o WKWebView deve tratar uma navegação: permite o próprio servidor e about:blank,
    /// encaminha downloads (`blob:` ou `shouldPerformDownload`) para `WKDownloadDelegate`, abre
    /// links externos http/https no Safari e cancela esquemas perigosos (`javascript:`, `file:`, `data:`).
    static func navigationDecision(
        for url: URL,
        allowedURL: URL?,
        shouldPerformDownload: Bool
    ) -> NavigationDecision {
        if url.absoluteString == "about:blank" {
            return .allow
        }
        let scheme = url.scheme?.lowercased() ?? ""
        if scheme == "blob" {
            return .download
        }
        guard scheme == "http" || scheme == "https" else {
            return .cancel
        }
        if shouldPerformDownload {
            return .download
        }
        if let allowedURL,
           url.host?.lowercased() == allowedURL.host?.lowercased(),
           url.port == allowedURL.port {
            return .allow
        }
        return .openExternally
    }

    /// Classifica se um hostname/IP pertence ao Tailscale (100.64.0.0/10 ou *.ts.net),
    /// a uma rede privada local (RFC1918 / loopback / *.local) ou a um host público.
    static func classifyHost(_ rawHost: String) -> HostClassification {
        let host = rawHost.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if host.isEmpty { return .publicHost }
        if host.hasSuffix(".ts.net") && host.count > ".ts.net".count {
            return .tailscaleName
        }
        if host == "localhost" || host == "::1" || host == "[::1]" || (host.hasSuffix(".local") && host.count > ".local".count) {
            return .privateNetwork
        }

        let parts = host.split(separator: ".", omittingEmptySubsequences: false)
        if parts.count == 4 {
            var octets: [Int] = []
            var valid = true
            for part in parts {
                if part.isEmpty || part.count > 3 || (part.count > 1 && part.hasPrefix("0")) {
                    valid = false
                    break
                }
                guard let n = Int(part), n >= 0, n <= 255 else {
                    valid = false
                    break
                }
                octets.append(n)
            }
            if valid {
                let a = octets[0], b = octets[1]
                if a == 100 && b >= 64 && b <= 127 { return .tailscale }
                if a == 127 || a == 10 { return .privateNetwork }
                if a == 172 && b >= 16 && b <= 31 { return .privateNetwork }
                if a == 192 && b == 168 { return .privateNetwork }
            }
        }
        return .publicHost
    }

    /// Link de pareamento do QR novo: `https://mac/#p=CÓDIGO` (uso único, vale 3 minutos).
    /// O código (22 caracteres base64url) é trocado pelo token em `POST /api/pair`.
    static func parsePairingLink(_ rawLink: String) -> PairingLink? {
        let trimmed = rawLink.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return nil }
        let withScheme = trimmed.contains("://") ? trimmed : "http://\(trimmed)"
        guard var components = URLComponents(string: withScheme),
              let scheme = components.scheme?.lowercased(),
              (scheme == "http" || scheme == "https"),
              let host = components.host, !host.isEmpty,
              let fragment = components.fragment, !fragment.isEmpty
        else {
            return nil
        }
        var code: String? = nil
        for pair in fragment.split(separator: "&") {
            let parts = pair.split(separator: "=", maxSplits: 1)
            if parts.count == 2, parts[0] == "p" { code = String(parts[1]) }
        }
        guard let code, code.count == 22,
              code.allSatisfy({ $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "-" || $0 == "_") })
        else {
            return nil
        }
        components.fragment = nil
        components.query = nil
        if components.path.isEmpty { components.path = "/" }
        guard let cleanBase = components.url?.absoluteString else { return nil }
        return PairingLink(baseURL: cleanBase, code: code)
    }

    /// Rota que troca o código de pareamento pelo token (`POST /api/pair`).
    static func pairURL(baseURL: String) -> URL? {
        guard let base = URL(string: baseURL) else { return nil }
        return URL(string: "api/pair", relativeTo: base)?.absoluteURL
    }

    /// Token devolvido por `/api/pair` (nil se a resposta não tiver o formato esperado).
    static func tokenFromPairResponse(_ data: Data) -> String? {
        struct PairResponse: Decodable { let token: String }
        guard let r = try? JSONDecoder().decode(PairResponse.self, from: data),
              !r.token.isEmpty, r.token.count <= 200
        else {
            return nil
        }
        return r.token
    }

    /// Mensagem quando a troca do código falha (nil = status desconhecido, use a genérica).
    static let invalidQRCodeMessage = "QR Code inválido. Escaneie o QR gerado por `npm run qr` no Mac ou `termpad qr` no Linux instalado pelo pacote."
    static let invalidLinkMessage = "Link inválido. Cole o link do `npm run qr` no Mac ou `termpad qr` no Linux instalado pelo pacote (com #p=), ou o link completo com #t=TOKEN."

    static func pairFailureMessage(httpStatus: Int?, system: HostSystem? = nil) -> String {
        let host = system?.noun ?? "Mac ou servidor"
        let command = system == .other ? "termpad qr" : "npm run qr"
        let packageHint = system == nil ? " No Linux instalado pelo pacote, use termpad qr." : ""
        guard let status = httpStatus else {
            return "Não consegui falar com o \(host). Confira o Tailscale e escaneie o QR de novo."
        }
        switch status {
        case 401:
            return "Este QR Code já foi usado ou expirou (vale 3 minutos e para um aparelho). No \(host), rode \(command) e escaneie de novo." + packageHint
        case 429:
            return "Muitas tentativas. Aguarde um minuto e escaneie um QR novo (\(command))." + packageHint
        default:
            return "O \(host) recusou o pareamento (HTTP \(status)). Rode \(command) e tente de novo." + packageHint
        }
    }

    static func parse(rawLink: String, manualToken: String = "") -> ConnectionConfig? {
        let trimmed = rawLink.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return nil }

        let withScheme = trimmed.contains("://") ? trimmed : "http://\(trimmed)"
        guard var components = URLComponents(string: withScheme),
              let scheme = components.scheme?.lowercased(),
              (scheme == "http" || scheme == "https"),
              let host = components.host, !host.isEmpty
        else {
            return nil
        }

        var extractedToken = manualToken.trimmingCharacters(in: .whitespacesAndNewlines)
        if let fragment = components.fragment, !fragment.isEmpty {
            for pair in fragment.split(separator: "&") {
                let parts = pair.split(separator: "=", maxSplits: 1)
                if parts.count == 2, parts[0] == "t" {
                    let value = String(parts[1]).trimmingCharacters(in: .whitespacesAndNewlines)
                    if !value.isEmpty { extractedToken = value }
                }
            }
        }

        guard !extractedToken.isEmpty else { return nil }

        components.fragment = nil
        components.query = nil
        if components.path.isEmpty { components.path = "/" }
        guard let cleanBase = components.url?.absoluteString else { return nil }
        return ConnectionConfig(baseURL: cleanBase, token: extractedToken)
    }
}

/// Perfil de servidor salvo no Keychain (ex.: Mac Casa, Mac Trabalho, VPS).
struct ServerProfile: Codable, Equatable, Identifiable {
    let id: UUID
    var name: String
    var baseURL: String
    var token: String
    /// Sistema informado pelo servidor ("darwin", "linux"). Opcional: a lista salva antes da 2.5 não tem, e
    /// sem ele a leitura do Keychain não pode falhar (perderia os servidores).
    var platform: String? = nil

    var system: HostSystem { HostSystem.from(platform: platform) }

    var launchURL: URL? {
        guard var components = URLComponents(string: baseURL) else { return nil }
        components.fragment = "t=\(token)"
        return components.url
    }

    var hostLabel: String {
        URLComponents(string: baseURL)?.host ?? baseURL
    }

    var hostAndPortLabel: String {
        guard let components = URLComponents(string: baseURL), let host = components.host else {
            return baseURL
        }
        if let port = components.port {
            return "\(host):\(port)"
        }
        return host
    }

    var hostClassification: HostClassification {
        ConnectionConfig.classifyHost(hostLabel)
    }

    static func parse(
        id: UUID = UUID(),
        name: String,
        rawLink: String,
        manualToken: String = ""
    ) -> ServerProfile? {
        guard let parsed = ConnectionConfig.parse(rawLink: rawLink, manualToken: manualToken) else {
            return nil
        }
        let cleanName = name.trimmingCharacters(in: .whitespacesAndNewlines)
        let fallbackName = URLComponents(string: parsed.baseURL)?.host ?? "Meu Mac"
        return ServerProfile(
            id: id,
            name: cleanName.isEmpty ? fallbackName : String(cleanName.prefix(40)),
            baseURL: parsed.baseURL,
            token: parsed.token
        )
    }
}

/// O que o campo de link (colado) ou o scanner recebeu: link com o token (`#t=`, QR antigo) ou
/// link de pareamento com o código de uso único (`#p=`, QR novo: o token vem do Mac depois do
/// "Conectar"). Colar e escanear passam pelo mesmo caminho.
enum AddServerInput: Equatable {
    case token(ServerProfile)
    case pairing(ServerProfile, code: String)

    static func classify(id: UUID = UUID(), name: String, rawLink: String, manualToken: String = "") -> AddServerInput? {
        if let parsed = ServerProfile.parse(id: id, name: name, rawLink: rawLink, manualToken: manualToken) {
            return .token(parsed)
        }
        guard let link = ConnectionConfig.parsePairingLink(rawLink) else { return nil }
        let cleanName = name.trimmingCharacters(in: .whitespacesAndNewlines)
        let fallbackName = URLComponents(string: link.baseURL)?.host ?? "Meu Mac"
        let profile = ServerProfile(
            id: id,
            name: cleanName.isEmpty ? fallbackName : String(cleanName.prefix(40)),
            baseURL: link.baseURL,
            token: ""
        )
        return .pairing(profile, code: link.code)
    }
}

/// Cofre com múltiplos servidores e o servidor ativo atual.
struct ServerVault: Codable, Equatable {
    var profiles: [ServerProfile] = []
    var activeID: UUID? = nil
    /// Só grava depois de a navegação terminar; opcional para ler cofres antigos.
    var lastUsedBySystem: [String: UUID]? = nil

    /// Os outros servidores salvos (saída oferecida quando o ativo não responde).
    var otherProfiles: [ServerProfile] {
        profiles.filter { $0.id != activeProfile?.id }
    }

    var activeProfile: ServerProfile? {
        if let activeID, let match = profiles.first(where: { $0.id == activeID }) {
            return match
        }
        return profiles.first
    }

    /// Identidade de um servidor: esquema + host (sem diferenciar maiúsculas) + porta efetiva + caminho.
    static func serverKey(_ baseURL: String) -> String {
        guard let c = URLComponents(string: baseURL) else { return baseURL.lowercased() }
        let scheme = (c.scheme ?? "").lowercased()
        let host = (c.host ?? "").lowercased()
        let port = c.port ?? (scheme == "https" ? 443 : 80)
        let path = c.path.isEmpty ? "/" : c.path
        return "\(scheme)://\(host):\(port)\(path)"
    }

    /// Salva um servidor. Se já existe um com o mesmo endereço (ex.: QR reescaneado depois de
    /// `npm run token:rotate`), atualiza o token no perfil existente em vez de duplicar,
    /// e remove duplicatas antigas desse mesmo endereço.
    mutating func upsert(_ profile: ServerProfile, activate: Bool = true) {
        var savedID = profile.id
        if let idx = profiles.firstIndex(where: { $0.id == profile.id }) {
            profiles[idx] = profile
        } else {
            let key = Self.serverKey(profile.baseURL)
            if let idx = profiles.firstIndex(where: { Self.serverKey($0.baseURL) == key }) {
                var existing = profiles[idx]
                let fallbackName = URLComponents(string: profile.baseURL)?.host ?? "Meu Mac"
                if profile.name != fallbackName { existing.name = profile.name }
                existing.baseURL = profile.baseURL
                existing.token = profile.token
                profiles[idx] = existing
                savedID = existing.id
                profiles.removeAll { $0.id != savedID && Self.serverKey($0.baseURL) == key }
            } else {
                profiles.append(profile)
            }
        }
        if activate || activeID == nil || !profiles.contains(where: { $0.id == activeID }) {
            activeID = savedID
        }
    }

    /// Depois que o token de `id` foi aceito pelo Mac, apaga as outras entradas do mesmo
    /// endereço (tokens antigos/revogados). Outros Macs não são tocados. Devolve se mudou algo.
    @discardableResult
    mutating func pruneOthers(forServerOf id: UUID) -> Bool {
        guard let keep = profiles.first(where: { $0.id == id }) else { return false }
        let key = Self.serverKey(keep.baseURL)
        let before = profiles.count
        profiles.removeAll { $0.id != id && Self.serverKey($0.baseURL) == key }
        if let activeID, !profiles.contains(where: { $0.id == activeID }) {
            self.activeID = id
        }
        return profiles.count != before
    }

    /// Guarda o sistema que o servidor `id` informou. Devolve se mudou algo (só aí vale gravar no Keychain).
    @discardableResult
    mutating func setPlatform(_ raw: String?, for id: UUID) -> Bool {
        let clean = HostSystem.cleanPlatform(raw)
        guard let idx = profiles.firstIndex(where: { $0.id == id }), profiles[idx].platform != clean else { return false }
        profiles[idx].platform = clean
        return true
    }

    mutating func select(_ id: UUID) {
        if profiles.contains(where: { $0.id == id }) {
            activeID = id
        }
    }

    mutating func remove(id: UUID) {
        profiles.removeAll { $0.id == id }
        if activeID == id {
            activeID = profiles.first?.id
        }
    }
}

/// Ícone "TP Avisos": um link só leva um código de uso único de cada computador salvo. O token nunca sai do app;
/// o ícone troca cada código, direto com o computador dele, por uma chave que só serve para os avisos.
enum AvisosSetup {
    /// Computador num aviso do TP Avisos: começo do SHA-256 do endereço, igual ao `scopeOf` de `public/avisos.js`.
    static func fingerprint(_ baseURL: String) -> String? {
        origin(baseURL).map { SHA256.hash(data: Data($0.utf8)).prefix(8).map { String(format: "%02x", $0) }.joined() }
    }

    /// `termpad://abrir?c=<computador>`: qual servidor salvo mostrar. Qualquer app pode mandar este endereço, então ele
    /// só escolhe entre o que já está salvo; com algo a mais (token, caminho, outro campo), só abre o app (nil).
    static func profile(for url: URL, in profiles: [ServerProfile]) -> ServerProfile? {
        guard let c = URLComponents(url: url, resolvingAgainstBaseURL: false),
              c.scheme?.lowercased() == "termpad", c.host?.lowercased() == "abrir",
              c.user == nil, c.password == nil, c.port == nil, c.fragment == nil, c.path.isEmpty || c.path == "/",
              let items = c.queryItems, items.count == 1, items[0].name == "c", let wanted = items[0].value,
              wanted.range(of: "^[0-9a-f]{16}$", options: .regularExpression) != nil else { return nil }
        return profiles.first { fingerprint($0.baseURL) == wanted }
    }

    struct Invite: Equatable {
        let baseURL: String
        let code: String
    }

    /// Origem (sem caminho) de um computador que o ícone alcança: HTTPS do Tailscale. A página do ícone não abre HTTP.
    static func origin(_ baseURL: String) -> String? {
        guard let c = URLComponents(string: baseURL), c.scheme?.lowercased() == "https",
              let host = c.host?.lowercased(), host.hasSuffix(".ts.net"), c.path.isEmpty || c.path == "/" else { return nil }
        guard let port = c.port, port != 443 else { return "https://\(host)" }
        return "https://\(host):\(port)"
    }

    static func codeURL(baseURL: String) -> URL? {
        origin(baseURL).flatMap { URL(string: "\($0)/api/avisos/code") }
    }

    static func code(from data: Data) -> String? {
        guard let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let code = object["code"] as? String,
              code.range(of: "^[A-Za-z0-9_-]{22}$", options: .regularExpression) != nil else { return nil }
        return code
    }

    /// O primeiro vira o endereço do ícone: um Mac, se houver; depois o ativo; depois a ordem da lista.
    static func ordered(_ profiles: [ServerProfile], activeID: UUID?) -> [ServerProfile] {
        func rank(_ p: ServerProfile) -> Int { p.platform == "darwin" ? 0 : p.id == activeID ? 1 : 2 }
        return profiles.enumerated().sorted { (rank($0.element), $0.offset) < (rank($1.element), $1.offset) }.map(\.element)
    }

    /// `#p=` é o código do computador do próprio link; `m=` leva os outros ([[origem, código], …] em base64url).
    static func link(_ invites: [Invite]) -> URL? {
        let valid = invites.compactMap { i in origin(i.baseURL).map { [$0, i.code] } }
        guard let first = valid.first else { return nil }
        var text = "\(first[0])/avisos/#p=\(first[1])"
        if valid.count > 1 {
            guard let json = try? JSONSerialization.data(withJSONObject: Array(valid.dropFirst()), options: .withoutEscapingSlashes) else { return nil }
            text += "&m=" + json.base64EncodedString()
                .replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
        }
        return URL(string: text)
    }

    /// Por que um computador ficou de fora. nil = entrou no link.
    static func problem(baseURL: String, httpStatus: Int?, hasCode: Bool) -> String? {
        if origin(baseURL) == nil { return "sem HTTPS do Tailscale: não recebe avisos no ícone" }
        if hasCode { return nil }
        switch httpStatus {
        case nil: return "fora do ar"
        case 401: return "acesso recusado: escaneie o QR de novo"
        case 404, 503: return "precisa atualizar o termpad"
        default: return "não respondeu como esperado"
        }
    }
}

/// Classificação estrita dos botões; não altera o comportamento legado de HostSystem.
enum SwitchSystem: String, CaseIterable {
    case mac, linux, windows

    static func from(platform: String?) -> SwitchSystem? {
        switch platform {
        case "darwin": return .mac
        case "linux": return .linux
        case "win32": return .windows
        default: return nil
        }
    }

    static func fromPageMessage(_ body: Any, isMainFrame: Bool, scheme: String, host: String,
                                port: Int, baseURL: String) -> SwitchSystem? {
        guard isMainFrame, ConnectionConfig.isSameOrigin(scheme: scheme, host: host, port: port, baseURL: baseURL),
              let word = body as? String else { return nil }
        return SwitchSystem(rawValue: word)
    }
}

struct SwitchState: Codable, Equatable {
    let saved: Bool
    let online: Bool
    let inUse: Bool
}

extension ServerVault {
    func target(for system: SwitchSystem) -> ServerProfile? {
        let candidates = profiles.filter { SwitchSystem.from(platform: $0.platform) == system }
        if let id = lastUsedBySystem?[system.rawValue], let last = candidates.first(where: { $0.id == id }) { return last }
        return candidates.first
    }

    @discardableResult
    mutating func confirmUse(_ id: UUID) -> Bool {
        guard let profile = profiles.first(where: { $0.id == id }),
              let system = SwitchSystem.from(platform: profile.platform),
              lastUsedBySystem?[system.rawValue] != id else { return false }
        if lastUsedBySystem == nil { lastUsedBySystem = [:] }
        lastUsedBySystem?[system.rawValue] = id
        return true
    }

    func switchStates(online: Set<UUID>, displayedID: UUID?) -> [String: SwitchState] {
        var result: [String: SwitchState] = [:]
        for system in SwitchSystem.allCases {
            let target = target(for: system)
            let displayed = profiles.first { $0.id == displayedID }
            result[system.rawValue] = SwitchState(saved: target != nil,
                online: target.map { online.contains($0.id) } ?? false,
                inUse: displayed.map { SwitchSystem.from(platform: $0.platform) == system } ?? false)
        }
        return result
    }
}

/// Protocolo 7B separado do canal legado: formato fechado, sem conteúdo da página.
struct SystemSwitchRequest {
    let system: SwitchSystem
    let hasUnsaved: Bool

    static func fromPageMessage(_ body: Any, isMainFrame: Bool, scheme: String, host: String,
                                port: Int, baseURL: String) -> SystemSwitchRequest? {
        guard isMainFrame, ConnectionConfig.isSameOrigin(scheme: scheme, host: host, port: port, baseURL: baseURL),
              let object = body as? [String: Any], Set(object.keys) == ["system", "hasUnsaved"],
              let word = object["system"] as? String, let system = SwitchSystem(rawValue: word),
              let value = object["hasUnsaved"], CFGetTypeID(value as CFTypeRef) == CFBooleanGetTypeID(),
              let dirty = value as? Bool else { return nil }
        return SystemSwitchRequest(system: system, hasUnsaved: dirty)
    }
}

enum SystemProbeStatus: Equatable {
    case online, offline, refused
    static func from(httpStatus: Int?) -> Self {
        switch httpStatus {
        case 200: return .online
        case 401, 403: return .refused
        default: return .offline
        }
    }
}

enum SystemSwitchAction: Equatable { case ignore, missing, probe, switchNow, confirm, offline, refused }

enum SystemSwitchRules {
    static func request(sameSystem: Bool, saved: Bool, online: Bool, hasUnsaved: Bool?, checking: Bool = false) -> SystemSwitchAction {
        if checking || sameSystem { return .ignore }
        if !saved { return .missing }
        if !online { return .probe }
        return hasUnsaved == false ? .switchNow : .confirm
    }

    static func afterProbe(_ status: SystemProbeStatus, current: Bool, hasUnsaved: Bool?) -> SystemSwitchAction {
        guard current else { return .ignore }
        switch status {
        case .online: return hasUnsaved == false ? .switchNow : .confirm
        case .offline: return .offline
        case .refused: return .refused
        }
    }

    static func isCurrent(source: UUID?, currentSource: UUID?, epoch: UUID, currentEpoch: UUID, foreground: Bool) -> Bool {
        foreground && source != nil && source == currentSource && epoch == currentEpoch
    }

    static func onlineAfter(_ known: Set<UUID>, loaded: UUID?, result: (UUID, SystemProbeStatus)?) -> Set<UUID> {
        var next = known
        if let loaded { next.insert(loaded) }
        if let (id, status) = result {
            if status == .online { next.insert(id) } else { next.remove(id) }
        }
        return next
    }
}

extension ServerVault {
    func systemProbeOrder() -> [ServerProfile] {
        let targets = SwitchSystem.allCases.compactMap { target(for: $0) }
        let ids = Set(targets.map(\.id))
        return targets + profiles.filter { !ids.contains($0.id) }
    }
}

/// Quais servidores ficam com a página viva (2.6): o que está na tela e, no máximo, mais um por trás.
/// Só decide; quem cria e desmonta as páginas é o app.
struct LivePageSet: Equatable {
    static let limit = 2
    /// Do mais recente para o mais antigo.
    private(set) var ids: [UUID] = []
    private(set) var shown: UUID?

    /// Página que sai para `id` aparecer. Uma por sistema: o outro servidor do mesmo sistema sai primeiro.
    func victim(showing id: UUID, sameSystem: (UUID) -> Bool = { _ in false }) -> UUID? {
        guard !ids.contains(id) else { return nil }
        if let twin = ids.first(where: sameSystem) { return twin }
        return ids.count < Self.limit ? nil : ids.last
    }

    /// Mostra `id`; devolve a página que deve ser desmontada, se houver.
    @discardableResult
    mutating func show(_ id: UUID, sameSystem: (UUID) -> Bool = { _ in false }) -> UUID? {
        let out = victim(showing: id, sameSystem: sameSystem)
        ids.removeAll { $0 == id || $0 == out }
        ids.insert(id, at: 0)
        shown = id
        return out
    }

    /// Abre `id` por trás. Nunca tira ninguém: só entra se houver lugar e já existir uma página na tela.
    @discardableResult
    mutating func preload(_ id: UUID, sameSystem: (UUID) -> Bool = { _ in false }) -> Bool {
        guard shown != nil, !ids.contains(id), ids.count < Self.limit, !ids.contains(where: sameSystem) else { return false }
        ids.append(id)
        return true
    }

    /// Servidor apagado: a página dele fecha. Devolve as que saíram.
    @discardableResult
    mutating func keep(_ existing: Set<UUID>) -> [UUID] {
        let gone = ids.filter { !existing.contains($0) }
        ids.removeAll { !existing.contains($0) }
        if let shown, !existing.contains(shown) { self.shown = nil }
        return gone
    }
}

/// Página encerrada pelo iPadOS (memória): a da tela volta na hora, a escondida só quando for mostrada.
/// Se cair de novo logo em seguida, mostra o erro em vez de recarregar sem parar.
enum PageRevival: Equatable {
    case now, whenShown, giveUp

    static func after(isFront: Bool, sinceLast: TimeInterval?) -> PageRevival {
        if !isFront { return .whenShown }
        if let sinceLast, sinceLast < 10 { return .giveUp }
        return .now
    }
}

extension ServerVault {
    func sameSystem(as id: UUID) -> (UUID) -> Bool {
        func system(_ id: UUID) -> SwitchSystem? {
            profiles.first { $0.id == id }.flatMap { SwitchSystem.from(platform: $0.platform) }
        }
        let wanted = system(id)
        return { other in other != id && wanted != nil && system(other) == wanted }
    }

    /// Servidor a abrir por trás: o de outro sistema que já respondeu. Sem sistema conhecido, nenhum.
    func preloadCandidate(online: Set<UUID>, shown: UUID) -> ServerProfile? {
        guard let platform = profiles.first(where: { $0.id == shown })?.platform,
              let current = SwitchSystem.from(platform: platform) else { return nil }
        return SwitchSystem.allCases.filter { $0 != current }.compactMap { target(for: $0) }
            .first { online.contains($0.id) }
    }
}

/// 3.1: site aberto pela página para marcar, e a aba do terminal que vai receber o pedido.
struct PreviewRequest: Equatable {
    let url: URL
    let session: String
    let target: String
}
