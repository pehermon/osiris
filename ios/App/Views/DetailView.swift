import OsirisCore
import SwiftUI

/// The card of one thing: what it is, where it is going, and what can be done with it.
struct DetailView: View {
    @Environment(AppModel.self) private var model
    var body: some View {
        ScrollView {
            if let d = model.detail { DetailCard(detail: d).padding(.horizontal, 18).padding(.bottom, 30) }
            else if let e = model.pickError { ContentUnavailableView("Not available", systemImage: "eye.slash", description: Text(e)).padding(.top, 20) }
            else { ProgressView().padding(.top, 60).frame(maxWidth: .infinity) }
        }
        .background(Theme.panel)
        .toolbar { ToolbarItem(placement: .topBarLeading) { if let d = model.detail { Heading(kind: d.kind, title: d.title, poi: d.poi == true) } } }
        .navigationBarTitleDisplayMode(.inline)
    }
}

private struct Heading: View {
    var kind: String, title: String, poi: Bool
    var body: some View {
        HStack(spacing: 8) {
            PoiDot(on: poi)
            Text(title).font(.headline).foregroundStyle(Theme.text).lineLimit(1).frame(maxWidth: 250, alignment: .leading)
        }.accessibilityAddTraits(.isHeader)
    }
}

private struct DetailCard: View {
    var detail: Detail
    @Environment(AppModel.self) private var model
    @Environment(Follower.self) private var follower
    @State private var problem: String?
    @State private var working = false

    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            if detail.title.count > 26 { Text(detail.title).font(.headline).foregroundStyle(Theme.text) }
            if !detail.note.isEmpty { Text(detail.note).font(.subheadline).foregroundStyle(Theme.muted) }
            if let c = detail.camera { CameraView(camera: c) }
            if let r = model.more?.route { RouteLine(route: r) }
            actions
            if let p = problem ?? (model.isFollowed(detail) ? follower.note : nil) { PlainNote(text: p) }
            if let p = model.more?.passes, !p.isEmpty { PassesView(passes: p) }
            if let t = detail.text, !t.isEmpty { Text(t).font(.subheadline).foregroundStyle(Theme.text).textSelection(.enabled) }
            if let i = detail.image.flatMap(URL.init), detail.camera == nil {
                AsyncImage(url: i) { $0.resizable().scaledToFit() } placeholder: { Color.clear.frame(height: 1) }.clipShape(.rect(cornerRadius: 12)).accessibilityHidden(true)
            }
            FactGrid(facts: detail.facts + (model.more?.facts ?? []))
            if model.loadingMore { HStack(spacing: 8) { ProgressView().controlSize(.small); Text(detail.follow == .flight ? "Looking for its route" : "Working out its passes") }.font(.footnote).foregroundStyle(Theme.muted) }
            ForEach(detail.links, id: \.self) { l in if let u = URL(string: l.url) { Link(destination: u) { HStack { Text(l.label); Spacer(); Image(systemName: "arrow.up.right").font(.footnote) }.foregroundStyle(Theme.text).frame(minHeight: 36) } } }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var actions: some View {
        HStack(spacing: 10) {
            if detail.follow != nil {
                let on = model.isFollowed(detail)
                Button {
                    problem = nil
                    Task {
                        if on { await follower.stop(); return }
                        working = true
                        do { try await model.follow() } catch { problem = error.localizedDescription }
                        working = false
                    }
                } label: {
                    if working { ProgressView().controlSize(.small) } else { Label(on ? "Stop" : detail.follow == .flight ? "Follow" : "Next pass", systemImage: on ? "bell.slash" : "bell") }
                }.buttonStyle(QuietButton()).disabled(working || (detail.follow == .flight && model.loadingMore)).accessibilityIdentifier("follow")
            }
            Button { toggleSaved() } label: { Label(model.isSaved(detail.point) == nil ? "Save" : "Saved", systemImage: model.isSaved(detail.point) == nil ? "bookmark" : "bookmark.fill") }.buttonStyle(QuietButton())
            ShareLink(item: "\(detail.title), \(detail.note)\nhttps://maps.apple.com/?ll=\(detail.lat),\(detail.lng)") { Label("Share", systemImage: "square.and.arrow.up") }.buttonStyle(QuietButton())
        }
    }
    private func toggleSaved() {
        if let s = model.isSaved(detail.point) { model.forget(s) } else { model.save(SavedPlace(name: detail.title, lat: detail.lat, lng: detail.lng, alerts: false)) }
    }
}

