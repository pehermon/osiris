import Foundation

struct NetRequest: Sendable {
    var id: String, request: URLRequest, follow: String
    init?(_ b: [String: Any]) {
        guard let id = b["id"] as? String, let s = b["url"] as? String, let url = URL(string: s), let scheme = url.scheme?.lowercased(), scheme == "https" || scheme == "http" else { return nil }
        self.id = id
        follow = b["redirect"] as? String ?? "follow"
        request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: max(1, (b["timeoutMs"] as? Double ?? 30_000) / 1000))
        request.httpMethod = b["method"] as? String ?? "GET"
        for (k, v) in b["headers"] as? [String: String] ?? [:] where !["host", "accept-encoding", "connection", "content-length"].contains(k.lowercased()) { request.setValue(v, forHTTPHeaderField: k) }
        if let body = b["body"] as? String { request.httpBody = Data(base64Encoded: body) }
    }
}

/// The engine's requests, made by the app itself: no cross-origin rules and no server in between.
final class Net: Sendable {
    static let shared = Net()
    private let session: URLSession = {
        let c = URLSessionConfiguration.ephemeral
        c.httpCookieAcceptPolicy = .never
        c.httpShouldSetCookies = false
        c.httpMaximumConnectionsPerHost = 4
        c.waitsForConnectivity = false
        return URLSession(configuration: c)
    }()
    private static let limit = 60_000_000

    func run(_ ask: NetRequest) async -> [String: Any] {
        do {
            let (data, answer) = try await session.data(for: ask.request, delegate: ask.follow == "follow" ? nil : Stay())
            guard let http = answer as? HTTPURLResponse else { throw URLError(.badServerResponse) }
            guard data.count <= Self.limit else { throw URLError(.dataLengthExceedsMaximum) }
            var headers: [String: String] = [:]
            for (k, v) in http.allHeaderFields { headers["\(k)".lowercased()] = "\(v)" }
            // The body is already unpacked.
            headers["content-encoding"] = nil
            headers["content-length"] = nil
            return ["status": http.statusCode, "headers": headers, "body": data.base64EncodedString(), "url": http.url?.absoluteString ?? ""]
        } catch {
            let why = (error as? URLError)?.code == .timedOut ? "Timed out" : (error as? URLError)?.code == .notConnectedToInternet ? "The phone is offline" : error.localizedDescription
            return ["status": 0, "headers": [String: String](), "body": "", "url": ask.request.url?.absoluteString ?? "", "error": why]
        }
    }
    /// Hands a redirect back instead of following it.
    private final class Stay: NSObject, URLSessionTaskDelegate {
        func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest) async -> URLRequest? { nil }
    }
}

/// One open socket. Messages are passed on twice a second, together.
@MainActor final class Socket {
    private let task: URLSessionWebSocketTask
    private let tell: (String, [String]) -> Void
    private var held: [String] = []
    private var pump: Task<Void, Never>?
    private var closed = false

    init(url: URL, tell: @escaping (String, [String]) -> Void) {
        self.tell = tell
        task = URLSession.shared.webSocketTask(with: url)
        task.maximumMessageSize = 1_000_000
        task.resume()
        tell("open", [""])
        Task { await listen() }
        pump = Task { [weak self] in
            while !Task.isCancelled { try? await Task.sleep(for: .milliseconds(500)); self?.flush() }
        }
    }
    private func flush() { if !held.isEmpty { tell("message", held); held = [] } }
    private func listen() async {
        while !closed {
            do {
                switch try await task.receive() {
                case .string(let s): held.append(s)
                case .data(let d): held.append(String(decoding: d, as: UTF8.self))
                @unknown default: break
                }
                if held.count > 2000 { held.removeFirst(1000) }
            } catch {
                pump?.cancel()
                if !closed { closed = true; flush(); tell("close", ["The ship feed closed the connection"]) }
                return
            }
        }
    }
    func send(_ text: String) { task.send(.string(text)) { _ in } }
    func close() { closed = true; pump?.cancel(); task.cancel(with: .normalClosure, reason: nil) }
}
