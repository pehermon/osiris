import CoreLocation
import Observation
import OsirisCore
import SwiftUI

/// What is open over the map.
enum Panel: Identifiable, Hashable {
    case search, layers, feed, tools(Route?), saved, thing, spot(Point)
    var id: String {
        switch self {
        case .search: "search"; case .layers: "layers"; case .feed: "feed"; case .tools: "tools"; case .saved: "saved"
        case .thing: "thing"; case .spot(let p): "spot \(p.lat),\(p.lng)"
        }
    }
}
/// A screen reached from inside a panel.
enum Route: Hashable {
    case tool(String, String), forecasts, forecast(String), assistant, settings, credits
}

struct LayerStatus: Equatable { var shown = 0, total = 0, at: Date?, note: String?, failed = false }

@MainActor @Observable final class AppModel {
    let engine = Engine()
    let settings = Settings()
    let follower: Follower
    @ObservationIgnored let map = MapController()
    let catalogue: Catalogue

    private(set) var active: Set<String> { didSet { UserDefaults.standard.set(active.sorted(), forKey: "layers") } }
    private(set) var status: [String: LayerStatus] = [:]
    private(set) var view: MapView
    var panel: Panel?
    private(set) var places: [SavedPlace] { didSet { Store.save(places, "saved"); map.saved(places) } }
    private(set) var rainTime: Date?

    // The thing that is open.
    struct Pick: Hashable { var layer: String, id: String }
    private(set) var pick: Pick?
    private(set) var detail: Detail?
    private(set) var more: More?
    private(set) var loadingMore = false
    private(set) var pickError: String?

    // The assistant and forecasts, which go on while their screens are closed.
    struct Turn: Identifiable { let id = UUID(); var question: String, answer: AssistTurn?, error: String?, running: Bool }
    private(set) var turns: [Turn] = []
    private(set) var forecasts: [Forecast] = []

    @ObservationIgnored private var due: [String: Date] = [:]
    @ObservationIgnored private var busy: [String: Task<Void, Never>] = [:]
    @ObservationIgnored private var picking: Task<Void, Never>?
    @ObservationIgnored private var detailDue = Date.distantPast
    @ObservationIgnored private var followDue = Date.distantPast
    @ObservationIgnored var awake = true
    /// The height of the panel over the map, so that what is picked is not under it.
    @ObservationIgnored var covered: CGFloat = 390

    init(follower: Follower) {
        self.follower = follower
        let data = Bundle.main.url(forResource: "catalogue", withExtension: "json").flatMap { try? Data(contentsOf: $0) }
        guard let data, let c = try? Catalogue(data: data) else { fatalError("The app was built without its catalogue") }
        catalogue = c
        view = .world
        places = Store.load("saved") ?? []
        let known = Set(c.layers.map(\.key))
        active = (UserDefaults.standard.stringArray(forKey: "layers")).map { Set($0).intersection(known) } ?? Set(c.layers.filter { $0.on == true }.map(\.key))

        engine.configure(settings.environment)
        settings.changed = { [engine] in engine.configure($0) }
        engine.onEvent = { [weak self] in self?.heard($0) }
        map.onMove = { [weak self] in self?.moved($0) }
        map.onTap = { [weak self] layer, id, _ in self?.tapped(layer, id) }
        map.onTapNothing = { [weak self] in if self?.panel == .thing { self?.panel = nil } }
        map.onHold = { [weak self] p in self?.look(at: p) }
        map.saved(places)
        view = map.visible
        for l in c.layers where l.tiles == true && active.contains(l.key) { showTiles(l.key) }
    }

    func info(_ key: String) -> LayerInfo? { catalogue.layers.first { $0.key == key } }
    func tool(_ id: String) -> ToolInfo? { catalogue.tools.first { $0.id == id } }

    // MARK: Layers

    func toggle(_ key: String) { set(key, on: !active.contains(key)) }
    func set(_ key: String, on: Bool) {
        guard on != active.contains(key), let l = info(key) else { return }
        if on {
            active.insert(key); due[key] = .distantPast
            if l.tiles == true { showTiles(key) }
        } else {
            active.remove(key)
            busy.removeValue(forKey: key)?.cancel()
            status[key] = nil
            map.remove(key)
        }
    }
    private func moved(_ v: MapView) {
        view = v
        guard awake else { return }
        for l in catalogue.layers where active.contains(l.key) && l.shape == nil && l.tiles != true { due[l.key] = .distantPast }
    }

