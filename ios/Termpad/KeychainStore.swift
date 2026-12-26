import Foundation
import Security

/// Guarda múltiplos perfis de servidores (URL + token) com segurança no Keychain do iPadOS.
enum KeychainStore {
    private static let service = "com.termpad.ipad"
    private static let legacyAccount = "connection-config"
    private static let vaultAccount = "server-vault"

    static func loadVault() -> ServerVault {
        if let data = readData(account: vaultAccount),
           let vault = try? JSONDecoder().decode(ServerVault.self, from: data) {
            return vault
        }
        // Migração automática do formato v1 (servidor único) sem desconectar o usuário.
        if let legacyData = readData(account: legacyAccount),
           let legacy = try? JSONDecoder().decode(ConnectionConfig.self, from: legacyData) {
            let migrated = ServerProfile(
                id: UUID(),
                name: "Meu Mac",
                baseURL: legacy.baseURL,
                token: legacy.token
            )
            var vault = ServerVault()
            vault.upsert(migrated, activate: true)
            saveVault(vault)
            deleteData(account: legacyAccount)
            return vault
        }
        return ServerVault()
    }

    @discardableResult
    static func saveVault(_ vault: ServerVault) -> Bool {
        guard let data = try? JSONEncoder().encode(vault) else { return false }
        return writeData(data, account: vaultAccount)
    }

    static func clearVault() {
        deleteData(account: vaultAccount)
        deleteData(account: legacyAccount)
    }

    private static func readData(account: String) -> Data? {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne,
        ]
        var item: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &item)
        guard status == errSecSuccess else { return nil }
        return item as? Data
    }

    private static func writeData(_ data: Data, account: String) -> Bool {
        // Atualiza no lugar: apagar antes de gravar perderia todos os servidores se a gravação falhasse.
        let existing: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
        ]
        let changes: [String: Any] = [
            kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
            kSecValueData as String: data,
        ]
        let updated = SecItemUpdate(existing as CFDictionary, changes as CFDictionary)
        if updated == errSecSuccess { return true }
        guard updated == errSecItemNotFound else { return false }
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
            kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
            kSecValueData as String: data,
        ]
        return SecItemAdd(query as CFDictionary, nil) == errSecSuccess
    }

    private static func deleteData(account: String) {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
        ]
        SecItemDelete(query as CFDictionary)
    }
}
