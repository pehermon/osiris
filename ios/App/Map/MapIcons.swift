import MapLibre
import UIKit

/// The map's markers: slate for ordinary things, burgundy for points of interest.
/// Drawn once and handed to the map by name, "plane" and "plane!".
@MainActor enum MapIcons {
    static let kinds = ["plane", "light", "heli", "military", "sat", "station", "ship", "port", "choke", "quake", "fire", "volcano", "storm", "cyclone", "flood", "incident", "war", "news", "event", "camera", "tv", "nuclear", "server", "outage", "origin", "bus", "tram", "train", "wind", "place"]
    /// These turn with their heading; the rest stay upright.
    static let turning = ["plane", "light", "military", "ship", "wind", "bus", "tram", "train"]

    static func install(in style: MLNStyle) {
        for k in kinds {
            style.setImage(draw(k, poi: false), forName: k)
            style.setImage(draw(k, poi: true), forName: k + "!")
        }
    }

    private static let quiet = UIColor(hex: 0x93A3BA), burgundy = UIColor(hex: 0xB02A4E), edge = UIColor(hex: 0x05070B)

    static func draw(_ kind: String, poi: Bool) -> UIImage {
        let side: CGFloat = 30, box = CGRect(x: 0, y: 0, width: side, height: side)
        let color = poi ? burgundy : quiet
        return UIGraphicsImageRenderer(bounds: box).image { c in
            let g = c.cgContext, mid = CGPoint(x: side / 2, y: side / 2)
            func fill(_ p: UIBezierPath, _ color: UIColor) { edge.setStroke(); p.lineWidth = 2.5; p.lineJoinStyle = .round; p.stroke(); color.setFill(); p.fill() }
            switch kind {
            case "quake":
                for (r, a) in [(13.0, 0.35), (8.5, 0.7)] { color.withAlphaComponent(a).setStroke(); let p = UIBezierPath(arcCenter: mid, radius: r, startAngle: 0, endAngle: .pi * 2, clockwise: true); p.lineWidth = 1.6; p.stroke() }
                fill(UIBezierPath(arcCenter: mid, radius: 4, startAngle: 0, endAngle: .pi * 2, clockwise: true), color)
            case "sat", "server", "event", "port", "news", "tv", "outage", "camera" where !poi:
                if kind == "sat" || kind == "server" || kind == "event" {
                    fill(UIBezierPath(arcCenter: mid, radius: kind == "sat" ? 4 : 5, startAngle: 0, endAngle: .pi * 2, clockwise: true), color)
                } else { badge(kind, color, g, side) }
            case "ship":
                let p = UIBezierPath()
                p.move(to: CGPoint(x: 15, y: 4)); p.addQuadCurve(to: CGPoint(x: 20, y: 13), controlPoint: CGPoint(x: 19, y: 8)); p.addLine(to: CGPoint(x: 19.5, y: 25))
                p.addLine(to: CGPoint(x: 10.5, y: 25)); p.addLine(to: CGPoint(x: 10, y: 13)); p.addQuadCurve(to: CGPoint(x: 15, y: 4), controlPoint: CGPoint(x: 11, y: 8)); p.close()
                fill(p, color)
            case "military":
                let p = UIBezierPath()
                p.move(to: CGPoint(x: 15, y: 3))
                for q in [(18, 13), (27, 23), (18, 21), (19.5, 26), (15, 24.5), (10.5, 26), (12, 21), (3, 23), (12, 13)] as [(CGFloat, CGFloat)] { p.addLine(to: CGPoint(x: q.0, y: q.1)) }
                p.close(); fill(p, color)
            case "wind":
                let p = UIBezierPath()
                p.move(to: CGPoint(x: 15, y: 26)); p.addLine(to: CGPoint(x: 15, y: 5)); p.move(to: CGPoint(x: 10, y: 11)); p.addLine(to: CGPoint(x: 15, y: 5)); p.addLine(to: CGPoint(x: 20, y: 11))
                p.lineWidth = 2; p.lineCapStyle = .round; p.lineJoinStyle = .round; color.withAlphaComponent(0.8).setStroke(); p.stroke()
            case "plane", "light":
                // The system's airplane points right; the map wants everything pointing north.
                g.translateBy(x: side / 2, y: side / 2); g.rotate(by: -.pi / 2); g.translateBy(x: -side / 2, y: -side / 2)
                symbol("airplane", size: kind == "plane" ? 20 : 15, color, side)
            case "bus", "tram", "train":
                fill(UIBezierPath(roundedRect: CGRect(x: 10.5, y: 5, width: 9, height: 20), cornerRadius: 3), color)
            default: badge(kind, color, g, side)
            }
        }
    }
    private static func badge(_ kind: String, _ color: UIColor, _ g: CGContext, _ side: CGFloat) {
        let disc = UIBezierPath(ovalIn: CGRect(x: 3, y: 3, width: side - 6, height: side - 6))
        (color == burgundy ? burgundy : UIColor(hex: 0x1B2636)).setFill(); disc.fill()
        (color == burgundy ? UIColor(hex: 0xD9899E) : UIColor(hex: 0x4B5B73)).setStroke(); disc.lineWidth = 1; disc.stroke()
        symbol(Kind.symbol(kind), size: 11.5, color == burgundy ? .white : UIColor(hex: 0xB9C4D3), side)
    }
    private static func symbol(_ name: String, size: CGFloat, _ color: UIColor, _ side: CGFloat) {
        guard let i = UIImage(systemName: name, withConfiguration: UIImage.SymbolConfiguration(pointSize: size, weight: .semibold)) else { return }
        let at = CGRect(x: (side - i.size.width) / 2, y: (side - i.size.height) / 2, width: i.size.width, height: i.size.height)
        for (dx, dy) in [(-1, 0), (1, 0), (0, -1), (0, 1)] as [(CGFloat, CGFloat)] { i.withTintColor(edge, renderingMode: .alwaysOriginal).draw(in: at.offsetBy(dx: dx, dy: dy)) }
        i.withTintColor(color, renderingMode: .alwaysOriginal).draw(in: at)
    }
}
