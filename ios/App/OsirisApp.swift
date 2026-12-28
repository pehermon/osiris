import SwiftUI
import UserNotifications

@main struct OsirisApp: App {
    @State private var model = AppModel()
    @UIApplicationDelegateAdaptor(Delegate.self) private var delegate
    @Environment(\.scenePhase) private var phase

    var body: some Scene {
        WindowGroup {
            RootView().environment(model).environment(model.settings).environment(model.follower)
                .preferredColorScheme(.dark).tint(Theme.text)
                .onOpenURL { model.open($0) }
                .task { delegate.open = { model.open($0, $1) }; Launch.apply(to: model); await model.run() }
                .task { await model.follower.resume() }
        }
        .onChange(of: phase) { _, now in
            model.awake = now == .active
            if now == .active { Task { await model.follower.refresh() } }
            if now == .background { Background.schedule() }
        }
        .backgroundTask(.appRefresh(Background.id)) { await Background.run(model.follower) }
    }
}

final class Delegate: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    @MainActor var open: ((String, String) -> Void)?
    func application(_ application: UIApplication, didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        UNUserNotificationCenter.current().delegate = self
        return true
    }
    nonisolated func userNotificationCenter(_ c: UNUserNotificationCenter, willPresent n: UNNotification) async -> UNNotificationPresentationOptions { [.banner, .sound] }
    nonisolated func userNotificationCenter(_ c: UNUserNotificationCenter, didReceive r: UNNotificationResponse) async {
        let info = r.notification.request.content.userInfo
        guard let layer = info["layer"] as? String, let id = info["id"] as? String else { return }
        await MainActor.run { open?(layer, id) }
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
            let want = Set(l.split(separator: ",").map(String.init))
            for i in model.catalogue.layers { model.set(i.key, on: want.contains(i.key)) }
        }
    }
}
