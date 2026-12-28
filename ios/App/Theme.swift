import CoreLocation
import OsirisCore
import SwiftUI
import UIKit

/// Black, navy and dark gray everywhere, and one color that means "look here".
enum Theme {
    static let ink = Color(hex: 0x05070B)
    static let panel = Color(hex: 0x0E131B)
    static let raised = Color(hex: 0x171E29)
    static let line = Color(hex: 0x232C3A)
    static let navy = Color(hex: 0x24395C)
    static let text = Color(hex: 0xDDE3EC)
    static let muted = Color(hex: 0x8D99AB)
    /// Points of interest, and nothing else.
    static let burgundy = Color(hex: 0xA32646)
}

extension Color {
    init(hex: UInt32) { self.init(red: Double(hex >> 16 & 0xFF) / 255, green: Double(hex >> 8 & 0xFF) / 255, blue: Double(hex & 0xFF) / 255) }
}
extension UIColor {
    convenience init(hex: UInt32, alpha: CGFloat = 1) { self.init(red: CGFloat(hex >> 16 & 0xFF) / 255, green: CGFloat(hex >> 8 & 0xFF) / 255, blue: CGFloat(hex & 0xFF) / 255, alpha: alpha) }
}
extension Point {
    var coordinate: CLLocationCoordinate2D { CLLocationCoordinate2D(latitude: lat, longitude: lng) }
    init(_ c: CLLocationCoordinate2D) { self.init(lat: c.latitude, lng: c.longitude) }
    var spoken: String { String(format: "%.4f, %.4f", lat, lng) }
}

/// The symbol for each kind of thing, in lists and on the map.
enum Kind {
    static func symbol(_ kind: String) -> String {
        switch kind {
        case "plane", "light", "military": "airplane"
        case "heli": "fanblades"
        case "sat": "dot.radiowaves.up.forward"
        case "station": "moon.stars"
        case "ship": "ferry"
        case "port": "shippingbox"
        case "choke": "arrow.left.and.right"
        case "quake": "waveform.path.ecg"
        case "fire": "flame"
        case "volcano": "mountain.2"
        case "storm": "cloud.bolt"
        case "cyclone": "hurricane"
        case "flood": "water.waves"
        case "war": "scope"
        case "news": "newspaper"
        case "event": "dot.radiowaves.left.and.right"
        case "camera": "video"
        case "tv": "tv"
        case "nuclear": "atom"
        case "server": "server.rack"
        case "outage": "wifi.slash"
        case "origin": "bolt.horizontal"
        case "bus": "bus"
        case "tram": "tram"
        case "train": "train.side.front.car"
        case "wind": "wind"
        case "place": "mappin"
        default: "exclamationmark.triangle"
        }
    }
}

// MARK: Small shared pieces

/// Marks something as a point of interest.
struct PoiDot: View {
    var on = true
    var body: some View { Circle().fill(on ? Theme.burgundy : .clear).frame(width: 7, height: 7).accessibilityHidden(!on).accessibilityLabel("Point of interest") }
}

/// The app's one kind of row: a symbol, a title, a quieter line under it.
struct ThingRow: View {
    var symbol: String, title: String
    var note: String?
    var value: String?
    var poi = false
    var body: some View {
        HStack(spacing: 12) {
            Image(systemName: symbol).font(.system(size: 15)).foregroundStyle(poi ? Theme.text : Theme.muted)
                .frame(width: 32, height: 32).background(poi ? Theme.burgundy : Theme.raised, in: .rect(cornerRadius: 8)).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(title).foregroundStyle(Theme.text).lineLimit(3)
                if let note, !note.isEmpty { Text(note).font(.footnote).foregroundStyle(Theme.muted).lineLimit(3) }
            }
            Spacer(minLength: 0)
            if let value, !value.isEmpty { Text(value).font(.subheadline.monospacedDigit()).foregroundStyle(Theme.muted) }
        }
        .contentShape(.rect)
        .accessibilityElement(children: .combine)
    }
}

struct PlainNote: View {
    var symbol = "info.circle"
    var text: String
    var body: some View {
        Label { Text(text).foregroundStyle(Theme.muted) } icon: { Image(systemName: symbol).foregroundStyle(Theme.muted) }
            .font(.footnote).frame(maxWidth: .infinity, alignment: .leading)
    }
}

extension View {
    /// Lists on the panels' own color.
    func osirisList() -> some View {
        scrollContentBackground(.hidden).background(Theme.panel).listRowSeparatorTint(Theme.line).environment(\.defaultMinListRowHeight, 44)
    }
    func osirisRow() -> some View { listRowBackground(Theme.panel).listRowSeparatorTint(Theme.line) }
}

struct QuietButton: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label.font(.subheadline.weight(.medium)).foregroundStyle(Theme.text).lineLimit(1).minimumScaleFactor(0.8)
            .padding(.horizontal, 12).frame(maxWidth: .infinity, minHeight: 44)
            .background(configuration.isPressed ? Theme.navy : Theme.raised, in: .rect(cornerRadius: 11))
    }
}

extension Date {
    /// "in 3 h 20 min", "12 min ago".
    var relative: String { formatted(.relative(presentation: .numeric, unitsStyle: .abbreviated)) }
}
