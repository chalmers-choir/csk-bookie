import Foundation
import Security

/// Holds the opaque bearer session issued at staff sign-in.
public protocol StaffCredentialStore: Sendable {
    func loadToken() -> String?
    func saveToken(_ token: String) throws
    func clearToken()
}

/// Keeps the bearer session in the Keychain on this device only.
public struct KeychainCredentialStore: StaffCredentialStore {
    private let service: String
    private let account = "staff-bearer-session"

    public init(service: String = "se.csk.bookie.staff-session") {
        self.service = service
    }

    public func loadToken() -> String? {
        var query = baseQuery
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var item: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess,
            let data = item as? Data
        else { return nil }
        return String(data: data, encoding: .utf8)
    }

    public func saveToken(_ token: String) throws {
        clearToken()
        var item = baseQuery
        item[kSecValueData as String] = Data(token.utf8)
        item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        let status = SecItemAdd(item as CFDictionary, nil)
        guard status == errSecSuccess else { throw KeychainError(status: status) }
    }

    public func clearToken() {
        SecItemDelete(baseQuery as CFDictionary)
    }

    private var baseQuery: [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
        ]
    }
}

public struct KeychainError: Error, Equatable {
    public let status: OSStatus
}
