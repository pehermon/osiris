import Foundation
import Observation
import OsirisCore
import Security

/// The reader's own keys, all optional, kept in the phone's keychain and sent only to the service each is for.
@MainActor @Observable final class Settings {
    struct Key: Identifiable, Hashable {
        /// The name the engine knows it by.
        var id: String, title: String, unlocks: String, hint: String, url: String
    }
    static let keys: [Key] = [
        Key(id: "AIS_KEY", title: "Ships (aisstream.io)", unlocks: "Live ships", hint: "Free, sign in with GitHub", url: "https://aisstream.io/apikeys"),
        Key(id: "CLOUDFLARE_API_TOKEN", title: "Cloudflare Radar", unlocks: "Internet outages and attack origins", hint: "Free token with the Radar read permission", url: "https://dash.cloudflare.com/profile/api-tokens"),
        Key(id: "OPENSKY_CLIENT_ID", title: "OpenSky client ID", unlocks: "More aircraft in wide views", hint: "Free account, API client", url: "https://opensky-network.org/my-opensky/account"),
        Key(id: "OPENSKY_CLIENT_SECRET", title: "OpenSky client secret", unlocks: "Goes with the client ID", hint: "", url: "https://opensky-network.org/my-opensky/account"),
        Key(id: "SHODAN_API_KEY", title: "Shodan", unlocks: "Fuller port reports", hint: "Free account", url: "https://account.shodan.io"),
        Key(id: "ETHERSCAN_API_KEY", title: "Etherscan", unlocks: "Fuller Ethereum tracing", hint: "Free account", url: "https://etherscan.io/myapikey"),
        Key(id: "HELIUS_API_KEY", title: "Helius", unlocks: "Fuller Solana tracing", hint: "Free account", url: "https://dashboard.helius.dev/api-keys"),
    ]

    private(set) var values: [String: String] = [:]
    var provider: String { didSet { UserDefaults.standard.set(provider, forKey: "provider"); model = UserDefaults.standard.string(forKey: "model.\(provider)") ?? "" } }
    var model: String { didSet { UserDefaults.standard.set(model, forKey: "model.\(provider)") } }
    @ObservationIgnored var changed: (([String: String]) -> Void)?

    init() {
        let p = UserDefaults.standard.string(forKey: "provider") ?? "google"
        provider = p
        model = UserDefaults.standard.string(forKey: "model.\(p)") ?? ""
        for k in Self.keys { values[k.id] = Keychain.read(k.id) }
    }
    func set(_ id: String, _ value: String) {
        let v = value.trimmingCharacters(in: .whitespacesAndNewlines)
        values[id] = v.isEmpty ? nil : v
        Keychain.write(id, v)
        changed?(environment)
    }
    /// What the engine is told.
    var environment: [String: String] {
        var env = values.filter { k, _ in Self.keys.contains { $0.id == k } }
        if let repo = Bundle.main.object(forInfoDictionaryKey: "OsirisRepository") as? String, repo.contains("/"), !repo.contains("$") {
            env["CAMERAS_URL"] = "https://github.com/\(repo)/releases/download/cameras/cameras.json.gz"
        }
        return env
    }

    // MARK: The model behind forecasts and the assistant
    func modelKey(for provider: String) -> String { values["AI.\(provider)"] ?? Keychain.read("AI.\(provider)") ?? "" }
    func setModelKey(_ key: String) {
        let v = key.trimmingCharacters(in: .whitespacesAndNewlines)
        values["AI.\(provider)"] = v
        Keychain.write("AI.\(provider)", v)
    }
    var ai: ModelKey? {
        let key = modelKey(for: provider)
        return key.isEmpty ? nil : ModelKey(provider: provider, key: key, model: model.isEmpty ? nil : model)
    }
}

extension ModelKey {
    var arguments: [String: Any] { var a: [String: Any] = ["provider": provider, "key": key]; if let model { a["model"] = model }; return a }
}

enum Keychain {
    private static func query(_ id: String) -> [CFString: Any] { [kSecClass: kSecClassGenericPassword, kSecAttrService: "osiris", kSecAttrAccount: id] }
    static func read(_ id: String) -> String? {
        var q = query(id), out: CFTypeRef?
        q[kSecReturnData] = true
        guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let d = out as? Data else { return nil }
        return String(data: d, encoding: .utf8)
    }
    static func write(_ id: String, _ value: String) {
        SecItemDelete(query(id) as CFDictionary)
        guard !value.isEmpty else { return }
        var q = query(id)
        q[kSecValueData] = Data(value.utf8)
        q[kSecAttrAccessible] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        SecItemAdd(q as CFDictionary, nil)
    }
}
