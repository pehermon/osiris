import OsirisCore
import SwiftUI

struct SettingsView: View {
    @Environment(AppModel.self) private var model
    @Environment(Settings.self) private var settings
    @State private var models: [String] = []
    @State private var check: String?
    @State private var checking = false
    @State private var draft = ""

    var body: some View {
        @Bindable var settings = settings
        let p = model.catalogue.providers.first { $0.id == settings.provider }
        Form {
            Group {
                Section {
                    Picker("Provider", selection: $settings.provider) { ForEach(model.catalogue.providers) { Text($0.name).tag($0.id) } }
                    SecureField(p.map { "Key, \($0.keyHint)" } ?? "Key", text: $draft).onSubmit(verify)
                    if let u = p.flatMap({ URL(string: $0.keyUrl) }) { Link("Get a key", destination: u) }
                    Picker("Model", selection: $settings.model) {
                        Text("Default, \(p?.defaultModel ?? "")").tag("")
                        ForEach(choices(p), id: \.self) { Text($0).tag($0) }
                    }
                    Button { verify() } label: { HStack { Text("Save and check the key"); Spacer(); if checking { ProgressView().controlSize(.small) } } }.disabled(checking)
                    if let check { PlainNote(text: check) }
                } header: { Text("Forecasts and assistant") } footer: { Text("Your own key, kept in this phone’s keychain and sent only to the provider. Forecasts make many calls, so watch your usage.") }

                Section {
                    ForEach(Settings.keys) { KeyRow(key: $0) }
                } header: { Text("Optional data keys") } footer: { Text("Everything else works without a key.") }

                Section {
                    NavigationLink("Sources and licenses", value: Route.credits)
                    LabeledContent("Version", value: Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "")
                }
            }.listRowBackground(Theme.raised).listRowSeparatorTint(Theme.line)
        }
        .foregroundStyle(Theme.text).scrollContentBackground(.hidden).background(Theme.panel)
        .navigationTitle("Settings").navigationBarTitleDisplayMode(.inline)
        .onAppear { draft = settings.modelKey(for: settings.provider) }
        .onChange(of: settings.provider) { draft = settings.modelKey(for: settings.provider); models = []; check = nil }
    }
    private func choices(_ p: ProviderInfo?) -> [String] {
        var all = models.isEmpty ? p?.suggested ?? [] : models
        if !settings.model.isEmpty, !all.contains(settings.model) { all.insert(settings.model, at: 0) }
        return all
    }
    private func verify() {
        settings.setModelKey(draft)
        guard let key = settings.ai else { check = "Key removed"; return }
        checking = true; check = nil
        Task {
            do { let m: ModelList = try await model.engine.call("models", key.arguments); models = m.models; check = "The key works" } catch { check = error.localizedDescription }
            checking = false
        }
    }
}

private struct KeyRow: View {
    var key: Settings.Key
    @Environment(Settings.self) private var settings
    @State private var draft = ""
    var body: some View {
        DisclosureGroup {
            SecureField("Paste the key", text: $draft).onSubmit { settings.set(key.id, draft) }
            HStack {
                Button("Save") { settings.set(key.id, draft) }.buttonStyle(.borderless)
                Spacer()
                if let u = URL(string: key.url) { Link("Get one", destination: u) }
            }
            if !key.hint.isEmpty { Text(key.hint).font(.footnote).foregroundStyle(Theme.muted) }
        } label: {
            VStack(alignment: .leading, spacing: 2) { Text(key.title); Text((settings.values[key.id] ?? "").isEmpty ? key.unlocks : "Saved").font(.footnote).foregroundStyle(Theme.muted) }
        }
        .tint(Theme.muted).onAppear { draft = settings.values[key.id] ?? "" }
    }
}

struct CreditsView: View {
    @Environment(AppModel.self) private var model
    private static let sources: [(String, String)] = [
        ("Osiris", "The web app this one is built from, by simplifaisoul. MIT License."),
        ("Maps", "OpenFreeMap, OpenMapTiles, OpenStreetMap contributors, CARTO. Drawn with MapLibre Native."),
        ("Aircraft", "[adsb.fi](https://adsb.fi), [OpenSky Network](https://opensky-network.org), [adsbdb](https://www.adsbdb.com)"),
        ("Ships", "aisstream.io"),
        ("Satellites", "CelesTrak"),
        ("Hazards", "USGS, SSN México, NASA FIRMS and EONET, GDACS, NOAA, national weather services"),
        ("Conflict and news", "DeepState, GDELT, the publishers named beside each report"),
        ("Weather", "RainViewer, NOAA nowCOAST, NOAA GFS"),
        ("Internet", "abuse.ch, CISA, NVD, Shodan InternetDB, Cloudflare Radar, crt.sh"),
        ("Money", "Yahoo Finance, CoinGecko, Polymarket, OpenSanctions, Blockstream, Blockscout"),
        ("Terrain and imagery", "Mapzen terrain tiles, Esri World Imagery"),
    ]
    var body: some View {
        List {
            Section { ForEach(Self.sources, id: \.0) { s in VStack(alignment: .leading, spacing: 3) { Text(s.0).foregroundStyle(Theme.text); Text(LocalizedStringKey(s.1)).font(.footnote).foregroundStyle(Theme.muted) } } }.osirisRow()
            Section("Licenses") { Text(licenses).font(.caption2.monospaced()).foregroundStyle(Theme.muted).textSelection(.enabled) }.osirisRow()
            Section("For troubleshooting") {
                ShareLink("Share the engine’s log", item: model.engine.log.joined(separator: "\n").isEmpty ? "Nothing logged" : model.engine.log.joined(separator: "\n"))
            }.osirisRow()
        }.listStyle(.plain).osirisList().navigationTitle("Sources and licenses").navigationBarTitleDisplayMode(.inline)
    }
    private var licenses: String { Bundle.main.url(forResource: "Licenses", withExtension: "txt").flatMap { try? String(contentsOf: $0, encoding: .utf8) } ?? "" }
}
