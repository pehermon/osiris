import Foundation

/// What the engine answers with. The shapes are defined in ios/engine/src/app/kit.ts.

public struct Point: Codable, Hashable, Sendable {
    public var lat: Double, lng: Double
    public init(lat: Double, lng: Double) { self.lat = lat; self.lng = lng }
}

/// The part of the map on screen.
public struct MapView: Codable, Hashable, Sendable {
    public var west: Double, south: Double, east: Double, north: Double, zoom: Double
    public init(west: Double, south: Double, east: Double, north: Double, zoom: Double) {
        self.west = west; self.south = south; self.east = east; self.north = north; self.zoom = zoom
    }
    public static let world = MapView(west: -180, south: -70, east: 180, north: 80, zoom: 1)
}

/// Milliseconds since 1970, the way the engine writes a moment.
public typealias Millis = Double
public extension Millis { var date: Date { Date(timeIntervalSince1970: self / 1000) } }
public extension Date { var millis: Millis { timeIntervalSince1970 * 1000 } }

public struct Item: Codable, Identifiable, Hashable, Sendable {
    public var id: String, title: String, note: String, kind: String
    public var lat: Double, lng: Double
    public var heading: Double?, poi: Bool?, time: Millis?
    public var point: Point { Point(lat: lat, lng: lng) }
}

public struct Fact: Codable, Hashable, Sendable {
    public var label: String, value: String
    public init(label: String, value: String) { self.label = label; self.value = value }
}
public struct WebLink: Codable, Hashable, Sendable { public var label: String, url: String }

public struct CameraFeed: Codable, Hashable, Sendable {
    public enum Kind: String, Codable, Sendable { case jpg, hls, mjpeg, mp4, iframe }
    public var type: Kind
    public var still: String?, stream: String?, page: String?
}

public enum FollowKind: String, Codable, Sendable { case flight, pass }

public struct Detail: Codable, Identifiable, Hashable, Sendable {
    public var id: String, layer: String, title: String, note: String, kind: String
    public var lat: Double, lng: Double
    public var heading: Double?, poi: Bool?, time: Millis?
    public var facts: [Fact], links: [WebLink]
    public var text: String?, image: String?
    public var camera: CameraFeed?
    public var follow: FollowKind?
    public var point: Point { Point(lat: lat, lng: lng) }
}

public struct Airport: Codable, Hashable, Sendable {
    public var code: String, city: String, name: String, lat: Double, lng: Double
    public var point: Point { Point(lat: lat, lng: lng) }
    public init(code: String, city: String, name: String, lat: Double, lng: Double) {
        self.code = code; self.city = city; self.name = name; self.lat = lat; self.lng = lng
    }
}
public struct FlightRoute: Codable, Hashable, Sendable {
    public var from: Airport, to: Airport
    public var lands: Millis
    /// Whole route and what is left of it, km.
    public var km: Double, left: Double
    public var done: Double
}

/// One pass of a satellite over a place.
public struct Pass: Codable, Hashable, Identifiable, Sendable {
    public var start: Millis, peak: Millis, end: Millis
    public var height: Double
    public var from: String, to: String
    public var visible: Bool
    public var id: Millis { start }
}
public struct PassList: Codable, Hashable, Sendable { public var id: String, name: String, passes: [Pass] }

/// What takes a moment longer to find out about a thing.
public struct More: Codable, Hashable, Sendable {
    public var facts: [Fact]
    /// GeoJSON: where it has been and where it is going.
    public var line: String?
    public var route: FlightRoute?
    public var passes: [Pass]?
}
public struct FollowedFlight: Codable, Hashable, Sendable { public var detail: Detail, route: FlightRoute? }

public struct LayerAnswer: Codable, Hashable, Sendable {
    public var key: String, geojson: String
    public var shown: Int, total: Int
    public var at: Millis
    public var note: String?
}

