import Foundation

/// A place the reader keeps, and what to say when something happens near it.
public struct SavedPlace: Codable, Identifiable, Hashable, Sendable {
    public var id: UUID
    public var name: String, lat: Double, lng: Double
    public var radiusKm: Double
    public var alerts: Bool
    /// Passes are counted for this one.
    public var home: Bool
    public init(id: UUID = UUID(), name: String, lat: Double, lng: Double, radiusKm: Double = 200, alerts: Bool = true, home: Bool = false) {
        self.id = id; self.name = name; self.lat = lat; self.lng = lng; self.radiusKm = radiusKm; self.alerts = alerts; self.home = home
    }
    public var point: Point { Point(lat: lat, lng: lng) }
}

/// What to look at near saved places when iOS wakes the app in the background.
public enum Watch {
    public struct Quake: Hashable, Sendable {
        public var id: String, magnitude: Double, place: String, point: Point, time: Date
        public init(id: String, magnitude: Double, place: String, point: Point, time: Date) {
            self.id = id; self.magnitude = magnitude; self.place = place; self.point = point; self.time = time
        }
    }
    public static let url = URL(string: "https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_day.geojson")!
    public static func quakes(from data: Data) throws -> [Quake] {
        struct Answer: Decodable { var features: [Feature] }
        struct Feature: Decodable {
            struct Props: Decodable { var mag: Double?, place: String?, time: Double? }
            struct Shape: Decodable { var coordinates: [Double] }
            var id: String, properties: Props, geometry: Shape
        }
        return try JSONDecoder().decode(Answer.self, from: data).features.compactMap { f in
            guard let m = f.properties.mag, let t = f.properties.time, f.geometry.coordinates.count >= 2 else { return nil }
            return Quake(id: f.id, magnitude: m, place: f.properties.place ?? "", point: Point(lat: f.geometry.coordinates[1], lng: f.geometry.coordinates[0]), time: t.date)
        }
    }
    /// The quakes worth a notification: near a place that wants them, strong enough to be felt there, and not told before.
    public static func news(_ quakes: [Quake], places: [SavedPlace], told: Set<String>, since: Date) -> [(quake: Quake, place: SavedPlace, km: Double)] {
        quakes.filter { !told.contains($0.id) && $0.time > since }.compactMap { q in
            places.filter(\.alerts).map { (quake: q, place: $0, km: Geo.km(q.point, $0.point)) }
                .filter { $0.km <= $0.place.radiusKm && (q.magnitude >= 4 || (q.magnitude >= 3 && $0.km < 50)) }
                .min { $0.km < $1.km }
        }
    }
}
