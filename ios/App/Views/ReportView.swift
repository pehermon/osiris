import Charts
import OsirisCore
import SwiftUI

/// Any tool's answer.
struct ReportBody: View {
    var report: Report
    var showsTitle = true
    @Environment(AppModel.self) private var model
    var body: some View {
        VStack(alignment: .leading, spacing: 22) {
            if showsTitle, !report.title.isEmpty { Text(report.title).font(.title3.weight(.semibold)).foregroundStyle(Theme.text).textSelection(.enabled) }
            if let s = report.summary, !s.isEmpty { Text(s).font(.subheadline).foregroundStyle(Theme.text).textSelection(.enabled) }
            ForEach(Array(report.sections.enumerated()), id: \.offset) { _, s in SectionView(section: s) }
            if let s = report.source, !s.isEmpty { Text("Source: \(s)").font(.caption).foregroundStyle(Theme.muted) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

private struct SectionView: View {
    var section: ReportSection
    @State private var all = false
    private var shown: ArraySlice<ReportRow> { section.rows.prefix(all ? .max : 25) }
    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if let t = section.title, !t.isEmpty { Text(t).font(.subheadline.weight(.semibold)).foregroundStyle(Theme.muted).accessibilityAddTraits(.isHeader) }
            if let c = section.chart, c.points.count > 1 { LineChart(chart: c) }
            if let t = section.text, !t.isEmpty { Text(t).font(.subheadline).foregroundStyle(Theme.text).textSelection(.enabled) }
            if !section.rows.isEmpty {
                VStack(spacing: 0) {
                    ForEach(Array(shown.enumerated()), id: \.offset) { i, r in
                        if i > 0 { Rectangle().fill(Theme.line).frame(height: 0.5) }
                        RowView(row: r)
                    }
                }
                if section.rows.count > 25, !all { Button("Show all \(section.rows.count)") { all = true }.font(.subheadline).foregroundStyle(Theme.text).frame(minHeight: 40) }
            }
        }
    }
}

private struct RowView: View {
    var row: ReportRow
    @Environment(AppModel.self) private var model
    var body: some View {
        if let t = row.tool { NavigationLink(value: t.id == "forecast" ? Route.forecast(t.input) : Route.tool(t.id, t.input)) { line("chevron.right") }.buttonStyle(.plain) }
        else if let u = row.url.flatMap(URL.init(string:)) { Link(destination: u) { line("arrow.up.right") }.buttonStyle(.plain) }
        else if let p = row.point { Button { model.go(to: p, zoom: 6) } label: { line("mappin") }.buttonStyle(.plain) }
        else { line(nil).contextMenu { Button("Copy", systemImage: "doc.on.doc") { UIPasteboard.general.string = row.value ?? row.label } } }
    }
    private func line(_ mark: String?) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            if row.tone == .bad || row.tone == .warn { Circle().strokeBorder(Theme.burgundy, lineWidth: 1.5).background(Circle().fill(row.tone == .bad ? Theme.burgundy : .clear)).frame(width: 8, height: 8).accessibilityLabel(row.tone == .bad ? "Bad" : "Take care") }
            VStack(alignment: .leading, spacing: 2) {
                Text(row.label).foregroundStyle(row.value == nil ? Theme.text : Theme.muted)
                if let n = row.note, !n.isEmpty { Text(n).font(.footnote).foregroundStyle(Theme.muted) }
            }
            Spacer(minLength: 0)
            if let v = row.value, !v.isEmpty { Text(v).foregroundStyle(Theme.text).multilineTextAlignment(.trailing).monospacedDigit() }
            if let mark { Image(systemName: mark).font(.caption).foregroundStyle(Theme.muted).accessibilityHidden(true) }
        }
        .font(.subheadline).padding(.vertical, 10).contentShape(.rect).accessibilityElement(children: .combine)
    }
}

private struct LineChart: View {
    var chart: OsirisCore.Chart
    @State private var picked: Int?
    var body: some View {
        let low = chart.points.min() ?? 0, high = chart.points.max() ?? 1, pad = max((high - low) * 0.08, 0.0001)
        VStack(spacing: 6) {
            Charts.Chart {
                ForEach(Array(chart.points.enumerated()), id: \.offset) { i, v in
                    LineMark(x: .value("When", i), y: .value("Value", v)).foregroundStyle(Theme.text).lineStyle(StrokeStyle(lineWidth: 1.8, lineCap: .round, lineJoin: .round))
                }
                if let i = picked, chart.points.indices.contains(i) {
                    RuleMark(x: .value("When", i)).foregroundStyle(Theme.line)
                    PointMark(x: .value("When", i), y: .value("Value", chart.points[i])).foregroundStyle(Theme.burgundy)
                        .annotation(position: .top, overflowResolution: .init(x: .fit(to: .chart), y: .fit(to: .chart))) { Text(chart.points[i].formatted(.number.precision(.significantDigits(1...6)))).font(.caption.monospacedDigit()).foregroundStyle(Theme.text) }
                }
            }
            .chartYScale(domain: (low - pad)...(high + pad)).chartXScale(domain: 0...(chart.points.count - 1)).chartXAxis(.hidden).chartXSelection(value: $picked)
            .chartYAxis { AxisMarks(position: .trailing, values: .automatic(desiredCount: 4)) { AxisGridLine().foregroundStyle(Theme.line); AxisValueLabel().foregroundStyle(Theme.muted) } }
            .frame(height: 170)
            HStack { Text(chart.from); Spacer(); Text(chart.to) }.font(.caption).foregroundStyle(Theme.muted)
        }
    }
}