public struct Story: Codable, Identifiable, Hashable, Sendable {
    public var id: String, layer: String, title: String, source: String
    public var time: Millis
    public var place: String?, url: String?, kind: String
    public var lat: Double?, lng: Double?
    public var poi: Bool?
    public var point: Point? { lat.flatMap { a in lng.map { Point(lat: a, lng: $0) } } }
}
public struct Feed: Codable, Hashable, Sendable { public var stories: [Story], at: Millis, note: String? }

public struct Hit: Codable, Hashable, Identifiable, Sendable {
    public var title: String, note: String, lat: Double, lng: Double
    public var zoom: Double?
    /// The layer and the thing in it; a hit without them is a place.
    public var layer: String?, thing: String?
    public var kind: String
    public var id: String { "\(layer ?? "place")/\(thing ?? title)/\(lat),\(lng)" }
    public var point: Point { Point(lat: lat, lng: lng) }
    enum CodingKeys: String, CodingKey { case title, note, lat, lng, zoom, layer, thing = "id", kind }
}

// MARK: Reports

public enum Tone: String, Codable, Sendable { case good, warn, bad }
public struct ToolCall: Codable, Hashable, Sendable {
    public var id: String, input: String
    public init(id: String, input: String) { self.id = id; self.input = input }
}
public struct ReportRow: Codable, Hashable, Sendable {
    public var label: String
    public var value: String?, note: String?, tone: Tone?, url: String?
    public var lat: Double?, lng: Double?
    public var tool: ToolCall?
    public var point: Point? { lat.flatMap { a in lng.map { Point(lat: a, lng: $0) } } }
}
public struct Chart: Codable, Hashable, Sendable { public var points: [Double], from: String, to: String }
public struct ReportSection: Codable, Hashable, Sendable {
    public var title: String?, text: String?
    public var rows: [ReportRow]
    public var chart: Chart?
}
public struct Report: Codable, Hashable, Sendable {
    public var title: String
    public var summary: String?, source: String?
    public var sections: [ReportSection]
    public var at: Millis

    /// The whole report as text, to copy or share.
    public var plainText: String {
        var out = [title]
        if let summary, !summary.isEmpty { out.append(summary) }
        for s in sections {
            out.append("")
            if let t = s.title { out.append(t.uppercased()) }
            if let t = s.text { out.append(t) }
            for r in s.rows {
                let head = [r.label, r.value ?? ""].filter { !$0.isEmpty }.joined(separator: ": ")
                out.append(head + ((r.note ?? "").isEmpty ? "" : " (\(r.note!))"))
            }
        }
        if let source { out += ["", "Source: \(source)"] }
        return out.joined(separator: "\n")
    }
}

// MARK: Forecasts and the assistant

public struct ModelKey: Codable, Hashable, Sendable {
    public var provider: String, key: String, model: String?
    public init(provider: String, key: String, model: String? = nil) { self.provider = provider; self.key = key; self.model = model }
}
public struct ModelList: Codable, Sendable { public var models: [String], chosen: String }
public struct Forecast: Codable, Identifiable, Hashable, Sendable {
    public enum Status: String, Codable, Sendable { case running, done, failed, cancelled }
    public var id: String, question: String, status: Status, step: String
    public var progress: Double
    public var answer: String?, percent: Double?, report: Report?, error: String?
    public var at: Millis
}
public struct AssistAct: Codable, Hashable, Sendable { public var tool: String, note: String, ok: Bool? }
public struct AssistCard: Codable, Hashable, Sendable {
    public struct Line: Codable, Hashable, Sendable {
        public var label: String
        public var detail: String?, value: String?, tone: String?, url: String?
        public var lat: Double?, lng: Double?
        public var point: Point? { lat.flatMap { a in lng.map { Point(lat: a, lng: $0) } } }
    }
    public var kind: String, title: String, subtitle: String?, items: [Line], runId: String?
}
public struct AssistTurn: Codable, Hashable, Sendable {
    public var says: [String], acts: [AssistAct], cards: [AssistCard], error: String?
}

