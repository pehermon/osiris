import OsirisCore
import SwiftUI

struct SavedView: View {
    @Environment(AppModel.self) private var model
    @State private var editing: SavedPlace?
    var body: some View {
        List {
            ForEach(model.places) { p in
                Button { model.go(to: p.point, zoom: 9); model.clearMarks() } label: {
                    ThingRow(symbol: p.home ? "house" : "bookmark", title: p.name, note: p.alerts ? "Tells you of earthquakes within \(Int(p.radiusKm)) km" : p.point.spoken, poi: true)
                }
                .buttonStyle(.plain)
                .swipeActions { Button("Delete", role: .destructive) { model.forget(p) }; Button("Edit") { editing = p }.tint(Theme.navy) }
                .contextMenu { Button("Edit", systemImage: "pencil") { editing = p } }
            }.osirisRow()
        }
        .listStyle(.plain).osirisList()
        .overlay { if model.places.isEmpty { ContentUnavailableView("No saved places", systemImage: "bookmark", description: Text("Hold a finger on the map to see what is there and save it. A home place is used for satellite passes.")) } }
        .navigationTitle("Saved").navigationBarTitleDisplayMode(.inline)
        .sheet(item: $editing) { PlaceEditor(place: $0) }
        .toolbar { ToolbarItem(placement: .topBarLeading) { Button("Save here", systemImage: "plus") { let v = model.view; editing = SavedPlace(name: "", lat: (v.north + v.south) / 2, lng: (v.east + v.west) / 2) }.accessibilityLabel("Save the middle of the map") } }
    }
}

private struct PlaceEditor: View {
    @State var place: SavedPlace
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    var body: some View {
        NavigationStack {
            Form {
                Group {
                    Section { TextField("Name", text: $place.name); LabeledContent("Position", value: place.point.spoken) }
                    Section { Toggle("Home, used for satellite passes", isOn: $place.home).tint(Theme.navy) }
                    Section {
                        Toggle("Tell me of earthquakes near it", isOn: $place.alerts).tint(Theme.navy)
                        if place.alerts { LabeledContent("Within \(Int(place.radiusKm)) km") { Slider(value: $place.radiusKm, in: 50...1000, step: 50).tint(Theme.muted).frame(width: 170).accessibilityLabel("Distance") } }
                    } footer: { Text("Checked while Osiris is open and whenever iOS lets it work in the background, so it can come late. It is not a warning system.") }
                }.listRowBackground(Theme.raised).listRowSeparatorTint(Theme.line)
            }
            .scrollContentBackground(.hidden).background(Theme.panel).navigationTitle("Place").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) { Button("Save") { if place.name.isEmpty { place.name = place.point.spoken }; model.save(place); dismiss() } }
            }
        }.presentationDetents([.medium, .large]).presentationBackground(Theme.panel)
    }
}
