import OsirisCore
import SwiftUI

struct ToolsView: View {
    @Environment(AppModel.self) private var model
    var body: some View {
        List {
            Section {
                NavigationLink(value: Route.assistant) { ThingRow(symbol: "sparkles", title: "Assistant", note: "Ask about the map in words; it moves it for you") }.accessibilityIdentifier("tool.assistant")
                NavigationLink(value: Route.forecasts) { ThingRow(symbol: "point.topleft.down.to.point.bottomright.curvepath", title: "Forecasts", note: "Play out a question about the future") }.accessibilityIdentifier("tool.forecasts")
            }.osirisRow()
            ForEach(Catalogue.groups(model.catalogue.tools, by: \.group), id: \.name) { g in
                Section(g.name) {
                    ForEach(g.items) { t in NavigationLink(value: Route.tool(t.id, "")) { ThingRow(symbol: t.symbol, title: t.title, note: t.note) }.accessibilityIdentifier("tool.\(t.id)") }
                }.osirisRow()
            }
        }
        .listStyle(.plain).osirisList()
        .navigationTitle("Tools").navigationBarTitleDisplayMode(.inline)
        .toolbar { ToolbarItem(placement: .topBarLeading) { NavigationLink(value: Route.settings) { Image(systemName: "gearshape") }.accessibilityLabel("Settings").accessibilityIdentifier("settings") } }
    }
}

/// One tool: a field if it needs one, and its answer.
struct ToolView: View {
    var id: String, given: String
    @Environment(AppModel.self) private var model
    @State private var text = ""
    @State private var report: Report?
    @State private var error: String?
    @State private var job: Task<Void, Never>?
    @State private var range = "1M"
    @AppStorage("peopleNote") private var told = false
    @FocusState private var typing: Bool
    private var tool: ToolInfo? { model.tool(id) }
    private static let ranges = ["24H", "1W", "1M", "6M", "1Y"]

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                if let ask = tool?.ask {
                    HStack(spacing: 10) {
                        TextField(ask, text: $text).focused($typing).keyboardType(keyboard).autocorrectionDisabled().textInputAutocapitalization(.never).submitLabel(.search).onSubmit { run() }.accessibilityIdentifier("tool.field")
                        Button { run() } label: { if job != nil { ProgressView().controlSize(.small) } else { Image(systemName: "arrow.right").fontWeight(.semibold) } }.disabled(text.trimmingCharacters(in: .whitespaces).isEmpty || job != nil).frame(width: 36, height: 36).accessibilityLabel("Look up")
                    }.padding(.leading, 14).padding(.trailing, 6).frame(height: 48).background(Theme.raised, in: .rect(cornerRadius: 12))
                    if tool?.person == true, !told { PlainNote(symbol: "person.badge.shield.checkmark", text: "This looks up public information about a real person. Use it for yourself, or where you have a good reason to.") }
                    if report == nil, error == nil, job == nil, let n = tool?.note { PlainNote(text: n) }
                }
                if id == "chart" {
                    Picker("Range", selection: $range) { ForEach(Self.ranges, id: \.self) { Text($0) } }.pickerStyle(.segmented).onChange(of: range) { run() }
                }
                if let error { PlainNote(symbol: "exclamationmark.triangle", text: error); Button("Try again") { run() }.buttonStyle(QuietButton()) }
                if let report { ReportBody(report: report) } else if job != nil, tool?.ask == nil { ProgressView().frame(maxWidth: .infinity).padding(.top, 60) }
            }.padding(18)
        }
        .scrollDismissesKeyboard(.interactively).background(Theme.panel)
        .navigationTitle(tool?.title ?? report?.title ?? "").navigationBarTitleDisplayMode(.inline)
        .toolbar { if let report { ToolbarItem(placement: .topBarTrailing) { ShareLink(item: report.plainText) } } }
        .refreshable { if tool?.ask == nil { run(); await job?.value } }
        .onAppear {
            guard report == nil, job == nil else { return }
            if id == "chart" { let p = given.split(separator: "|").map(String.init); text = p.first ?? given; if p.count > 1, Self.ranges.contains(p[1]) { range = p[1] }; run(); return }
            text = given
            if tool?.ask == nil || !given.isEmpty { run() } else { typing = true }
        }
        .onDisappear { job?.cancel(); job = nil; if tool?.person == true { told = true } }
    }
    private var keyboard: UIKeyboardType { switch tool?.keyboard { case "url": .URL; case "email": .emailAddress; case "phone": .phonePad; default: .default } }
    private func run() {
        typing = false; error = nil
        job?.cancel()
        let input = id == "chart" ? "\(text)|\(range)" : text.trimmingCharacters(in: .whitespacesAndNewlines)
        job = Task {
            do {
                let r: Report = try await model.engine.call("tool", ["id": id, "input": input])
                guard !Task.isCancelled else { return }
                report = r
            } catch is CancellationError { return } catch { if Task.isCancelled { return }; self.error = error.localizedDescription }
            job = nil
        }
    }
}
