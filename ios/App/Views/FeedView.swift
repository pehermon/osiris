import OsirisCore
import SwiftUI

/// The day's reports and alerts from every source, newest first.
struct FeedView: View {
    @Environment(AppModel.self) private var model
    @State private var feed: Feed?
    @State private var error: String?
    @State private var onlyPoi = false
    var body: some View {
        List {
            if let n = error ?? feed?.note { PlainNote(text: n).osirisRow() }
            ForEach((feed?.stories ?? []).filter { !onlyPoi || $0.poi == true }) { s in
                Button { open(s) } label: { StoryRow(story: s) }.buttonStyle(.plain)
            }.osirisRow()
        }
        .listStyle(.plain).osirisList()
        .overlay { if feed == nil, error == nil { ProgressView() } }
        .refreshable { await load() }
        .task { while !Task.isCancelled { await load(); try? await Task.sleep(for: .seconds(120)) } }
        .navigationTitle("Feed").navigationBarTitleDisplayMode(.inline)
        .toolbar { ToolbarItem(placement: .topBarLeading) { Button { onlyPoi.toggle() } label: { HStack(spacing: 6) { PoiDot(); Text(onlyPoi ? "All" : "Important") } }.accessibilityLabel(onlyPoi ? "Show everything" : "Show only what is important") } }
    }
    private func load() async {
        do { feed = try await model.engine.call("feed"); error = nil } catch is CancellationError {} catch { self.error = error.localizedDescription }
    }
    private func open(_ s: Story) {
        if s.point != nil { model.open(s.layer, s.id, at: s.point, zoom: 5) } else if let u = s.url.flatMap(URL.init(string:)) { UIApplication.shared.open(u) }
    }
}

private struct StoryRow: View {
    var story: Story
    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            PoiDot(on: story.poi == true)
            VStack(alignment: .leading, spacing: 4) {
                Text(story.title).foregroundStyle(Theme.text).lineLimit(4)
                Text([story.source, story.place ?? "", story.time.date.relative].filter { !$0.isEmpty }.joined(separator: " · ")).font(.footnote).foregroundStyle(Theme.muted)
            }
            Spacer(minLength: 0)
            if story.point == nil { Image(systemName: "arrow.up.right").font(.footnote).foregroundStyle(Theme.muted).accessibilityLabel("Opens the article") }
        }
        .contentShape(.rect).accessibilityElement(children: .combine)
    }
}
