import Foundation

/// Which lookups fit a piece of text, so an address typed into the search bar
/// finds its tool without the reader having to know which one it is.
public enum Guess {
    private static func fits(_ text: String, _ pattern: String) -> Bool {
        text.range(of: "^(?:\(pattern))$", options: [.regularExpression, .caseInsensitive]) != nil
    }
    public static func tools(for raw: String) -> [ToolCall] {
        let text = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        let make = { (ids: [String]) in ids.map { ToolCall(id: $0, input: text) } }
        if fits(text, #"(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\.|$)){4}"#) || (text.contains("::") || text.filter { $0 == ":" }.count == 7) && fits(text, "[0-9a-f:]+") { return make(["ip", "portscan", "threats"]) }
        if fits(text, #"CVE-\d{4}-\d{4,}"#) { return make(["cve"]) }
        if fits(text, #"(?:[0-9a-f]{2}[:-]){5}[0-9a-f]{2}"#) { return make(["mac"]) }
        if fits(text, #"AS\d{1,10}"#) { return make(["bgp"]) }
        if fits(text, #"[^@\s]+@[^@\s]+\.[a-z]{2,}"#) { return make(["leaks", "hudsonrock"]) }
        if fits(text, "0x[0-9a-f]{40}|bc1[0-9a-z]{25,60}|[13][1-9A-HJ-NP-Za-km-z]{25,34}") || (fits(text, "[1-9A-HJ-NP-Za-km-z]{43,44}")) { return make(["crypto"]) }
        if fits(text, "[0-9a-f]{32}|[0-9a-f]{40}|[0-9a-f]{64}") { return make(["threats"]) }
        if fits(text, #"\+[\d\s().-]{8,20}"#) { return make(["phone"]) }
        if fits(text, #"(?:https?://)?(?:[a-z0-9-]+\.)+[a-z]{2,}(?:/\S*)?"#) { return make(["whois", "dns", "certs", "threats"]) }
        if fits(text, "@[a-z0-9._-]{2,}") { return ["username", "github"].map { ToolCall(id: $0, input: String(text.dropFirst())) } }
        return []
    }
    /// "18.48, -69.93" typed as a place.
    public static func point(_ raw: String) -> Point? {
        let parts = raw.split { $0 == "," || $0 == " " }.compactMap { Double($0) }
        guard parts.count == 2, raw.contains("."), abs(parts[0]) <= 90, abs(parts[1]) <= 180 else { return nil }
        return Point(lat: parts[0], lng: parts[1])
    }
}
