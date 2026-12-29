import ActivityKit
import BackgroundTasks
import Foundation
import Observation
import OsirisCore
import UserNotifications

/// Follows one flight or one satellite: in the Dynamic Island, on the Lock Screen, and with a reminder.
@MainActor @Observable final class Follower {
    private(set) var current: Followed? { didSet { Store.save(current, "followed") } }
    private(set) var state: FollowState? { didSet { Store.save(state, "followState") } }
    /// Why the Dynamic Island is not showing it, if it is not.
    private(set) var note: String?
    @ObservationIgnored private var since = Date.now
    @ObservationIgnored private var heard = Date.now
    /// iOS ends a Live Activity after eight hours.
    private static let longest: TimeInterval = 7.75 * 3600

    /// The last countdown is kept too, so that the bar says something before the first answer comes.
    init() {
        current = Store.load("followed")
        state = current == nil ? nil : Store.load("followState")
    }

    func follow(_ f: Followed, place: Point? = nil, feet: Double? = nil, knots: Double? = nil) async throws {
        await stop()
        since = .now
        switch f {
        case .flight(_, _, let route):
            guard let route else { throw EngineFailure("No route is published for this flight, so there is no landing to count down to") }
            guard let place else { throw EngineFailure("Its position is not known now") }
            state = Follow.state(route: route, at: place, feet: feet, knots: knots)
        case .pass(_, _, _, let homeName, _):
            guard let p = f.nextPass() else { throw EngineFailure("It does not pass over you in the next few days") }
            state = Follow.state(pass: p, homeName: homeName, since: since)
            await remind(f)
        }
        current = f
        show()
    }
    func stop() async {
        current = nil; state = nil; note = nil
        let c = UNUserNotificationCenter.current()
        c.removePendingNotificationRequests(withIdentifiers: (0..<12).map { "pass-\($0)" })
        for a in Activity<FollowAttributes>.activities { await a.end(nil, dismissalPolicy: .immediate) }
    }

    /// Brings the countdown up to date: from the app every minute, and whenever iOS wakes it in the background.
    func refresh() async {
        guard let current else { return }
        switch current {
        case .flight(let hex, _, let route):
            guard let route else { return }
            let fix = try? await Follow.fix(from: URLSession.shared.data(from: Follow.fixURL(hex: hex)).0)
            if let fix {
                heard = fix.seen
                if fix.onGround, Geo.km(fix.place, route.to.point) < 20 { await finish("Landed in \(route.to.city)"); return }
                state = Follow.state(route: route, at: fix.place, feet: fix.feet, knots: fix.knots)
            } else if var s = state {
                // Over an ocean nobody hears it: keep counting from what was known.
                s.note = "Out of receivers' reach, last heard \(heard.formatted(date: .omitted, time: .shortened))"
                state = s
                if s.end.addingTimeInterval(3600) < .now { await finish("Should have landed in \(route.to.city)"); return }
            }
        case .pass(_, let name, _, let homeName, _):
            guard let p = current.nextPass() else { await finish("\(name) has passed"); return }
            state = Follow.state(pass: p, homeName: homeName, since: min(since, p.start.date.addingTimeInterval(-60)))
        }
        await push()
    }
    /// After the app was closed: work the countdown out again.
    func resume() async {
        guard current != nil else { return }
        await refresh()
        if Activity<FollowAttributes>.activities.isEmpty { show() }
    }
    private func finish(_ words: String) async {
        if let state {
            var s = state
            s.end = .now; s.after = words; s.note = ""
            for a in Activity<FollowAttributes>.activities { await a.end(ActivityContent(state: s, staleDate: .now), dismissalPolicy: .after(.now + 1800)) }
        }
        current = nil; state = nil; note = nil
    }

    private func show() {
        guard let current, let state else { return }
        note = nil
        guard ActivityAuthorizationInfo().areActivitiesEnabled else { note = "Live Activities are off for Osiris in the iPhone's Settings"; return }
        guard state.end.timeIntervalSinceNow < Self.longest else {
            note = "The Dynamic Island starts within eight hours of it. " + (isPass ? "A reminder is set." : "Open Osiris again then.")
            return
        }
        let kind: FollowKind = isPass ? .pass : .flight
        do {
            _ = try Activity.request(attributes: FollowAttributes(title: current.title, kind: kind), content: ActivityContent(state: state, staleDate: state.end))
        } catch { note = "iOS did not start the Live Activity: \(error.localizedDescription)" }
    }
    private func push() async {
        guard let state else { return }
        for a in Activity<FollowAttributes>.activities { await a.update(ActivityContent(state: state, staleDate: state.end)) }
    }
    private var isPass: Bool { if case .pass = current { true } else { false } }

    private func remind(_ f: Followed) async {
        guard case .pass(_, let name, _, _, let passes) = f, await Notices.allowed() else { return }
        // The next pass whatever it is, and after it the ones worth going outside for.
        let ahead = passes.filter { $0.start.date > .now + 300 }
        for (i, p) in ahead.enumerated().filter({ $0.offset == 0 || $0.element.visible }).prefix(12).map(\.element).enumerated() {
            let r = Follow.reminder(pass: p, name: name)
            let c = UNMutableNotificationContent()
            c.title = r.title; c.body = r.body; c.sound = .default
            let trigger = UNTimeIntervalNotificationTrigger(timeInterval: max(1, r.at.timeIntervalSinceNow), repeats: false)
            try? await UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: "pass-\(i)", content: c, trigger: trigger))
        }
    }
}

enum Notices {
    static func allowed() async -> Bool { (try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound])) ?? false }
}

/// Small things kept between launches.
enum Store {
    static func save<T: Encodable>(_ value: T?, _ key: String) {
        guard let value, let d = try? JSONEncoder().encode(value) else { UserDefaults.standard.removeObject(forKey: key); return }
        UserDefaults.standard.set(d, forKey: key)
    }
    static func load<T: Decodable>(_ key: String) -> T? { UserDefaults.standard.data(forKey: key).flatMap { try? JSONDecoder().decode(T.self, from: $0) } }
}

/// What happens when iOS lets the app work for a moment while it is closed.
enum Background {
    static let id = "com.osiris.phone.refresh"
    static func schedule() {
        let r = BGAppRefreshTaskRequest(identifier: id)
        r.earliestBeginDate = .now + 15 * 60
        try? BGTaskScheduler.shared.submit(r)
    }
    @MainActor static func run(_ follower: Follower) async {
        schedule()
        await follower.refresh()
        await quakes()
    }
    /// Tells the reader about earthquakes near the places they saved.
    static func quakes() async {
        let places: [SavedPlace] = Store.load("saved") ?? []
        guard places.contains(where: \.alerts) else { return }
        guard let data = try? await URLSession.shared.data(from: Watch.url).0, let all = try? Watch.quakes(from: data) else { return }
        let told: [String] = Store.load("told") ?? []
        let news = Watch.news(all, places: places, told: Set(told), since: .now - 6 * 3600)
        for n in news {
            let c = UNMutableNotificationContent()
            c.title = String(format: "Magnitude %.1f, %d km from %@", n.quake.magnitude, Int(n.km.rounded()), n.place.name)
            c.body = "\(n.quake.place), \(n.quake.time.formatted(date: .omitted, time: .shortened))"
            c.sound = .default
            c.userInfo = ["layer": "earthquakes", "id": n.quake.id]
            try? await UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: "quake-\(n.quake.id)", content: c, trigger: nil))
        }
        Store.save((told + news.map(\.quake.id)).suffix(200).map { $0 }, "told")
    }
}
