import Foundation
import Observation
import OsirisCore
import UIKit
import WebKit

/// Osiris's own data code, running in a web view nobody sees.
///
/// Everything the app shows comes from `call`. What the engine needs of the
/// phone (network, files, place names, sockets) is in EngineHost.
@MainActor @Observable final class Engine {
    enum State: Equatable { case starting, ready, failed(String) }
    private(set) var state = State.starting

    /// What the engine says without being asked.
    @ObservationIgnored var onEvent: ((EngineEvent) -> Void)?
    @ObservationIgnored private(set) var log: [String] = []
    /// Kept in the window, behind the map: a web view outside it is put to sleep.
    @ObservationIgnored let web: WKWebView
    @ObservationIgnored private let host = EngineHost()
    @ObservationIgnored private var waiting: [CheckedContinuation<Void, any Error>] = []
    @ObservationIgnored private var settings: [String: String] = [:]
    @ObservationIgnored private var restarts = 0

    init() {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.allowsInlineMediaPlayback = false
        web = WKWebView(frame: CGRect(x: 0, y: 0, width: 1, height: 1), configuration: config)
        web.isUserInteractionEnabled = false
        web.accessibilityElementsHidden = true
        web.isInspectable = true
        host.engine = self
        host.install(in: config.userContentController)
        web.navigationDelegate = host
        start()
    }

    private func start() {
        state = .starting
        guard let url = Bundle.main.url(forResource: "engine", withExtension: "js"), let code = try? String(contentsOf: url, encoding: .utf8) else {
            fail("The app was built without its engine"); return
        }
        let content = web.configuration.userContentController
        content.removeAllUserScripts()
        content.addUserScript(WKUserScript(source: code, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        web.loadHTMLString("<!doctype html><meta charset=\"utf-8\"><title>Osiris engine</title>", baseURL: URL(string: "https://osiris.local/")!)
    }

    func loaded() async {
        do {
            let up = try await web.callAsyncJavaScript("return typeof osiris === 'object' && osiris.ready === true", contentWorld: .page) as? Bool
            guard up == true else { fail("The engine did not start"); return }
            _ = try await web.callAsyncJavaScript("osiris.configure(env)", arguments: ["env": settings], contentWorld: .page)
            state = .ready
            waiting.forEach { $0.resume() }
            waiting = []
        } catch { fail(error.localizedDescription) }
    }
    /// iOS may take the web view's memory back; it starts again where it was.
    func died() {
        restarts += 1
        host.closeAll()
        if restarts < 20 { start() } else { fail("The engine keeps stopping") }
    }
    private func fail(_ why: String) {
        state = .failed(why)
        waiting.forEach { $0.resume(throwing: EngineFailure(why)) }
        waiting = []
    }
    func note(_ line: String) { log.append(line); if log.count > 200 { log.removeFirst(50) } }

    private func ready() async throws {
        switch state {
        case .ready: return
        case .failed(let why): throw EngineFailure(why)
        case .starting: try await withCheckedThrowingContinuation { waiting.append($0) }
        }
    }

    func configure(_ env: [String: String]) {
        settings = env
        guard state == .ready else { return }
        Task { _ = try? await web.callAsyncJavaScript("osiris.configure(env)", arguments: ["env": env], contentWorld: .page) }
    }

    /// Asks the engine for something by name. The names are in ios/engine/src/app/index.ts.
    func call<T: Decodable & Sendable>(_ name: String, _ args: [String: Any] = [:], as type: T.Type = T.self) async throws -> T {
        try await ready()
        let id = UUID().uuidString
        let json = String(decoding: try JSONSerialization.data(withJSONObject: args), as: UTF8.self)
        let web = web
        let text = try await withTaskCancellationHandler {
            try await web.callAsyncJavaScript("return await osiris.call(name, args, id)", arguments: ["name": name, "args": json, "id": id], contentWorld: .page) as? String
        } onCancel: {
            Task { @MainActor in _ = try? await web.callAsyncJavaScript("osiris.cancel(id)", arguments: ["id": id], contentWorld: .page) }
        }
        try Task.checkCancellation()
        guard let text else { throw EngineFailure("The engine sent nothing back") }
        return try await Self.read(text)
    }
    /// Reading a big layer takes long enough to be kept off the main thread.
    private nonisolated static func read<T: Decodable & Sendable>(_ text: String) async throws -> T {
        try await Task.detached(priority: .userInitiated) { try JSONDecoder().decode(EngineReply<T>.self, from: Data(text.utf8)).value }.value
    }

    /// A plain request to one of the website's routes.
    func request<T: Decodable & Sendable>(_ path: String, as type: T.Type = T.self) async throws -> T {
        try await ready()
        let r = try await web.callAsyncJavaScript("return await osiris.request(path, {})", arguments: ["path": path], contentWorld: .page) as? [String: Any]
        guard r?["status"] as? Int == 200, let body = r?["body"] as? String else { throw EngineFailure("The source did not answer") }
        return try JSONDecoder().decode(T.self, from: Data(body.utf8))
    }
    /// A picture one of the website's routes fetches.
    func picture(_ path: String) async throws -> Data {
        try await ready()
        let r = try await web.callAsyncJavaScript("return await osiris.media(path)", arguments: ["path": path], contentWorld: .page) as? [String: Any]
        let body = r?["body"] as? String ?? ""
        if r?["type"] as? String == "location", let url = URL(string: body) { return try await URLSession.shared.data(from: url).0 }
        guard r?["status"] as? Int == 200, let data = Data(base64Encoded: body), !data.isEmpty else { throw EngineFailure("The camera did not answer") }
        return data
    }

    func heard(_ chunk: String) {
        guard let event = try? JSONDecoder().decode(EngineEvent.self, from: Data(chunk.utf8)) else { return }
        onEvent?(event)
    }
    func socket(_ id: String, _ what: String, _ data: [String]) {
        guard state == .ready else { return }
        Task { _ = try? await web.callAsyncJavaScript("for (const d of data) osiris.socket(id, what, d)", arguments: ["id": id, "what": what, "data": data], contentWorld: .page) }
    }
}
