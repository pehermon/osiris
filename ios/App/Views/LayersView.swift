import OsirisCore
import SwiftUI

struct LayersView: View {
    @Environment(AppModel.self) private var model
    @State private var listing: String?
    var body: some View {
        List {
            ForEach(Catalogue.groups(model.catalogue.layers, by: \.group), id: \.name) { g in
                Section(g.name) { ForEach(g.items) { LayerRow(layer: $0) { listing = $0 } } }.osirisRow()
            }
        }
        .listStyle(.plain).osirisList()
        .navigationDestination(item: $listing) { InViewList(key: $0) }
        .navigationTitle("Layers").navigationBarTitleDisplayMode(.inline)
        .toolbar { ToolbarItem(placement: .topBarLeading) { Button("Clear") { model.active.forEach { model.set($0, on: false) } }.disabled(model.active.isEmpty) } }
    }
}

private struct LayerRow: View {
    var layer: LayerInfo, list: (String) -> Void
    @Environment(AppModel.self) private var model
    private var on: Bool { model.active.contains(layer.key) }

    var body: some View {
        HStack(spacing: 12) {
            Image(systemName: layer.symbol).font(.system(size: 16)).foregroundStyle(on ? Theme.text : Theme.muted).frame(width: 26).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(layer.title).foregroundStyle(Theme.text)
                Text(note).font(.footnote).foregroundStyle(Theme.muted).lineLimit(2)
            }
            Spacer(minLength: 0)
            if on, layer.shape == nil, layer.tiles != true, let s = model.status[layer.key], s.shown > 0 {
                Button { list(layer.key) } label: { HStack(spacing: 4) { Text(s.shown.formatted()).monospacedDigit(); Image(systemName: "chevron.right").font(.caption2) }.font(.footnote).foregroundStyle(Theme.muted).frame(minWidth: 44, minHeight: 44, alignment: .trailing).contentShape(.rect) }
                    .buttonStyle(.borderless).accessibilityLabel("List the \(s.shown) in view")
            }
            Toggle(layer.title, isOn: Binding { on } set: { model.set(layer.key, on: $0) }).labelsHidden().tint(Theme.navy).accessibilityIdentifier("layer.\(layer.key)")
        }
    }
    private var note: String {
        guard on, let s = model.status[layer.key] else { return layer.note }
        if let n = s.note { return s.at.map { "\(n). Last data \($0.relative)" } ?? n }
        if let at = s.at, at.timeIntervalSinceNow < -900 { return "Last data \(at.relative)" }
        return layer.note
    }
}

/// What a layer shows in the area on screen, as a list.
struct InViewList: View {
    var key: String
    @Environment(AppModel.self) private var model
    @State private var items: [Item]?
    @State private var error: String?
    var body: some View {
        List {
            if let error { PlainNote(text: error).osirisRow() }
            ForEach(items ?? []) { i in
                Button { model.open(key, i.id, at: i.point, zoom: nil) } label: { ThingRow(symbol: Kind.symbol(i.kind), title: i.title, note: i.note, poi: i.poi == true) }.buttonStyle(.plain)
            }.osirisRow()
        }
        .listStyle(.plain).osirisList()
        .overlay { if items == nil, error == nil { ProgressView() } else if items?.isEmpty == true { ContentUnavailableView("Nothing in view", systemImage: "map", description: Text("Move the map and open this list again.")) } }
        .navigationTitle(model.info(key)?.title ?? "").navigationBarTitleDisplayMode(.inline)
        .task { do { items = try await model.engine.call("list", ["key": key, "view": model.view.arguments, "limit": 200]) } catch { self.error = error.localizedDescription } }
    }
}
