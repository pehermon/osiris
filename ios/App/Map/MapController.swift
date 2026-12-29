import MapLibre
import OsirisCore
import SwiftUI
import UIKit

/// The map, and everything drawn on it. The rest of the app speaks to it in the engine's shapes.
@MainActor final class MapController: NSObject {
    let view: MLNMapView
    var onMove: ((MapView) -> Void)?
    var onTap: ((_ layer: String, _ id: String, _ at: Point) -> Void)?
    var onTapNothing: (() -> Void)?
    var onHold: ((Point) -> Void)?

    /// What should be on the map, kept so that it can be put back whenever the style loads.
    private var points: [String: MLNShape] = [:]
    private var shapes: [String: MLNShape] = [:]
    private var tiles: [String: Tiles] = [:]
    private var overlay: [String: MLNShape] = [:]
    private var style: MLNStyle?

    enum Tiles: Equatable {
        case picture(url: String, maxZoom: Int, size: Int, opacity: Double, credit: String)
        case relief(url: String)
    }

    override init() {
        let start = UserDefaults.standard.array(forKey: "camera") as? [Double]
        view = MLNMapView(frame: UIScreen.main.bounds, styleURL: Bundle.main.url(forResource: "style", withExtension: "json"))
        super.init()
        view.delegate = self
        view.backgroundColor = UIColor(hex: 0x080B11)
        view.tintColor = UIColor(hex: 0x7F98BF)
        view.automaticallyAdjustsContentInset = false
        view.logoView.isHidden = true
        view.attributionButtonPosition = .bottomLeft
        view.attributionButton.tintColor = UIColor(hex: 0x5F6C80)
        view.compassViewPosition = .topRight
        view.minimumZoomLevel = 0.6
        view.maximumZoomLevel = 18
        view.allowsTilting = true
        let at = start?.count == 3 ? start! : [22, -45, 1.8]
        view.setCenter(CLLocationCoordinate2D(latitude: at[0], longitude: at[1]), zoomLevel: at[2], animated: false)

        let tap = UITapGestureRecognizer(target: self, action: #selector(tapped))
        for g in view.gestureRecognizers ?? [] where (g as? UITapGestureRecognizer)?.numberOfTapsRequired == 2 { tap.require(toFail: g) }
        view.addGestureRecognizer(tap)
        view.addGestureRecognizer(UILongPressGestureRecognizer(target: self, action: #selector(held)))
        MLNOfflineStorage.shared.setMaximumAmbientCacheSize(300 * 1024 * 1024) { _ in }
    }
    /// Room for the search bar and the bottom bar, so that the compass and the credits stay in sight.
    func room(top: CGFloat, bottom: CGFloat) {
        view.compassViewMargins = CGPoint(x: 14, y: top)
        view.attributionButtonMargins = CGPoint(x: 10, y: bottom)
    }

    // MARK: What the app puts on the map

    func set(_ key: String, geojson: String, isShape: Bool) {
        guard let shape = try? MLNShape(data: Data(geojson.utf8), encoding: String.Encoding.utf8.rawValue) else { return }
        if isShape { shapes[key] = shape } else { points[key] = shape }
        draw(key)
    }
    func set(_ key: String, tiles t: Tiles) {
        guard tiles[key] != t else { return }
        if tiles[key] != nil { strip(key) }
        tiles[key] = t
        draw(key)
    }
    func remove(_ key: String) {
        points[key] = nil; shapes[key] = nil; tiles[key] = nil
        strip(key)
    }
    func empty(_ key: String) { if points[key] != nil { points[key] = MLNShapeCollectionFeature(shapes: []); draw(key) } }

    /// Rings a point. A thing whose layer is off is drawn too, or the ring would be around nothing.
    func select(_ p: Point?, kind: String? = nil) { put("selected", p.map { let f = Self.dot($0); f.attributes = ["kind": kind.map { "\($0)!" } ?? ""]; return f }) }
    func track(_ geojson: String?) { put("track", geojson.flatMap { try? MLNShape(data: Data($0.utf8), encoding: String.Encoding.utf8.rawValue) }) }
    func saved(_ places: [SavedPlace]) { put("saved", MLNShapeCollectionFeature(shapes: places.map { p in let f = Self.dot(p.point); f.attributes = ["title": p.name, "id": p.id.uuidString, "layer": "saved"]; return f })) }
    func marks(_ marks: [Mark], area: Area?) {
        put("marks", MLNShapeCollectionFeature(shapes: marks.map { m in let f = Self.dot(Point(lat: m.lat, lng: m.lng)); f.attributes = ["title": m.label]; return f }))
        put("area", area.map { a in
            var ring = Geo.ring(Point(lat: a.lat, lng: a.lng), km: a.radiusKm).map(\.coordinate)
            return MLNPolygonFeature(coordinates: &ring, count: UInt(ring.count))
        })
    }
    private static func dot(_ p: Point) -> MLNPointFeature { let f = MLNPointFeature(); f.coordinate = p.coordinate; return f }
    private func put(_ key: String, _ shape: MLNShape?) {
        overlay[key] = shape
        (style?.source(withIdentifier: key) as? MLNShapeSource)?.shape = shape
    }

    func fly(to p: Point, zoom: Double? = nil, below: CGFloat = 0) {
        let z = zoom ?? max(view.zoomLevel, 5)
        // Keep the point in the part of the map the panel leaves free: the center goes half a panel south of it.
        let y = log(tan(.pi / 4 + p.lat * .pi / 360)) - Double(below / 2) / (512 * pow(2, z)) * 2 * .pi
        let center = CLLocationCoordinate2D(latitude: max(-84, (2 * atan(exp(y)) - .pi / 2) * 180 / .pi), longitude: p.lng)
        let camera = MLNMapCamera(lookingAtCenter: center, altitude: MLNAltitudeForZoomLevel(z, 0, center.latitude, view.bounds.size), pitch: 0, heading: 0)
        if UIAccessibility.isReduceMotionEnabled { view.setCamera(camera, animated: false) } else { view.fly(to: camera, withDuration: 1.2, completionHandler: nil) }
    }
    func fit(_ ps: [Point], below: CGFloat = 0) {
        guard ps.count > 1 else { if let p = ps.first { fly(to: p, below: below) }; return }
        var c = ps.map(\.coordinate)
        view.setVisibleCoordinates(&c, count: UInt(c.count), edgePadding: UIEdgeInsets(top: 130, left: 50, bottom: below + 60, right: 50), animated: true)
    }
    func showMe() {
        view.showsUserLocation = true
        view.setUserTrackingMode(.follow, animated: true, completionHandler: nil)
    }
    var here: Point? { view.showsUserLocation ? view.userLocation?.location.map { Point($0.coordinate) } : nil }

    var visible: MapView {
        let b = view.visibleCoordinateBounds
        return MapView(west: b.sw.longitude, south: max(-85, b.sw.latitude), east: max(b.ne.longitude, b.sw.longitude), north: min(85, b.ne.latitude), zoom: view.zoomLevel)
    }

    // MARK: Touch

    private static let quiet: Set<String> = ["wind"]
    @objc private func tapped(_ g: UITapGestureRecognizer) {
        let at = g.location(in: view)
        let ids = Set(points.keys.filter { !Self.quiet.contains($0) }.map { "\($0)-points" } + ["saved-points"])
        let near = view.visibleFeatures(in: CGRect(x: at.x - 22, y: at.y - 22, width: 44, height: 44), styleLayerIdentifiers: ids)
        let best = near.compactMap { f -> (MLNFeature, CGFloat)? in
            guard f is MLNPointFeature else { return nil }
            let p = view.convert(f.coordinate, toPointTo: view)
            // A point of interest wins over an ordinary neighbour a few points nearer.
            return (f, hypot(p.x - at.x, p.y - at.y) - ((f.attribute(forKey: "poi") as? NSNumber)?.intValue == 1 ? 8 : 0))
        }.min { $0.1 < $1.1 }?.0
        if let best, let id = best.attribute(forKey: "id") as? String, let layer = best.attribute(forKey: "layer") as? String { onTap?(layer, id, Point(best.coordinate)) } else { onTapNothing?() }
    }
    @objc private func held(_ g: UILongPressGestureRecognizer) {
        guard g.state == .began else { return }
        UIImpactFeedbackGenerator(style: .medium).impactOccurred()
        onHold?(Point(view.convert(g.location(in: view), toCoordinateFrom: view)))
    }
}

// MARK: - Drawing

extension MapController {
    private func json(_ x: Any) -> NSExpression { NSExpression(mglJSONObject: x) }

    fileprivate func rebuild(_ s: MLNStyle) {
        style = s
        MapIcons.install(in: s)
        let area = MLNShapeSource(identifier: "area", shape: overlay["area"], options: nil)
        s.addSource(area)
        let wash = MLNFillStyleLayer(identifier: "area-fill", source: area)
        wash.fillColor = NSExpression(forConstantValue: UIColor(hex: 0xA32646)); wash.fillOpacity = NSExpression(forConstantValue: 0.1)
        let rim = MLNLineStyleLayer(identifier: "area-line", source: area)
        rim.lineColor = NSExpression(forConstantValue: UIColor(hex: 0xA32646)); rim.lineWidth = NSExpression(forConstantValue: 1.2)
        s.addLayer(wash); s.addLayer(rim)

        let track = MLNShapeSource(identifier: "track", shape: overlay["track"], options: nil)
        s.addSource(track)
        let past = MLNLineStyleLayer(identifier: "track-line", source: track)
        past.predicate = NSPredicate(format: "kind != 'ahead'")
        past.lineColor = NSExpression(forConstantValue: UIColor(hex: 0x7F98BF)); past.lineWidth = NSExpression(forConstantValue: 1.8); past.lineCap = NSExpression(forConstantValue: "round")
        let ahead = MLNLineStyleLayer(identifier: "track-ahead", source: track)
        ahead.predicate = NSPredicate(format: "kind == 'ahead'")
        ahead.lineColor = NSExpression(forConstantValue: UIColor(hex: 0xA32646)); ahead.lineWidth = NSExpression(forConstantValue: 1.8)
        ahead.lineDashPattern = NSExpression(forConstantValue: [2, 2])
        s.addLayer(past); s.addLayer(ahead)

        // Everything the layers draw goes below this one, and the reader's own marks above it.
        let picked = MLNShapeSource(identifier: "selected", shape: overlay["selected"], options: nil)
        s.addSource(picked)
        let ring = MLNCircleStyleLayer(identifier: "selected-ring", source: picked)
        ring.circleRadius = NSExpression(forConstantValue: 18); ring.circleOpacity = NSExpression(forConstantValue: 0)
        ring.circleStrokeColor = NSExpression(forConstantValue: UIColor(hex: 0xB02A4E)); ring.circleStrokeWidth = NSExpression(forConstantValue: 2)
        s.addLayer(ring)
        let alone = MLNSymbolStyleLayer(identifier: "selected-kind", source: picked)
        alone.iconImageName = json(["get", "kind"]); alone.iconAllowsOverlap = NSExpression(forConstantValue: true); alone.iconScale = NSExpression(forConstantValue: 0.85)
        s.addLayer(alone)

        for key in ["saved", "marks"] {
            let source = MLNShapeSource(identifier: key, shape: overlay[key], options: nil)
            s.addSource(source)
            let l = MLNSymbolStyleLayer(identifier: "\(key)-points", source: source)
            l.iconImageName = NSExpression(forConstantValue: "place!")
            l.iconScale = NSExpression(forConstantValue: 0.8)
            l.iconAllowsOverlap = NSExpression(forConstantValue: true)
            label(l, from: 0)
            s.addLayer(l)
        }
        for key in Array(tiles.keys) + Array(shapes.keys) + Array(points.keys) { draw(key) }
    }

    private func label(_ l: MLNSymbolStyleLayer, from zoom: Double) {
        l.text = json(zoom > 0 ? ["step", ["zoom"], "", zoom, ["to-string", ["get", "title"]]] : ["to-string", ["get", "title"]])
        l.textFontNames = NSExpression(forConstantValue: ["Noto Sans Regular"])
        l.textFontSize = NSExpression(forConstantValue: 11)
        l.textColor = NSExpression(forConstantValue: UIColor(hex: 0xC3CBD8)); l.textHaloColor = NSExpression(forConstantValue: UIColor(hex: 0x05070B)); l.textHaloWidth = NSExpression(forConstantValue: 1.2)
        l.textAnchor = NSExpression(forConstantValue: "top"); l.textOffset = NSExpression(forConstantValue: NSValue(cgVector: CGVector(dx: 0, dy: 1.2)))
        l.textOptional = NSExpression(forConstantValue: true)
        l.maximumTextWidth = NSExpression(forConstantValue: 9)
    }

    private func strip(_ key: String) {
        guard let s = style else { return }
        for l in s.layers where l.identifier.hasPrefix("\(key)-") { s.removeLayer(l) }
        if let source = s.source(withIdentifier: "layer-\(key)") { s.removeSource(source) }
    }

    private func draw(_ key: String) {
        guard let s = style else { return }
        if let t = tiles[key] { drawTiles(key, t, s); return }
        guard let shape = points[key] ?? shapes[key] else { return }
        if let source = s.source(withIdentifier: "layer-\(key)") as? MLNShapeSource { source.shape = shape; return }
        let source = MLNShapeSource(identifier: "layer-\(key)", shape: shape, options: nil)
        s.addSource(source)
        func below(_ l: MLNStyleLayer, _ id: String) { if let b = s.layer(withIdentifier: id) { s.insertLayer(l, below: b) } else { s.addLayer(l) } }

        if shapes[key] != nil {
            if key != "cables" {
                let fill = MLNFillStyleLayer(identifier: "\(key)-fill", source: source)
                let night = key == "day_night"
                fill.fillColor = NSExpression(forConstantValue: night ? UIColor.black : UIColor(hex: 0xA32646))
                fill.fillOpacity = NSExpression(forConstantValue: night ? 0.38 : 0.12)
                fill.fillAntialiased = NSExpression(forConstantValue: false)
                below(fill, "boundary_country_outline")
                if night { return }
            }
            let line = MLNLineStyleLayer(identifier: "\(key)-line", source: source)
            line.lineColor = NSExpression(forConstantValue: key == "cables" ? UIColor(hex: 0x3B5A8C) : UIColor(hex: 0xA32646))
            line.lineWidth = NSExpression(forConstantValue: key == "cables" ? 0.9 : 1.4)
            line.lineOpacity = NSExpression(forConstantValue: 0.8)
            below(line, "area-fill")
            return
        }
        let l = MLNSymbolStyleLayer(identifier: "\(key)-points", source: source)
        l.iconImageName = json(["case", ["==", ["get", "poi"], 1], ["concat", ["get", "kind"], "!"], ["get", "kind"]])
        l.iconScale = json(["interpolate", ["linear"], ["zoom"], 1, ["+", 0.38, ["*", 0.3, ["get", "size"]]], 9, ["+", 0.72, ["*", 0.4, ["get", "size"]]]])
        l.iconAllowsOverlap = NSExpression(forConstantValue: true)
        l.iconIgnoresPlacement = NSExpression(forConstantValue: true)
        l.iconRotation = json(["match", ["get", "kind"], MapIcons.turning, ["get", "heading"], 0])
        l.iconRotationAlignment = json(key == "flights" || key == "jets" || key == "private" || key == "military" || key == "ships" || key == "transit" || key == "wind" ? "map" : "viewport")
        l.symbolSortKey = json(["get", "poi"])
        label(l, from: key == "cctv" ? 14 : key == "sat_comms" || key == "sat_navigation" ? 6 : 8)
        // Quakes are read by their size on the map, so their number is always there.
        if key == "earthquakes" { label(l, from: 4) }
        below(l, "selected-ring")
    }

    private func drawTiles(_ key: String, _ t: Tiles, _ s: MLNStyle) {
        guard s.source(withIdentifier: "layer-\(key)") == nil else { return }
        switch t {
        case .picture(let url, let maxZoom, let size, let opacity, let credit):
            let source = MLNRasterTileSource(identifier: "layer-\(key)", tileURLTemplates: [url], options: [.tileSize: size, .maximumZoomLevel: maxZoom, .attributionInfos: [MLNAttributionInfo(title: NSAttributedString(string: credit), url: nil)]])
            s.addSource(source)
            let l = MLNRasterStyleLayer(identifier: "\(key)-tiles", source: source)
            l.rasterOpacity = NSExpression(forConstantValue: opacity)
            if key == "imagery" { l.rasterSaturation = NSExpression(forConstantValue: -0.35); l.maximumRasterBrightness = NSExpression(forConstantValue: 0.78) }
            if key == "clouds" { l.rasterSaturation = NSExpression(forConstantValue: -1); l.rasterContrast = NSExpression(forConstantValue: 0.35) }
            // The picture of the ground lies under rain and clouds, all of them under borders and names.
            let above = ["rain-tiles", "clouds-tiles"].compactMap { s.layer(withIdentifier: $0) }
            if key == "imagery", let first = s.layers.first(where: { one in above.contains { $0.identifier == one.identifier } }) { s.insertLayer(l, below: first) }
            else if let b = s.layer(withIdentifier: "boundary_country_outline") { s.insertLayer(l, below: b) } else { s.addLayer(l) }
        case .relief(let url):
            let source = MLNRasterDEMSource(identifier: "layer-\(key)", tileURLTemplates: [url], options: [.tileSize: 256, .maximumZoomLevel: 13, .demEncoding: NSNumber(value: MLNDEMEncoding.terrarium.rawValue), .attributionInfos: [MLNAttributionInfo(title: NSAttributedString(string: "Mapzen terrain tiles"), url: nil)]])
            s.addSource(source)
            let l = MLNHillshadeStyleLayer(identifier: "\(key)-tiles", source: source)
            // MapLibre takes these two as lists, one color for each light, and stops the app on anything else.
            l.hillshadeShadowColor = NSExpression(forConstantValue: [UIColor(hex: 0x000000)]); l.hillshadeHighlightColor = NSExpression(forConstantValue: [UIColor(hex: 0x3A4A62)]); l.hillshadeAccentColor = NSExpression(forConstantValue: UIColor(hex: 0x05070B))
            l.hillshadeExaggeration = NSExpression(forConstantValue: 0.6)
            if let b = s.layer(withIdentifier: "waterway") { s.insertLayer(l, below: b) } else { s.addLayer(l) }
        }
    }
}

extension MapController: MLNMapViewDelegate {
    func mapView(_ mapView: MLNMapView, didFinishLoading style: MLNStyle) { rebuild(style); onMove?(visible) }
    func mapView(_ mapView: MLNMapView, regionDidChangeAnimated animated: Bool) {
        let c = mapView.centerCoordinate
        UserDefaults.standard.set([c.latitude, c.longitude, mapView.zoomLevel], forKey: "camera")
        onMove?(visible)
    }
}

struct MapSurface: UIViewRepresentable {
    let map: MapController, engine: Engine
    func makeUIView(context: Context) -> UIView {
        let box = UIView(frame: UIScreen.main.bounds)
        box.addSubview(engine.web)
        map.view.frame = box.bounds
        map.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        box.addSubview(map.view)
        return box
    }
    func updateUIView(_ view: UIView, context: Context) {}
}