// MARK: What the engine says without being asked

public struct Mark: Codable, Hashable, Sendable {
    public var lat: Double, lng: Double, label: String
    public init(lat: Double, lng: Double, label: String) { self.lat = lat; self.lng = lng; self.label = label }
}
public struct Area: Codable, Hashable, Sendable { public var lat: Double, lng: Double, radiusKm: Double, label: String }
public enum EngineEvent: Decodable, Sendable {
    case layer(String)
    case fly(Point, zoom: Double?)
    case layers(on: [String], off: [String])
    case mark([Mark], Area?)
    case open(String, id: String?)
    case forecast(Forecast)
    case assist(AssistTurn)
    case other

    enum Keys: String, CodingKey { case type, key, lat, lng, zoom, on, off, points, area, panel, id, forecast, turn }
    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        switch try c.decode(String.self, forKey: .type) {
        case "layer": self = .layer(try c.decode(String.self, forKey: .key))
        case "fly": self = .fly(Point(lat: try c.decode(Double.self, forKey: .lat), lng: try c.decode(Double.self, forKey: .lng)), zoom: try c.decodeIfPresent(Double.self, forKey: .zoom))
        case "layers": self = .layers(on: try c.decode([String].self, forKey: .on), off: try c.decode([String].self, forKey: .off))
        case "mark": self = .mark(try c.decode([Mark].self, forKey: .points), try c.decodeIfPresent(Area.self, forKey: .area))
        case "open": self = .open(try c.decode(String.self, forKey: .panel), id: try c.decodeIfPresent(String.self, forKey: .id))
        case "forecast": self = .forecast(try c.decode(Forecast.self, forKey: .forecast))
        case "assist": self = .assist(try c.decode(AssistTurn.self, forKey: .turn))
        default: self = .other
        }
    }
}

public struct EngineFailure: LocalizedError, Hashable, Sendable {
    public var message: String
    public init(_ message: String) { self.message = message }
    public var errorDescription: String? { message }
}
/// `{ "ok": … }` or `{ "error": … }`.
public struct EngineReply<Value: Decodable>: Decodable {
    public var value: Value
    enum Keys: String, CodingKey { case ok, error }
    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        if let message = try c.decodeIfPresent(String.self, forKey: .error) { throw EngineFailure(message) }
        value = try c.decode(Value.self, forKey: .ok)
    }
}
/// For calls whose answer does not matter.
public struct Nothing: Decodable, Sendable { public init(from decoder: any Decoder) throws {} }

// MARK: The catalogue

public struct LayerInfo: Codable, Identifiable, Hashable, Sendable {
    public var key: String, title: String, note: String, group: String, symbol: String
    public var every: Double
    public var minZoom: Double?, shape: String?, tiles: Bool?, needs: String?, on: Bool?
    public var id: String { key }
}
public struct ToolInfo: Codable, Identifiable, Hashable, Sendable {
    public var id: String, title: String, note: String, group: String, symbol: String
    public var ask: String?, keyboard: String?, person: Bool?
}
public struct ProviderInfo: Codable, Identifiable, Hashable, Sendable {
    public var id: String, name: String, keyUrl: String, keyHint: String, defaultModel: String
    public var suggested: [String]
}
public struct Catalogue: Codable, Sendable {
    public var layers: [LayerInfo], tools: [ToolInfo], providers: [ProviderInfo]
    public init(data: Data) throws { self = try JSONDecoder().decode(Catalogue.self, from: data) }
    public static func groups<T>(_ all: [T], by group: (T) -> String) -> [(name: String, items: [T])] {
        var out: [(name: String, items: [T])] = []
        for x in all {
            let g = group(x)
            if let i = out.firstIndex(where: { $0.name == g }) { out[i].items.append(x) } else { out.append((g, [x])) }
        }
        return out
    }
}
