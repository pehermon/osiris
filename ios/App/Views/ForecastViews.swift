import OsirisCore
import SwiftUI

struct ForecastsView: View {
    @Environment(AppModel.self) private var model
    @Environment(Settings.self) private var settings
    @State private var question = ""
    @State private var depth = "quick"
    @State private var problem: String?
    @State private var starting = false
    var body: some View {
        List {
            Section {
                if settings.ai == nil { NeedsKey(what: "Forecasts") } else {
                    VStack(alignment: .leading, spacing: 12) {
                        TextField("Will … by …?", text: $question, axis: .vertical).lineLimit(2...5).padding(12).background(Theme.raised, in: .rect(cornerRadius: 12))
                        Picker("Depth", selection: $depth) { Text("Quick").tag("quick"); Text("Standard").tag("standard"); Text("Deep").tag("deep") }.pickerStyle(.segmented)
                        Button { start() } label: { if starting { ProgressView().controlSize(.small) } else { Text("Play it out") } }.buttonStyle(QuietButton()).disabled(question.count < 8 || starting)
                        PlainNote(symbol: "iphone", text: problem ?? "Runs on this phone with your model key, for a few minutes or more. Keep Osiris open while it works.")
                    }.padding(.vertical, 6)
                }
            }.osirisRow()
            if !model.forecasts.isEmpty {
                Section("Earlier") {
                    ForEach(model.forecasts) { f in
                        NavigationLink(value: Route.forecast(f.id)) { ThingRow(symbol: "point.topleft.down.to.point.bottomright.curvepath", title: f.question, note: f.status == .running ? f.step : f.answer ?? f.error ?? f.at.date.relative, value: f.percent.map { "\(Int($0.rounded()))%" }) }
                            .swipeActions { Button("Delete", role: .destructive) { model.removeForecast(f.id) } }
                    }
                }.osirisRow()
            }
        }
        .listStyle(.plain).osirisList().navigationTitle("Forecasts").navigationBarTitleDisplayMode(.inline)
        .task { await model.loadForecasts() }
    }
    private func start() {
        starting = true; problem = nil
        Task { do { _ = try await model.startForecast(question, depth: depth); question = "" } catch { problem = error.localizedDescription }; starting = false }
    }
}

struct ForecastView: View {
    var id: String
    @Environment(AppModel.self) private var model
    @Environment(Settings.self) private var settings
    @State private var ask = ""
    @State private var said: [(String, String)] = []
    @State private var asking = false
    private var f: Forecast? { model.forecasts.first { $0.id == id } }
    var body: some View {
        ScrollView {
            if let f {
                VStack(alignment: .leading, spacing: 20) {
                    Text(f.question).font(.title3.weight(.semibold)).foregroundStyle(Theme.text)
                    if f.status == .running {
                        VStack(alignment: .leading, spacing: 8) {
                            ProgressView(value: f.progress).tint(Theme.muted)
                            Text(f.step).font(.subheadline).foregroundStyle(Theme.muted)
                        }
                        Button("Stop") { model.cancelForecast(id) }.buttonStyle(QuietButton())
                    } else if let e = f.error { PlainNote(symbol: "exclamationmark.triangle", text: e) } else if f.status == .cancelled { PlainNote(text: "Stopped before it finished") }
                    if let p = f.percent {
                        HStack(alignment: .firstTextBaseline, spacing: 10) { Text("\(Int(p.rounded()))%").font(.system(size: 44, weight: .semibold)).foregroundStyle(Theme.text); Text(f.answer ?? "").font(.subheadline).foregroundStyle(Theme.muted) }
                    }
                    if let r = f.report { ReportBody(report: r) }
                    if f.status == .done {
                        PlainNote(text: "A simulation of how the actors might behave, not a promise.")
                        ForEach(Array(said.enumerated()), id: \.offset) { _, s in VStack(alignment: .leading, spacing: 6) { Text(s.0).font(.subheadline.weight(.semibold)); Text(s.1).font(.subheadline).textSelection(.enabled) }.foregroundStyle(Theme.text) }
                        if settings.ai != nil {
                            HStack { TextField("Ask about this forecast", text: $ask, axis: .vertical).lineLimit(1...4); Button { send() } label: { if asking { ProgressView().controlSize(.small) } else { Image(systemName: "arrow.up").fontWeight(.semibold) } }.disabled(ask.isEmpty || asking).frame(width: 36, height: 36).accessibilityLabel("Ask") }
                                .padding(.leading, 14).padding(.trailing, 6).padding(.vertical, 6).background(Theme.raised, in: .rect(cornerRadius: 12))
                        }
                    }
                }.padding(18)
            } else { ProgressView().padding(.top, 60).frame(maxWidth: .infinity) }
        }
        .background(Theme.panel).navigationTitle("Forecast").navigationBarTitleDisplayMode(.inline)
        .toolbar { if let r = f?.report { ToolbarItem(placement: .topBarTrailing) { ShareLink(item: r.plainText) } } }
        .task { if f == nil { await model.loadForecasts() } }
    }
    private func send() {
        guard let key = settings.ai else { return }
        let q = ask
        ask = ""; asking = true
        Task {
            let a: String
            do { a = try await model.engine.call("forecastAsk", ["id": id, "message": q, "key": key.arguments]) } catch { a = error.localizedDescription }
            said.append((q, a)); asking = false
        }
    }
}

struct NeedsKey: View {
    var what: String
    var body: some View {
        NavigationLink(value: Route.settings) { ThingRow(symbol: "key", title: "\(what) need your own model key", note: "Google Gemini and Groq have free ones. Add it in Settings.") }
    }
}
