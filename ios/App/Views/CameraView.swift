import AVKit
import OsirisCore
import SwiftUI
import WebKit

/// A public camera or broadcast, in whichever of the five ways its operator publishes it.
struct CameraView: View {
    var camera: CameraFeed
    var body: some View {
        Group {
            switch camera.type {
            case .jpg: StillCamera(address: camera.still ?? camera.stream ?? "")
            case .hls, .mp4: if let u = (camera.stream ?? camera.still).flatMap(URL.init(string:)) { VideoCamera(url: u) } else { Missing() }
            case .mjpeg: if let s = camera.stream ?? camera.still { WebCamera(html: "<img src=\"\(s.escaped)\">") } else { Missing() }
            case .iframe: if let s = camera.stream ?? camera.page { WebCamera(html: "<iframe src=\"\(s.escaped)\" allow=\"autoplay; encrypted-media; picture-in-picture\" allowfullscreen></iframe>") } else { Missing() }
            }
        }
        .frame(maxWidth: .infinity).aspectRatio(16 / 9, contentMode: .fit).background(Theme.ink).clipShape(.rect(cornerRadius: 12))
    }
}
private struct Missing: View { var body: some View { Text("This camera has no picture now").font(.footnote).foregroundStyle(Theme.muted) } }
private extension String { var escaped: String { replacingOccurrences(of: "&", with: "&amp;").replacingOccurrences(of: "\"", with: "&quot;").replacingOccurrences(of: "<", with: "&lt;") } }

private struct StillCamera: View {
    var address: String
    @Environment(AppModel.self) private var model
    @State private var picture: UIImage?
    @State private var failed = false
    @State private var at: Date?
    var body: some View {
        ZStack(alignment: .bottomTrailing) {
            if let picture { Image(uiImage: picture).resizable().scaledToFit().frame(maxWidth: .infinity, maxHeight: .infinity).accessibilityLabel("Camera picture") } else if failed { Missing().frame(maxWidth: .infinity, maxHeight: .infinity) } else { ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity) }
            if let at { Text(at.formatted(date: .omitted, time: .standard)).font(.caption2.monospacedDigit()).foregroundStyle(Theme.text).padding(5).background(Theme.ink.opacity(0.7), in: .rect(cornerRadius: 5)).padding(6) }
        }
        .task(id: address) {
            picture = nil; failed = false; at = nil
            while !Task.isCancelled {
                do {
                    let data = try await load()
                    guard let i = UIImage(data: data) else { throw EngineFailure("No picture") }
                    picture = await i.byPreparingForDisplay() ?? i; at = .now; failed = false
                } catch { failed = picture == nil }
                try? await Task.sleep(for: .seconds(failed ? 20 : 8))
            }
        }
    }
    private func load() async throws -> Data {
        if address.hasPrefix("osiris:") { return try await model.engine.picture(String(address.dropFirst(7))) }
        guard let u = URL(string: address) else { throw EngineFailure("No address") }
        return try await URLSession.shared.data(for: URLRequest(url: u, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 15)).0
    }
}

private struct VideoCamera: View {
    var url: URL
    @State private var player: AVPlayer?
    var body: some View {
        VideoPlayer(player: player)
            .onAppear { let p = AVPlayer(url: url); p.isMuted = true; p.play(); player = p }
            .onDisappear { player?.pause(); player = nil }
    }
}

private struct WebCamera: UIViewRepresentable {
    var html: String
    func makeUIView(context: Context) -> WKWebView {
        let c = WKWebViewConfiguration()
        c.allowsInlineMediaPlayback = true
        c.mediaTypesRequiringUserActionForPlayback = []
        c.websiteDataStore = .nonPersistent()
        let v = WKWebView(frame: .zero, configuration: c)
        v.isOpaque = false; v.backgroundColor = .clear; v.scrollView.isScrollEnabled = false
        return v
    }
    func updateUIView(_ v: WKWebView, context: Context) {
        guard context.coordinator.shown != html else { return }
        context.coordinator.shown = html
        // Players such as YouTube's refuse a page that does not say where it is.
        v.loadHTMLString("<!doctype html><meta name=viewport content=\"width=device-width,initial-scale=1\"><style>*{margin:0;border:0}body{background:#05070b;height:100vh}img,iframe{width:100%;height:100%;object-fit:contain}</style>\(html)", baseURL: URL(string: "https://com.osiris.phone/"))
    }
    func makeCoordinator() -> Coordinator { Coordinator() }
    final class Coordinator { var shown = "" }
}