    /// Asks for whatever is due. Runs for as long as the app is open.
    func run() async {
        while !Task.isCancelled {
            if awake { tick() }
            try? await Task.sleep(for: .milliseconds(350))
        }
    }
    private func tick() {
        let now = Date.now
        for l in catalogue.layers where active.contains(l.key) && busy[l.key] == nil && (due[l.key] ?? .distantPast) <= now {
            if l.tiles == true { if l.key == "rain" { showTiles(l.key) }; due[l.key] = now + l.every; continue }
            if let least = l.minZoom, view.zoom < least {
                map.empty(l.key); status[l.key] = LayerStatus(note: "Zoom in to see them"); due[l.key] = .distantFuture; continue
            }
            // Close up, things that move are placed again every second.
            due[l.key] = now + (l.every <= 5 && view.zoom >= 9 && !ProcessInfo.processInfo.isLowPowerModeEnabled ? 1 : l.every)
            busy[l.key] = Task { await load(l); busy[l.key] = nil }
        }
        if let pick, detail != nil, now >= detailDue, let every = info(pick.layer)?.every, every <= 20 { detailDue = now + max(2, every); Task { await redraw(pick) } }
        if follower.current != nil, now >= followDue { followDue = now + 60; Task { await follower.refresh() } }
    }
    private func load(_ l: LayerInfo) async {
        do {
            let a: LayerAnswer = try await engine.call("layer", ["key": l.key, "view": view.arguments])
            guard active.contains(l.key) else { return }
            map.set(l.key, geojson: a.geojson, isShape: l.shape != nil)
            status[l.key] = LayerStatus(shown: a.shown, total: a.total, at: a.at > 0 ? a.at.date : nil, note: a.note)
        } catch is CancellationError {
        } catch {
            guard active.contains(l.key) else { return }
            var s = status[l.key] ?? LayerStatus()
            s.note = error.localizedDescription; s.failed = true
            status[l.key] = s
            due[l.key] = .now + 20
        }
    }
    private func showTiles(_ key: String) {
        switch key {
        case "imagery": map.set(key, tiles: .picture(url: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}", maxZoom: 18, size: 256, opacity: 1, credit: "Esri, Maxar, Earthstar Geographics"))
        case "clouds": map.set(key, tiles: .picture(url: "https://nowcoast.noaa.gov/geoserver/satellite/wms?SERVICE=WMS&VERSION=1.1.1&REQUEST=GetMap&LAYERS=global_longwave_imagery_mosaic&STYLES=&SRS=EPSG:3857&BBOX={bbox-epsg-3857}&WIDTH=256&HEIGHT=256&FORMAT=image/png&TRANSPARENT=true", maxZoom: 6, size: 256, opacity: 0.42, credit: "NOAA nowCOAST"))
        case "relief": map.set(key, tiles: .relief(url: "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"))
        case "rain":
            struct Rain: Decodable, Sendable { struct Frame: Decodable, Sendable { var time: Double, path: String }; var host: String, frames: [Frame] }
            Task {
                do {
                    let r: Rain = try await engine.request("/api/rain")
                    guard active.contains(key), let last = r.frames.last else { return }
                    map.set(key, tiles: .picture(url: "\(r.host)\(last.path)/256/{z}/{x}/{y}/2/1_1.png", maxZoom: 7, size: 256, opacity: 0.7, credit: "RainViewer"))
                    status[key] = LayerStatus(at: last.time.date)
                } catch { status[key] = LayerStatus(note: error.localizedDescription, failed: true); due[key] = .now + 30 }
            }
        default: break
        }
    }

    // MARK: One thing

    private func tapped(_ layer: String, _ id: String) {
        UISelectionFeedbackGenerator().selectionChanged()
        if layer == "saved" { if let p = places.first(where: { $0.id.uuidString == id }) { look(at: p.point) }; return }
        open(layer, id)
    }
    /// Opens a thing's card. From a list, the map goes there first.
    func open(_ layer: String, _ id: String, at p: Point? = nil, zoom: Double? = nil) {
        let new = Pick(layer: layer, id: id)
        if let p { map.fly(to: p, zoom: zoom, below: covered); map.select(p) }
        if pick != new { detail = nil; more = nil; map.track(nil) }
        pick = new; pickError = nil
        panel = .thing
        picking?.cancel()
        picking = Task { await fetch(new, moveTo: p == nil) }
    }
    private func fetch(_ p: Pick, moveTo: Bool) async {
        do {
            let d: Detail = try await engine.call("detail", ["layer": p.layer, "id": p.id])
            guard pick == p else { return }
            pickError = nil; detail = d; detailDue = .now + 3
            map.select(d.point, kind: active.contains(p.layer) ? nil : d.kind)
            if !moveTo { map.fly(to: d.point, zoom: view.zoom, below: covered) }
            guard d.follow != nil else { return }
            loadingMore = true
            var ask: [String: Any] = ["layer": p.layer, "id": p.id]
            if let h = home { ask["home"] = h.point.arguments }
            let m: More? = try? await engine.call("more", ask)
            guard pick == p else { return }
            loadingMore = false
            more = m
            map.track(m?.line)
        } catch is CancellationError {
        } catch { if pick == p { pickError = error.localizedDescription; loadingMore = false } }
    }
    private func redraw(_ p: Pick) async {
        guard let d: Detail = try? await engine.call("detail", ["layer": p.layer, "id": p.id]), pick == p else { return }
        detail = d
        map.select(d.point, kind: active.contains(p.layer) ? nil : d.kind)
    }
    /// Clears the picked thing once its card is gone.
    func closed() {
        guard panel != .thing else { return }
        picking?.cancel()
        pick = nil; detail = nil; more = nil; loadingMore = false
        map.track(nil)
        if case .spot(let p) = panel { map.select(p) } else { map.select(nil) }
    }
    func look(at p: Point) { panel = .spot(p); map.select(p); map.fly(to: p, zoom: view.zoom, below: covered) }
    func go(to p: Point, zoom: Double? = nil) { panel = nil; map.fly(to: p, zoom: zoom); map.marks([Mark(lat: p.lat, lng: p.lng, label: "")], area: nil) }
    func clearMarks() { map.marks([], area: nil) }

    // MARK: Places

    var home: (point: Point, name: String)? {
        if let h = places.first(where: \.home) { return (h.point, h.name) }
        guard let p = map.here ?? Locator.shared.last else { return nil }
        return (point: p, name: "you")
    }
    func isSaved(_ p: Point) -> SavedPlace? { places.first { Geo.km($0.point, p) < 0.05 } }
    func save(_ p: SavedPlace) {
        if let i = places.firstIndex(where: { $0.id == p.id }) { places[i] = p } else { places.append(p) }
        if p.home { for i in places.indices where places[i].id != p.id { places[i].home = false } }
        if p.alerts { Task { _ = await Notices.allowed() } }
    }
    func forget(_ p: SavedPlace) { places.removeAll { $0.id == p.id } }

    // MARK: Following

    func follow() async throws {
        guard let d = detail, let pick else { return }
        if d.follow == .flight {
            let fresh: FollowedFlight = try await engine.call("flight", ["hex": d.id])
            let fix = try? await Follow.fix(from: URLSession.shared.data(from: Follow.fixURL(hex: d.id)).0)
            try await follower.follow(.flight(hex: d.id, callsign: d.title, route: fresh.route ?? more?.route), place: fresh.detail.point, feet: fix?.feet, knots: fix?.knots)
        } else {
            var place = home
            if place == nil, let p = try await Locator.shared.ask() { place = (point: p, name: "you") }
            guard let place else { throw EngineFailure("Save a home place, or let Osiris see where you are, so passes can be worked out") }
            var ask = place.point.arguments
            ask["id"] = pick.id
            let list: PassList = try await engine.call("passes", ask)
            try await follower.follow(.pass(satellite: pick.id, name: d.title, home: place.point, homeName: place.name, passes: list.passes))
        }
        followDue = .now + 60
    }
    func isFollowed(_ d: Detail) -> Bool { follower.current?.id == (d.follow == .flight ? "flight/\(d.id)" : "pass/\(d.id)") }
    /// Opens what the Dynamic Island shows.
    func openFollowed() {
        switch follower.current {
        case .flight(let hex, _, _): open("flights", hex)
        case .pass(let sat, _, _, _, _): open("sat_science", sat)
        case nil: break
        }
    }

    // MARK: Forecasts and the assistant

    func loadForecasts() async { if let f: [Forecast] = try? await engine.call("forecasts") { forecasts = f.sorted { $0.at > $1.at } } }
    func startForecast(_ question: String, depth: String) async throws -> String {
        guard let key = settings.ai else { throw EngineFailure("Add your model key in Settings first") }
        let f: Forecast = try await engine.call("forecastStart", ["question": question, "depth": depth, "key": key.arguments])
        keep(f)
        return f.id
    }
    func removeForecast(_ id: String) {
        forecasts.removeAll { $0.id == id }
        Task { let _: Nothing? = try? await engine.call("forecastRemove", ["id": id]) }
    }
    func cancelForecast(_ id: String) { Task { let _: Nothing? = try? await engine.call("forecastCancel", ["id": id]) } }
    private func keep(_ f: Forecast) {
        if let i = forecasts.firstIndex(where: { $0.id == f.id }) { forecasts[i] = f } else { forecasts.insert(f, at: 0) }
        // The simulation runs on the phone, so the phone must not go to sleep under it.
        UIApplication.shared.isIdleTimerDisabled = forecasts.contains { $0.status == .running }
    }

    func ask(_ text: String) {
        guard let key = settings.ai, turns.last?.running != true else { return }
        turns.append(Turn(question: text, answer: nil, error: nil, running: true))
        let i = turns.count - 1
        Task {
            do {
                let a: AssistTurn = try await engine.call("assist", ["text": text, "key": key.arguments, "view": view.arguments, "layers": active.sorted()])
                guard turns.indices.contains(i) else { return }
                turns[i].answer = a; turns[i].error = a.error
            } catch { if turns.indices.contains(i) { turns[i].error = error.localizedDescription } }
            if turns.indices.contains(i) { turns[i].running = false }
        }
    }
    func stopAsking() { Task { let _: Nothing? = try? await engine.call("assistStop") } }
    func clearTurns() { turns = []; map.marks([], area: nil); Task { let _: Nothing? = try? await engine.call("assistClear") } }

    private func heard(_ e: EngineEvent) {
        switch e {
        case .layer(let key): if active.contains(key) { due[key] = .distantPast }
        case .fly(let p, let zoom): map.fly(to: p, zoom: zoom, below: covered)
        case .layers(let on, let off): on.forEach { set($0, on: true) }; off.forEach { set($0, on: false) }
        case .mark(let points, let area):
            map.marks(points, area: area)
            if points.count > 1 { map.fit(points.map { Point(lat: $0.lat, lng: $0.lng) }, below: covered) }
        case .forecast(let f): keep(f)
        case .assist(let t): if turns.last?.running == true { turns[turns.count - 1].answer = t }
        case .open, .other: break
        }
    }

    /// Links from the Dynamic Island and from notifications.
    func open(_ url: URL) { if url.scheme == "osiris", url.host() == "follow" { openFollowed() } }
}

extension MapView { var arguments: [String: Any] { ["west": west, "south": south, "east": east, "north": north, "zoom": zoom] } }
extension Point { var arguments: [String: Any] { ["lat": lat, "lng": lng] } }

/// Asks once where the phone is, only when something needs it.
@MainActor final class Locator: NSObject, @preconcurrency CLLocationManagerDelegate {
    static let shared = Locator()
    private let manager = CLLocationManager()
    private var waiting: [CheckedContinuation<Point?, Never>] = []
    private(set) var last: Point?

    override init() { super.init(); manager.delegate = self; manager.desiredAccuracy = kCLLocationAccuracyKilometer }
    func ask() async throws -> Point? {
        switch manager.authorizationStatus {
        case .denied, .restricted: return nil
        case .notDetermined: manager.requestWhenInUseAuthorization()
        default: manager.requestLocation()
        }
        return await withCheckedContinuation { waiting.append($0) }
    }
    private func done(_ p: Point?) { if let p { last = p }; waiting.forEach { $0.resume(returning: p) }; waiting = [] }
    func locationManagerDidChangeAuthorization(_ m: CLLocationManager) {
        guard !waiting.isEmpty else { return }
        switch m.authorizationStatus {
        case .authorizedAlways, .authorizedWhenInUse: m.requestLocation()
        case .notDetermined: break
        default: done(nil)
        }
    }
    func locationManager(_ m: CLLocationManager, didUpdateLocations l: [CLLocation]) { done(l.last.map { Point($0.coordinate) }) }
    func locationManager(_ m: CLLocationManager, didFailWithError error: any Error) { done(nil) }
}
