import Foundation

/// Configuração legada (v1) mantida para migração automática sem perder o servidor salvo.
struct ConnectionConfig: Codable, Equatable {
    let baseURL: String
    let token: String

    var launchURL: URL? {
        guard var components = URLComponents(string: baseURL) else { return nil }
        components.fragment = "t=\(token)"
        return components.url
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

    var launchURL: URL? {
        guard var components = URLComponents(string: baseURL) else { return nil }
        components.fragment = "t=\(token)"
        return components.url
    }

    var hostLabel: String {
        URLComponents(string: baseURL)?.host ?? baseURL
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

/// Cofre com múltiplos servidores e o servidor ativo atual.
struct ServerVault: Codable, Equatable {
    var profiles: [ServerProfile] = []
    var activeID: UUID? = nil

    var activeProfile: ServerProfile? {
        if let activeID, let match = profiles.first(where: { $0.id == activeID }) {
            return match
        }
        return profiles.first
    }

    mutating func upsert(_ profile: ServerProfile, activate: Bool = true) {
        if let idx = profiles.firstIndex(where: { $0.id == profile.id }) {
            profiles[idx] = profile
        } else {
            profiles.append(profile)
        }
        if activate || activeID == nil {
            activeID = profile.id
        }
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
