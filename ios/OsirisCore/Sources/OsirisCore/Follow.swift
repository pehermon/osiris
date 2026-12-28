import Foundation

/// What the Dynamic Island follows: one flight to its landing, or a satellite to its next pass.
///
/// iOS lets nothing run while the app is closed, so everything shown there is
/// worked out beforehand as moments in time, and the system counts to them.
public struct FollowState: Codable, Hashable, Sendable {
    public enum Phase: String, Codable, Sendable { case ahead, now, over }

    /// The moment being counted down to, and when counting began.
    public var start: Date, end: Date
    /// Left and right of the island: airport codes, or where a pass rises and sets.
    public var from: String, to: String
    /// One line: "36,000 ft, 480 kn", or "Rises in the west, 67° high".
    public var note: String
    /// Once `end` has passed on screen, this is said instead of a countdown.
    public var after: String
    /// When the state was worked out.
    public var updated: Date
    public var visible: Bool

    public init(start: Date, end: Date, from: String, to: String, note: String, after: String, updated: Date, visible: Bool = false) {
        self.start = start; self.end = max(end, start.addingTimeInterval(1)); self.from = from; self.to = to
        self.note = note; self.after = after; self.updated = updated; self.visible = visible
    }
    public func phase(at now: Date = .now) -> Phase { now < end ? .ahead : .over }
    public func progress(at now: Date = .now) -> Double { min(1, max(0, now.timeIntervalSince(start) / end.timeIntervalSince(start))) }
}

/// What is followed, kept on the phone so it can be brought up to date in the background.
public enum Followed: Codable, Hashable, Sendable {
    case flight(hex: String, callsign: String, route: FlightRoute?)
    case pass(satellite: String, name: String, home: Point, homeName: String, passes: [Pass])

    public var title: String {
        switch self { case .flight(_, let callsign, _): callsign; case .pass(_, let name, _, _, _): name }
    }
    public var id: String {
        switch self { case .flight(let hex, _, _): "flight/\(hex)"; case .pass(let sat, _, _, _, _): "pass/\(sat)" }
    }
    /// The first pass that is not over yet.
    public func nextPass(at now: Date = .now) -> Pass? {
        guard case .pass(_, _, _, _, let passes) = self else { return nil }
        return passes.first { $0.end.date > now }
    }
}

public enum Follow {
    // MARK: Flights

    /// Minutes left: today's ground speed, then the last 200 km slower, the way airliners come in.
    public static func minutesLeft(km: Double, knots: Double?) -> Double {
        let cruise = max(300, knots ?? 0) * 1.852 / 60
        let slow = min(km, 200), fast = km - slow
        return fast * 1.03 / cruise + slow / min(cruise, 7.5) + 3
    }

    public static func state(route: FlightRoute, at place: Point, feet: Double?, knots: Double?, now: Date = .now) -> FollowState {
        let left = Geo.km(place, route.to.point)
        let minutes = minutesLeft(km: left, knots: knots)
        let end = now.addingTimeInterval(minutes * 60)
        // The bar starts where the flight would have left, so it shows how much of the trip is behind it.
        let share = min(0.98, max(0.01, 1 - left / max(route.km, left, 1)))
        let start = end.addingTimeInterval(-(minutes * 60) / (1 - share))
        var parts: [String] = []
        if let feet, feet > 500 { parts.append("\(Int((feet / 100).rounded()) * 100) ft") }
        if let knots { parts.append("\(Int((knots * 1.852).rounded())) km/h") }
        parts.append("\(Int(left.rounded())) km to go")
        return FollowState(start: start, end: end, from: route.from.code, to: route.to.code, note: parts.joined(separator: ", "), after: "Should be landing in \(route.to.city)", updated: now)
    }

    // MARK: Passes

    public static func state(pass: Pass, homeName: String, since: Date, now: Date = .now) -> FollowState {
        let up = pass.start.date <= now
        let height = "\(Int(pass.height.rounded()))° high"
        return up
            ? FollowState(start: pass.start.date, end: pass.end.date, from: pass.from, to: pass.to, note: "Overhead now, \(height)", after: "It has set in the \(pass.to)", updated: now, visible: pass.visible)
            : FollowState(start: since, end: pass.start.date, from: pass.from, to: pass.to, note: "Rises in the \(pass.from), \(height)" + (pass.visible ? ", visible" : ""), after: "Overhead now: look \(pass.from) to \(pass.to)", updated: now, visible: pass.visible)
    }

    /// The reminder before a pass, and what it says.
    public static func reminder(pass: Pass, name: String, minutes: Double = 5) -> (at: Date, title: String, body: String) {
        (pass.start.date.addingTimeInterval(-minutes * 60), "\(name) passes in \(Int(minutes)) minutes",
         "Look \(pass.from), it rises to \(Int(pass.height.rounded()))° and sets in the \(pass.to)." + (pass.visible ? " It should be visible to the eye if the sky is clear." : " It is not lit by the sun this time, so it will not be seen."))
    }

    // MARK: Asking about one aircraft without the engine, in the background

    public struct Fix: Hashable, Sendable {
        public var place: Point, feet: Double?, knots: Double?, onGround: Bool, seen: Date
        public init(place: Point, feet: Double?, knots: Double?, onGround: Bool, seen: Date) {
            self.place = place; self.feet = feet; self.knots = knots; self.onGround = onGround; self.seen = seen
        }
    }
    public static func fixURL(hex: String) -> URL { URL(string: "https://opendata.adsb.fi/api/v2/hex/\(hex)")! }
    public static func fix(from data: Data, now: Date = .now) throws -> Fix? {
        struct Answer: Decodable { var ac: [Craft]? }
        struct Craft: Decodable {
            var lat: Double?, lon: Double?, gs: Double?, seen_pos: Double?, alt_baro: Altitude?
            enum Altitude: Decodable {
                case feet(Double), ground
                init(from d: any Decoder) throws { let c = try d.singleValueContainer(); if let n = try? c.decode(Double.self) { self = .feet(n) } else { self = .ground } }
            }
        }
        guard let a = try JSONDecoder().decode(Answer.self, from: data).ac?.first, let lat = a.lat, let lng = a.lon else { return nil }
        var feet: Double?, ground = false
        switch a.alt_baro { case .feet(let f): feet = f; case .ground: ground = true; case nil: break }
        return Fix(place: Point(lat: lat, lng: lng), feet: feet, knots: a.gs, onGround: ground, seen: now.addingTimeInterval(-(a.seen_pos ?? 0)))
    }
}

public enum Geo {
    public static let earth = 6371.0088
    public static func km(_ a: Point, _ b: Point) -> Double {
        let r = Double.pi / 180
        let h = pow(sin((b.lat - a.lat) * r / 2), 2) + cos(a.lat * r) * cos(b.lat * r) * pow(sin((b.lng - a.lng) * r / 2), 2)
        return 2 * earth * asin(min(1, sqrt(h)))
    }
    /// A ring around a point, for areas on the map.
    public static func ring(_ c: Point, km: Double, points: Int = 72) -> [Point] {
        let r = Double.pi / 180, d = km / earth, a = c.lat * r
        return (0...points).map { i in
            let h = Double(i) / Double(points) * 2 * .pi
            let lat = asin(sin(a) * cos(d) + cos(a) * sin(d) * cos(h))
            let lng = c.lng * r + atan2(sin(h) * sin(d) * cos(a), cos(d) - sin(a) * sin(lat))
            return Point(lat: lat / r, lng: lng / r)
        }
    }
}
