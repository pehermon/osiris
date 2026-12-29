import SwiftUI
import UserNotifications

@main struct OsirisApp: App {
    /// Made with the first window, never before: a map or web view that exists before the app has
    /// finished launching gets touch handling that stops the app at the first tap on it.
    @State private var model: AppModel?
    @State private var follower = Follower()
    @UIApplicationDelegateAdaptor(Delegate.self) private var delegate
    @Environment(\.scenePhase) private var phase

    var body: some Scene {
        WindowGroup {
            ZStack {
                Theme.ink.ignoresSafeArea()
                if let model {
                    RootView().environment(model).environment(model.settings).environment(follower)
                        .task { delegate.open = { model.open($0, $1) }; Launch.apply(to: model); await model.run() }
                        .task { await follower.resume() }
                }
            }
            .preferredColorScheme(.dark).tint(Theme.text)
            .onAppear { _ = ready() }
            .onOpenURL { ready().open($0) }
        }
        .onChange(of: phase) { _, now in
            model?.awake = now == .active
            if now == .active { Task { await follower.refresh() } }
            if now == .background { Background.schedule() }
        }
        .backgroundTask(.appRefresh(Background.id)) { await Background.run(follower) }
    }

    private func ready() -> AppModel {
        if let model { return model }
        let new = AppModel(follower: follower)
        model = new
        return new
    }
}

final class Delegate: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    /// What to do with a tapped notification. One tapped before the first window waits for it.
    @MainActor var open: ((String, String) -> Void)? { didSet { if let w = waiting { waiting = nil; open?(w.0, w.1) } } }
    @MainActor private var waiting: (String, String)?
    func application(_ application: UIApplication, didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        UNUserNotificationCenter.current().delegate = self
        return true
    }
    nonisolated func userNotificationCenter(_ c: UNUserNotificationCenter, willPresent n: UNNotification) async -> UNNotificationPresentationOptions { [.banner, .sound] }
    nonisolated func userNotificationCenter(_ c: UNUserNotificationCenter, didReceive r: UNNotificationResponse) async {
        let info = r.notification.request.content.userInfo
        guard let layer = info["layer"] as? String, let id = info["id"] as? String else { return }
        await MainActor.run { if let open { open(layer, id) } else { waiting = (layer, id) } }
    }
}

/// Lets the screenshot run start from a known place: `-osiris.at 40,-3,5`.
@MainActor enum Launch {
    static func apply(to model: AppModel) {
        let d = UserDefaults.standard
        if let at = d.string(forKey: "osiris.at") {
            let n = at.split(separator: ",").compactMap { Double($0) }
            if n.count == 3 { model.map.view.setCenter(.init(latitude: n[0], longitude: n[1]), zoomLevel: n[2], animated: false) }
        }
        if let l = d.string(forKey: "osiris.layers") {
            let want = l == "all" ? Set(model.catalogue.layers.map(\.key)) : Set(l.split(separator: ",").map(String.init))
            for i in model.catalogue.layers { model.set(i.key, on: want.contains(i.key)) }
        }
    }
}