struct FactGrid: View {
    var facts: [Fact]
    var body: some View {
        VStack(spacing: 0) {
            ForEach(Array(facts.enumerated()), id: \.offset) { i, f in
                if i > 0 { Rectangle().fill(Theme.line).frame(height: 0.5) }
                HStack(alignment: .firstTextBaseline, spacing: 16) {
                    Text(f.label).foregroundStyle(Theme.muted)
                    Spacer(minLength: 0)
                    Text(f.value).foregroundStyle(Theme.text).multilineTextAlignment(.trailing).textSelection(.enabled)
                }
                .font(.subheadline).padding(.vertical, 10).accessibilityElement(children: .combine)
            }
        }
    }
}

/// From, to, how far along, and when it lands.
private struct RouteLine: View {
    var route: FlightRoute
    var body: some View {
        VStack(spacing: 8) {
            HStack(alignment: .firstTextBaseline) {
                Text(route.from.code).font(.title2.weight(.semibold))
                Spacer()
                Text("Lands \(route.lands.date.formatted(date: .omitted, time: .shortened))").font(.subheadline).foregroundStyle(Theme.muted)
                Spacer()
                Text(route.to.code).font(.title2.weight(.semibold))
            }.foregroundStyle(Theme.text)
            GeometryReader { g in
                let x = g.size.width * min(1, max(0, route.done))
                Capsule().fill(Theme.line).frame(height: 3).frame(maxHeight: .infinity)
                Capsule().fill(Theme.muted).frame(width: x, height: 3).frame(maxHeight: .infinity, alignment: .center)
                Image(systemName: "airplane").font(.footnote).foregroundStyle(Theme.text).background(Theme.panel).position(x: min(g.size.width - 8, max(8, x)), y: g.size.height / 2)
            }.frame(height: 18)
            HStack {
                Text(route.from.city); Spacer(); Text("\(Int(route.left).formatted()) km left"); Spacer(); Text(route.to.city)
            }.font(.footnote).foregroundStyle(Theme.muted).lineLimit(1)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("From \(route.from.city) to \(route.to.city), \(Int(route.left)) kilometers left, lands around \(route.lands.date.formatted(date: .omitted, time: .shortened)) your time")
    }
}

private struct PassesView: View {
    var passes: [Pass]
    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("Passes over you").font(.subheadline.weight(.semibold)).foregroundStyle(Theme.text)
            ForEach(passes.prefix(5)) { p in
                HStack(spacing: 10) {
                    PoiDot(on: p.visible)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(p.start.date.formatted(.dateTime.weekday(.abbreviated).day().month(.abbreviated).hour().minute())).foregroundStyle(Theme.text)
                        Text("From the \(p.from) to the \(p.to)").foregroundStyle(Theme.muted)
                    }
                    Spacer()
                    VStack(alignment: .trailing, spacing: 2) { Text("\(Int(p.height))° high").foregroundStyle(Theme.text); Text(p.visible ? "Visible" : "Not lit").foregroundStyle(Theme.muted) }
                }.font(.footnote).accessibilityElement(children: .combine)
            }
        }
    }
}

/// What is here: a long press on the map.
struct SpotView: View {
    var point: Point
    @Environment(AppModel.self) private var model
    @State private var report: Report?
    @State private var error: String?
    @State private var name = ""
    @State private var naming = false
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                Text(point.spoken).font(.subheadline.monospacedDigit()).foregroundStyle(Theme.muted).textSelection(.enabled)
                HStack(spacing: 10) {
                    if let s = model.isSaved(point) { Button { model.forget(s) } label: { Label("Saved", systemImage: "bookmark.fill") }.buttonStyle(QuietButton()) }
                    else { Button { name = report?.title ?? ""; naming = true } label: { Label("Save", systemImage: "bookmark") }.buttonStyle(QuietButton()) }
                    Button { if let u = URL(string: "https://maps.apple.com/?daddr=\(point.lat),\(point.lng)") { UIApplication.shared.open(u) } } label: { Label("Directions", systemImage: "arrow.triangle.turn.up.right.diamond") }.buttonStyle(QuietButton())
                }
                if let report { ReportBody(report: report, showsTitle: false) } else if let error { PlainNote(text: error) } else { ProgressView().frame(maxWidth: .infinity).padding(.top, 20) }
            }.padding(.horizontal, 18).padding(.bottom, 30)
        }
        .background(Theme.panel).navigationTitle(report?.title ?? "What is here").navigationBarTitleDisplayMode(.inline)
        .task { do { report = try await model.engine.call("dossier", point.arguments) } catch { self.error = error.localizedDescription } }
        .alert("Name this place", isPresented: $naming) {
            TextField("Name", text: $name)
            Button("Save") { model.save(SavedPlace(name: name.isEmpty ? point.spoken : name, lat: point.lat, lng: point.lng)) }
            Button("Cancel", role: .cancel) {}
        }
    }
}
