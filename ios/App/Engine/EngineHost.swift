import Foundation
import MapKit
import OsirisCore
import WebKit

/// The phone's side of the engine's bridge. See ios/engine/src/shims/host.ts.
@MainActor final class EngineHost: NSObject {
    weak var engine: Engine?
    private var fetches: [String: Task<[String: Any], Never>] = [:]
    private var sockets: [String: Socket] = [:]
    private let files = EngineFiles()

    func install(in c: WKUserContentController) {
        for name in ["net", "fileRead", "fileWrite", "places"] { c.addScriptMessageHandler(self, contentWorld: .page, name: name) }
        for name in ["netCancel", "stream", "log", "socket"] { c.add(self, contentWorld: .page, name: name) }
    }
    func closeAll() {
        fetches.values.forEach { $0.cancel() }
        fetches = [:]
        sockets.values.forEach { $0.close() }
        sockets = [:]
    }
}

extension EngineHost: WKNavigationDelegate {
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { Task { await engine?.loaded() } }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { engine?.died() }
}

extension EngineHost: WKScriptMessageHandler {
    func userContentController(_ c: WKUserContentController, didReceive message: WKScriptMessage) {
        let body = message.body as? [String: Any] ?? [:]
        switch message.name {
        case "netCancel": if let id = message.body as? String { fetches[id]?.cancel() }
        case "stream": if body["id"] as? String == "app", let chunk = body["chunk"] as? String { engine?.heard(chunk) }
        case "log": engine?.note("\(body["level"] as? String ?? ""): \(body["text"] as? String ?? "")")
        case "socket":
            guard let id = body["id"] as? String, let action = body["action"] as? String else { return }
            let data = body["data"] as? String ?? ""
            switch action {
            case "open":
                guard let url = URL(string: data), url.scheme == "wss" else { return }
                sockets[id]?.close()
                sockets[id] = Socket(url: url) { [weak self] what, lines in self?.engine?.socket(id, what, lines) }
            case "send": sockets[id]?.send(data)
            default: sockets.removeValue(forKey: id)?.close()
            }
        default: break
        }
    }
}

extension EngineHost: WKScriptMessageHandlerWithReply {
    func userContentController(_ c: WKUserContentController, didReceive message: WKScriptMessage, replyHandler: @escaping @MainActor @Sendable (Any?, String?) -> Void) {
        let body = message.body as? [String: Any] ?? [:]
        switch message.name {
        case "net":
            guard let ask = NetRequest(body) else { replyHandler(["status": 0, "headers": [:], "body": "", "url": "", "error": "Bad address"] as [String: Any], nil); return }
            let job = Task { await Net.shared.run(ask) }
            fetches[ask.id] = job
            Task { replyHandler(await job.value, nil); fetches[ask.id] = nil }
        case "fileRead":
            let name = message.body as? String ?? ""
            Task { let text = await files.read(name); replyHandler(text.map { $0 as Any } ?? NSNull(), nil) }
        case "fileWrite":
            let name = body["name"] as? String ?? "", text = body["text"] as? String ?? ""
            Task { await files.write(name, text); replyHandler(NSNull(), nil) }
        case "places":
            let query = body["query"] as? String ?? "", lat = body["lat"] as? Double, lng = body["lng"] as? Double
            Task { replyHandler(await Self.places(query, near: lat.flatMap { a in lng.map { Point(lat: a, lng: $0) } }), nil) }
        default: replyHandler(nil, "No such handler")
        }
    }

    private static func places(_ query: String, near: Point?) async -> String {
        let ask = MKLocalSearch.Request()
        ask.naturalLanguageQuery = query
        if let near { ask.region = MKCoordinateRegion(center: near.coordinate, span: MKCoordinateSpan(latitudeDelta: 4, longitudeDelta: 4)) }
        guard let found = try? await MKLocalSearch(request: ask).start() else { return "[]" }
        let list: [[String: Any]] = found.mapItems.prefix(8).map { m in
            let p = m.placemark
            let zoom: Double = m.pointOfInterestCategory != nil || p.subThoroughfare != nil ? 16 : p.thoroughfare != nil ? 15 : p.subLocality != nil ? 13 : p.locality != nil ? 11 : p.administrativeArea != nil ? 7 : 5
            let name = m.name ?? p.name ?? query
            let note = [p.locality, p.administrativeArea, p.country].compactMap { $0 }.filter { $0 != name }
            return ["name": name, "note": note.joined(separator: ", "), "lat": p.coordinate.latitude, "lng": p.coordinate.longitude, "zoom": zoom]
        }
        guard let data = try? JSONSerialization.data(withJSONObject: list) else { return "[]" }
        return String(decoding: data, as: UTF8.self)
    }
}

/// The engine's few files: caches of the last data of each feed, and the lists that ship with the app.
actor EngineFiles {
    private let folder: URL = {
        let f = URL.applicationSupportDirectory.appending(path: "engine", directoryHint: .isDirectory)
        try? FileManager.default.createDirectory(at: f, withIntermediateDirectories: true)
        return f
    }()
    private func clean(_ name: String) -> String? {
        let n = (name as NSString).lastPathComponent
        return n.isEmpty || n.hasPrefix(".") ? nil : n
    }
    func read(_ name: String) -> String? {
        guard let n = clean(name) else { return nil }
        if let t = try? String(contentsOf: folder.appending(path: n), encoding: .utf8) { return t }
        guard let url = Bundle.main.url(forResource: n, withExtension: nil) else { return nil }
        return try? String(contentsOf: url, encoding: .utf8)
    }
    func write(_ name: String, _ text: String) {
        guard let n = clean(name) else { return }
        try? Data(text.utf8).write(to: folder.appending(path: n), options: .atomic)
    }
}
