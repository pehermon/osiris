import Foundation
import Testing
@testable import OsirisCore

/// Answers recorded from the engine's own test run, so the two sides cannot drift apart.
struct Recorded {
    static func data(_ name: String) throws -> Data {
        try Data(contentsOf: #require(Bundle.module.url(forResource: name, withExtension: "json", subdirectory: "Fixtures")))
    }
    static func answer<T: Decodable>(_ name: String, as: T.Type) throws -> T {
        let all = try #require(try JSONSerialization.jsonObject(with: data("answers")) as? [String: Any])
        let one = try JSONSerialization.data(withJSONObject: #require(all[name]))
        return try JSONDecoder().decode(EngineReply<T>.self, from: one).value
    }
}

@Suite struct Answers {
    @Test func everyShapeIsRead() throws {
        #expect(try Recorded.answer("layer", as: LayerAnswer.self).total == 2)
        #expect(try Recorded.answer("detail", as: Detail.self).title == "M 6.1")
        #expect(try Recorded.answer("list", as: [Item].self).count == 2)
        let flight = try Recorded.answer("flight", as: FollowedFlight.self)
        #expect(flight.route?.to.code == "MAD")
        #expect(flight.detail.follow == .flight)
        #expect(try Recorded.answer("more", as: More.self).line?.contains("ahead") == true)
        #expect(try Recorded.answer("orbit", as: More.self).passes?.isEmpty == false)
        #expect(try Recorded.answer("passes", as: PassList.self).name == "International Space Station")
        #expect(try Recorded.answer("feed", as: Feed.self).stories.count >= 2)
        let hits = try Recorded.answer("search", as: [Hit].self)
        #expect(hits.first?.thing == "34610a")
        #expect(try Recorded.answer("report", as: Report.self).plainText.contains("Dominican Republic"))
        let f = try Recorded.answer("forecast", as: Forecast.self)
        #expect(f.status == .done && f.report != nil)
        #expect(try Recorded.answer("forecasts", as: [Forecast].self).count == 1)
        #expect(try Recorded.answer("assist", as: AssistTurn.self).cards.first?.items.first?.point != nil)
    }
    @Test func failuresCarryTheirMessage() throws {
        #expect(throws: EngineFailure("No such call: nothing")) { try Recorded.answer("error", as: Nothing.self) }
    }
    @Test func eventsAreRead() throws {
        let events = try JSONDecoder().decode([EngineEvent].self, from: Recorded.data("events"))
        #expect(events.contains { if case .fly(let p, _) = $0 { Int(p.lat.rounded()) == 36 } else { false } })
        #expect(events.contains { if case .forecast = $0 { true } else { false } })
        #expect(!events.contains { if case .other = $0 { true } else { false } })
    }
    @Test func theCatalogueIsWhole() throws {
        let c = try Catalogue(data: Recorded.data("catalogue"))
        #expect(c.layers.count > 25 && c.tools.count > 20)
        #expect(Set(c.layers.map(\.key)).count == c.layers.count)
        #expect(Catalogue.groups(c.layers, by: \.group).map(\.name).first == "Air")
    }
}

@Suite struct Following {
    let route = FlightRoute(from: Airport(code: "SDQ", city: "Santo Domingo", name: "", lat: 18.43, lng: -69.67), to: Airport(code: "MAD", city: "Madrid", name: "", lat: 40.49, lng: -3.57), lands: 0, km: 6690, left: 0, done: 0)
    let now = Date(timeIntervalSince1970: 1_800_000_000)

    @Test func aFlightCountsDownToItsLanding() {
        let s = Follow.state(route: route, at: Point(lat: 30, lng: -40), feet: 36_000, knots: 480, now: now)
        let hours = s.end.timeIntervalSince(now) / 3600
        #expect(hours > 3.8 && hours < 5)
        #expect(abs(s.progress(at: now) - 0.48) < 0.02)
        #expect(s.note.hasPrefix("36000 ft, 889 km/h"))
        #expect(s.phase(at: s.end.addingTimeInterval(1)) == .over)
    }
    @Test func atTheGateNothingBreaks() {
        let s = Follow.state(route: route, at: route.to.point, feet: 0, knots: 0, now: now)
        #expect(s.end > now && s.progress(at: now) <= 0.99)
        let t = Follow.state(route: route, at: route.from.point, feet: nil, knots: nil, now: now)
        #expect(t.progress(at: now) >= 0 && t.start < now)
    }
    @Test func aPassCountsToItsRiseThenToItsSet() {
        let p = Pass(start: now.addingTimeInterval(600).millis, peak: now.addingTimeInterval(800).millis, end: now.addingTimeInterval(1000).millis, height: 67.4, from: "west", to: "north-east", visible: true)
        let before = Follow.state(pass: p, homeName: "Home", since: now, now: now)
        #expect(before.end == p.start.date && before.note == "Rises in the west, 67° high, visible")
        let during = Follow.state(pass: p, homeName: "Home", since: now, now: now.addingTimeInterval(700))
        #expect(during.start == p.start.date && during.end == p.end.date)
        let f = Followed.pass(satellite: "25544", name: "ISS", home: Point(lat: 18, lng: -70), homeName: "Home", passes: [p])
        #expect(f.nextPass(at: now) == p && f.nextPass(at: now.addingTimeInterval(2000)) == nil)
        #expect(Follow.reminder(pass: p, name: "ISS").at == now.addingTimeInterval(300))
    }
    @Test func oneAircraftIsRead() throws {
        let f = try #require(try Follow.fix(from: Data(#"{"ac":[{"hex":"34610a","lat":30.5,"lon":-40.25,"alt_baro":36000,"gs":481.2,"seen_pos":2}]}"#.utf8), now: now))
        #expect(f.feet == 36000 && !f.onGround && f.seen == now.addingTimeInterval(-2))
        let g = try #require(try Follow.fix(from: Data(#"{"ac":[{"hex":"34610a","lat":30.5,"lon":-40.25,"alt_baro":"ground"}]}"#.utf8)))
        #expect(g.onGround)
        #expect(try Follow.fix(from: Data(#"{"ac":[]}"#.utf8)) == nil)
    }
}

@Suite struct Watching {
    @Test func onlyNewQuakesNearAPlace() throws {
        let t = Date(timeIntervalSince1970: 1_800_000_000)
        let json = #"{"features":[{"id":"a","properties":{"mag":4.6,"place":"Mona Passage","time":1800000100000},"geometry":{"coordinates":[-68.3,18.4,10]}},{"id":"b","properties":{"mag":6.0,"place":"Japan","time":1800000100000},"geometry":{"coordinates":[140,36,10]}},{"id":"c","properties":{"mag":null,"place":null,"time":1},"geometry":{"coordinates":[0,0,0]}}]}"#
        let q = try Watch.quakes(from: Data(json.utf8))
        #expect(q.count == 2)
        let home = SavedPlace(name: "Santo Domingo", lat: 18.48, lng: -69.93)
        #expect(Watch.news(q, places: [home], told: [], since: t).map(\.quake.id) == ["a"])
        #expect(Watch.news(q, places: [home], told: ["a"], since: t).isEmpty)
        #expect(Watch.news(q, places: [home], told: [], since: t.addingTimeInterval(200)).isEmpty)
    }
    @Test func distances() {
        #expect(abs(Geo.km(Point(lat: 18.43, lng: -69.67), Point(lat: 40.49, lng: -3.57)) - 6690) < 30)
        #expect(Geo.ring(Point(lat: 0, lng: 0), km: 100).allSatisfy { abs(Geo.km($0, Point(lat: 0, lng: 0)) - 100) < 0.1 })
    }
}

@Suite struct Guessing {
    @Test(arguments: [
        ("8.8.8.8", "ip"), ("2001:4860:4860::8888", "ip"), ("cve-2021-44228", "cve"), ("00:1A:2B:3C:4D:5E", "mac"), ("AS15169", "bgp"),
        ("a@example.com", "leaks"), ("0x742d35Cc6634C0532925a3b844Bc454e4438f44e", "crypto"), ("1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa", "crypto"),
        ("+1 809 555 0100", "phone"), ("example.com", "whois"), ("https://example.com/a", "whois"), ("@octocat", "username"), ("44d88612fea8a8f36de82e1278abb02f", "threats"),
    ]) func finds(text: String, tool: String) { #expect(Guess.tools(for: text).first?.id == tool) }
    @Test(arguments: ["Santo Domingo", "ISS", "AAL1234", "300.1.1.1x", "earthquake"]) func leavesWordsAlone(text: String) { #expect(Guess.tools(for: text).isEmpty) }
    @Test func coordinates() {
        #expect(Guess.point("18.48, -69.93") == Point(lat: 18.48, lng: -69.93))
        #expect(Guess.point("Flight 12") == nil && Guess.point("100.1, 20") == nil)
    }
}
