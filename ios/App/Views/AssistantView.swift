import OsirisCore
import SwiftUI

struct AssistantView: View {
    @Environment(AppModel.self) private var model
    @Environment(Settings.self) private var settings
    @State private var text = ""
    var body: some View {
        ScrollViewReader { reader in
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    if settings.ai == nil { NeedsKey(what: "The assistant’s answers") }
                    else if model.turns.isEmpty {
                        PlainNote(symbol: "sparkles", text: "Ask in your own words. It searches the live data, moves the map and switches layers.")
                        ForEach(["What are the biggest earthquakes today?", "Show military aircraft over the Black Sea", "Which ports are near a storm right now?"], id: \.self) { q in Button(q) { model.ask(q) }.font(.subheadline).foregroundStyle(Theme.text).frame(minHeight: 40) }
                    }
                    ForEach(model.turns) { TurnView(turn: $0).id($0.id) }
                }.padding(18)
            }
            .onChange(of: model.turns.last?.answer) { if let l = model.turns.last { withAnimation { reader.scrollTo(l.id, anchor: .bottom) } } }
        }
        .background(Theme.panel)
        .safeAreaInset(edge: .bottom) {
            if settings.ai != nil {
                HStack(spacing: 8) {
                    TextField("Ask", text: $text, axis: .vertical).lineLimit(1...4).onSubmit(send)
                    let running = model.turns.last?.running == true
                    Button { running ? model.stopAsking() : send() } label: { Image(systemName: running ? "stop.fill" : "arrow.up").fontWeight(.semibold) }.frame(width: 38, height: 38).disabled(!running && text.isEmpty).accessibilityLabel(running ? "Stop" : "Send")
                }.padding(.leading, 14).padding(.trailing, 6).padding(.vertical, 4).background(Theme.raised, in: .rect(cornerRadius: 14)).padding(.horizontal, 16).padding(.vertical, 8).background(Theme.panel)
            }
        }
        .navigationTitle("Assistant").navigationBarTitleDisplayMode(.inline)
        .toolbar { if !model.turns.isEmpty { ToolbarItem(placement: .topBarTrailing) { Button("Clear", systemImage: "trash") { model.clearTurns() } } } }
    }
    private func send() { let t = text.trimmingCharacters(in: .whitespacesAndNewlines); guard !t.isEmpty else { return }; text = ""; model.ask(t) }
}

private struct TurnView: View {
    var turn: AppModel.Turn
    @Environment(AppModel.self) private var model
    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(turn.question).foregroundStyle(Theme.text).padding(.horizontal, 14).padding(.vertical, 9).background(Theme.navy, in: .rect(cornerRadius: 14)).frame(maxWidth: .infinity, alignment: .trailing)
            ForEach(Array((turn.answer?.acts ?? []).enumerated()), id: \.offset) { _, a in Label(a.note, systemImage: a.ok == false ? "xmark" : "checkmark").font(.footnote).foregroundStyle(Theme.muted) }
            ForEach(Array((turn.answer?.says ?? []).enumerated()), id: \.offset) { _, s in Text((try? AttributedString(markdown: s, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))) ?? AttributedString(s)).foregroundStyle(Theme.text).textSelection(.enabled) }
            ForEach(Array((turn.answer?.cards ?? []).enumerated()), id: \.offset) { _, c in CardView(card: c) }
            if let e = turn.error { PlainNote(symbol: "exclamationmark.triangle", text: e) }
            if turn.running { ProgressView().controlSize(.small) }
        }.frame(maxWidth: .infinity, alignment: .leading)
    }
}

private struct CardView: View {
    var card: AssistCard
    @Environment(AppModel.self) private var model
    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(card.title).font(.subheadline.weight(.semibold)).foregroundStyle(Theme.text)
            if let s = card.subtitle, !s.isEmpty { Text(s).font(.footnote).foregroundStyle(Theme.muted) }
            ForEach(Array(card.items.prefix(12).enumerated()), id: \.offset) { _, i in
                Button { if let p = i.point { model.map.fly(to: p, zoom: 7, below: model.covered); model.map.select(p) } else if let u = i.url.flatMap(URL.init(string:)) { UIApplication.shared.open(u) } } label: {
                    HStack(alignment: .firstTextBaseline) {
                        VStack(alignment: .leading, spacing: 2) { Text(i.label).foregroundStyle(Theme.text); if let d = i.detail, !d.isEmpty { Text(d).font(.footnote).foregroundStyle(Theme.muted) } }
                        Spacer(); if let v = i.value { Text(v).foregroundStyle(Theme.muted) }
                    }.font(.subheadline).contentShape(.rect).padding(.vertical, 3)
                }.buttonStyle(.plain)
            }
            if let r = card.runId { NavigationLink("Open the forecast", value: Route.forecast(r)).font(.subheadline).foregroundStyle(Theme.text) }
        }.padding(14).frame(maxWidth: .infinity, alignment: .leading).background(Theme.raised, in: .rect(cornerRadius: 12))
    }
}
