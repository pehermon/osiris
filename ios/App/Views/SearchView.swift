import OsirisCore
import SwiftUI

struct SearchView: View {
    @Environment(AppModel.self) private var model
    @Environment(Settings.self) private var settings
    @State private var text = ""
    @State private var hits: [Hit] = []
    @State private var searching = false
    @State private var asked = ""
    @FocusState private var typing: Bool

    var body: some View {
        List {
            Section {
                if let p = Guess.point(text) {
                    Button { model.look(at: p) } label: { ThingRow(symbol: "mappin", title: p.spoken, note: "Go to these coordinates") }.buttonStyle(.plain)
                }
                ForEach(Guess.tools(for: text), id: \.self) { c in
                    if let t = model.tool(c.id) { NavigationLink(value: Route.tool(c.id, c.input)) { ThingRow(symbol: t.symbol, title: t.title, note: "Look up \(c.input)") } }
                }
                ForEach(hits) { h in
                    Button { pick(h) } label: { ThingRow(symbol: Kind.symbol(h.kind), title: h.title, note: h.note) }.buttonStyle(.plain)
                }
                if text.count > 5, settings.ai != nil {
                    Button { model.ask(text); model.panel = .tools(.assistant) } label: { ThingRow(symbol: "sparkles", title: "Ask the assistant", note: text) }.buttonStyle(.plain)
                }
            }.osirisRow()
            if text.isEmpty {
                Section { PlainNote(symbol: "magnifyingglass", text: "A callsign, tail number, ship, satellite, city or address. An IP, website, wallet, email or CVE number opens its lookup.") }.osirisRow()
            }
        }
        .listStyle(.plain).osirisList()
        .overlay { if !text.isEmpty, hits.isEmpty, asked == text, !searching, Guess.tools(for: text).isEmpty, Guess.point(text) == nil { ContentUnavailableView.search(text: text) } }
        .safeAreaInset(edge: .top) {
            HStack(spacing: 10) {
                Image(systemName: "magnifyingglass").foregroundStyle(Theme.muted)
                TextField("Search", text: $text).focused($typing).autocorrectionDisabled().textInputAutocapitalization(.never).submitLabel(.search).accessibilityIdentifier("search.field")
                if searching { ProgressView().controlSize(.small) } else if !text.isEmpty { Button { text = "" } label: { Image(systemName: "xmark.circle.fill").foregroundStyle(Theme.muted) }.accessibilityLabel("Clear") }
            }
            .padding(.horizontal, 14).frame(height: 46).background(Theme.raised, in: .rect(cornerRadius: 12)).padding(.horizontal, 16).padding(.bottom, 8).background(Theme.panel)
        }
        .navigationTitle("Search").navigationBarTitleDisplayMode(.inline)
        .onAppear { if text.isEmpty { typing = true } }
        .task(id: text) {
            let q = text.trimmingCharacters(in: .whitespacesAndNewlines)
            guard q.count > 1 else { hits = []; asked = ""; searching = false; return }
            try? await Task.sleep(for: .milliseconds(350))
            guard !Task.isCancelled else { return }
            searching = true
            defer { if !Task.isCancelled { searching = false } }
            if let found: [Hit] = try? await model.engine.call("search", ["text": q, "view": model.view.arguments]), !Task.isCancelled { hits = found; asked = text }
        }
    }
    private func pick(_ h: Hit) {
        typing = false
        if let layer = h.layer, let id = h.thing { model.open(layer, id, at: h.point, zoom: h.zoom) } else { model.panel = nil; model.map.fly(to: h.point, zoom: h.zoom ?? 11) }
    }
}
