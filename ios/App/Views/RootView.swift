import OsirisCore
import SwiftUI

struct RootView: View {
    @Environment(AppModel.self) private var model
    @Environment(Follower.self) private var follower

    var body: some View {
        @Bindable var model = model
        ZStack {
            MapSurface(map: model.map, engine: model.engine).ignoresSafeArea().accessibilityLabel("Map").accessibilityHint("Everything on it is also listed under Layers")
            VStack(spacing: 10) {
                SearchBar { model.panel = .search }
                if case .failed(let why) = model.engine.state { Banner(symbol: "exclamationmark.triangle", text: why) }
                if follower.current != nil { FollowBar() }
                Spacer()
                HStack { Spacer(); MapButton(symbol: "location", label: "Show where I am") { model.map.showMe() } }
                BottomBar()
            }
            .padding(.horizontal, 14).padding(.bottom, 4)
        }
        .background(Theme.ink)
        .onGeometryChange(for: EdgeInsets.self) { $0.safeAreaInsets } action: { model.map.room(top: $0.top + 66, bottom: $0.bottom + 76) }
        .sheet(item: $model.panel) { PanelView(panel: $0) }
        .onChange(of: model.panel) { model.closed() }
    }
}

private struct SearchBar: View {
    var open: () -> Void
    var body: some View {
        Button(action: open) {
            HStack(spacing: 10) {
                Image(systemName: "magnifyingglass").foregroundStyle(Theme.muted)
                Text("Flight, ship, place, IP, wallet").foregroundStyle(Theme.muted).lineLimit(1)
                Spacer()
            }
            .padding(.horizontal, 15).frame(height: 48).background(Theme.panel.opacity(0.94), in: .rect(cornerRadius: 14))
            .overlay { RoundedRectangle(cornerRadius: 14).strokeBorder(Theme.line, lineWidth: 0.5) }
        }
        .buttonStyle(.plain).accessibilityLabel("Search").accessibilityIdentifier("search")
    }
}

private struct Banner: View {
    var symbol: String, text: String
    var body: some View {
        Label(text, systemImage: symbol).font(.footnote).foregroundStyle(Theme.text).padding(.horizontal, 14).padding(.vertical, 10)
            .frame(maxWidth: .infinity, alignment: .leading).background(Theme.panel.opacity(0.94), in: .rect(cornerRadius: 12))
    }
}

private struct FollowBar: View {
    @Environment(AppModel.self) private var model
    @Environment(Follower.self) private var follower
    var body: some View {
        Button { model.openFollowed() } label: {
            HStack(spacing: 10) {
                PoiDot()
                VStack(alignment: .leading, spacing: 1) {
                    Text(follower.current?.title ?? "").font(.subheadline.weight(.semibold)).foregroundStyle(Theme.text).lineLimit(1)
                    if let n = follower.note ?? follower.state?.note { Text(n).font(.caption).foregroundStyle(Theme.muted).lineLimit(2) }
                }
                Spacer()
                if let s = follower.state, s.end > .now { Text(timerInterval: Date.now...max(s.end, .now + 1), countsDown: true).font(.subheadline.monospacedDigit()).foregroundStyle(Theme.text).frame(maxWidth: 80, alignment: .trailing) }
                Button { Task { await follower.stop() } } label: { Image(systemName: "xmark").font(.footnote.weight(.semibold)).foregroundStyle(Theme.muted).frame(width: 36, height: 36).contentShape(.rect) }.accessibilityLabel("Stop following")
            }
            .padding(.leading, 14).padding(.trailing, 6).padding(.vertical, 6).background(Theme.panel.opacity(0.94), in: .rect(cornerRadius: 14))
        }
        .buttonStyle(.plain)
    }
}

private struct MapButton: View {
    var symbol: String, label: String, action: () -> Void
    var body: some View {
        Button(action: action) { Image(systemName: symbol).font(.system(size: 17)).foregroundStyle(Theme.text).frame(width: 46, height: 46).background(Theme.panel.opacity(0.94), in: .circle).overlay { Circle().strokeBorder(Theme.line, lineWidth: 0.5) } }
            .buttonStyle(.plain).accessibilityLabel(label)
    }
}

private struct BottomBar: View {
    @Environment(AppModel.self) private var model
    var body: some View {
        HStack(spacing: 0) {
            item("square.3.layers.3d", "Layers", .layers)
            item("list.bullet.below.rectangle", "Feed", .feed)
            item("wrench.and.screwdriver", "Tools", .tools(nil))
            item("bookmark", "Saved", .saved)
        }
        .padding(.vertical, 6).background(Theme.panel.opacity(0.94), in: .rect(cornerRadius: 18))
        .overlay { RoundedRectangle(cornerRadius: 18).strokeBorder(Theme.line, lineWidth: 0.5) }
    }
    private func item(_ symbol: String, _ title: String, _ panel: Panel) -> some View {
        Button { model.panel = panel } label: {
            VStack(spacing: 4) { Image(systemName: symbol).font(.system(size: 18)).frame(height: 22); Text(title).font(.caption2.weight(.medium)) }
                .foregroundStyle(Theme.text).frame(maxWidth: .infinity, minHeight: 48).contentShape(.rect)
        }
        .buttonStyle(.plain).accessibilityIdentifier("bar.\(title.lowercased())")
    }
}

/// Every panel is the same sheet: its own navigation, half or full height, the map alive above it.
struct PanelView: View {
    var panel: Panel
    @Environment(AppModel.self) private var model
    @State private var path: [Route] = []
    @State private var detent: PresentationDetent
    /// One set of heights for every panel: a chosen height outside the set stops the app.
    private static let half = PresentationDetent.fraction(0.46)

    init(panel: Panel) {
        self.panel = panel
        let tall = switch panel { case .search, .tools, .saved: true; default: false }
        _detent = State(initialValue: tall ? .large : Self.half)
    }

    var body: some View {
        NavigationStack(path: $path) {
            Group {
                switch panel {
                case .search: SearchView()
                case .layers: LayersView()
                case .feed: FeedView()
                case .tools: ToolsView()
                case .saved: SavedView()
                case .thing: DetailView()
                case .spot(let p): SpotView(point: p)
                }
            }
            .navigationDestination(for: Route.self) { RouteView(route: $0) }
            .toolbar { ToolbarItem(placement: .topBarTrailing) { Button { model.panel = nil } label: { Image(systemName: "xmark").font(.footnote.weight(.semibold)) }.accessibilityLabel("Close").accessibilityIdentifier("close") } }
        }
        .onAppear {
            if case .tools(let r?) = panel { path = [r] }
        }
        .presentationDetents([Self.half, .large], selection: $detent)
        .presentationBackgroundInteraction(.enabled(upThrough: Self.half))
        .presentationBackground(Theme.panel).presentationDragIndicator(.visible).presentationContentInteraction(.scrolls)
        .preferredColorScheme(.dark).tint(Theme.text)
    }
}

struct RouteView: View {
    var route: Route
    var body: some View {
        switch route {
        case .tool(let id, let input): ToolView(id: id, given: input)
        case .forecasts: ForecastsView()
        case .forecast(let id): ForecastView(id: id)
        case .assistant: AssistantView()
        case .settings: SettingsView()
        case .credits: CreditsView()
        }
    }
}
