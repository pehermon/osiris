import ActivityKit
import OsirisCore
import SwiftUI
import WidgetKit

@main struct OsirisWidgets: WidgetBundle { var body: some Widget { FollowWidget() } }

private enum Tone {
    static let ink = Color(red: 0.02, green: 0.027, blue: 0.043), text = Color(red: 0.87, green: 0.89, blue: 0.93), muted = Color(red: 0.55, green: 0.6, blue: 0.67)
    /// Bright enough to be seen on the island's pure black.
    static let burgundy = Color(red: 0.72, green: 0.19, blue: 0.34)
}

/// The followed flight or pass. The system draws the countdown and the bar itself,
/// so they go on moving while the app is closed.
struct FollowWidget: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: FollowAttributes.self) { c in
            VStack(alignment: .leading, spacing: 10) {
                HStack { Label(c.attributes.title, systemImage: symbol(c.attributes.kind)).font(.headline).foregroundStyle(Tone.text).lineLimit(1); Spacer(); Countdown(state: c.state, over: c.isStale).font(.headline.monospacedDigit()) }
                Along(state: c.state, over: c.isStale)
                HStack { Text(c.state.from); Spacer(); Text(c.state.to) }.font(.subheadline.weight(.semibold)).foregroundStyle(Tone.text)
                Text(c.isStale ? c.state.after : c.state.note).font(.footnote).foregroundStyle(Tone.muted).lineLimit(2)
            }
            .padding(16).activityBackgroundTint(Tone.ink).activitySystemActionForegroundColor(Tone.text).widgetURL(URL(string: "osiris://follow"))
        } dynamicIsland: { c in
            DynamicIsland {
                DynamicIslandExpandedRegion(.leading) { Text(c.state.from).font(.title3.weight(.semibold)).foregroundStyle(Tone.text).minimumScaleFactor(0.6).lineLimit(1).padding(.leading, 6) }
                DynamicIslandExpandedRegion(.trailing) { Text(c.state.to).font(.title3.weight(.semibold)).foregroundStyle(Tone.text).minimumScaleFactor(0.6).lineLimit(1).padding(.trailing, 6) }
                DynamicIslandExpandedRegion(.center) { Text(c.attributes.title).font(.subheadline).foregroundStyle(Tone.muted).lineLimit(1) }
                DynamicIslandExpandedRegion(.bottom) {
                    VStack(spacing: 8) {
                        Along(state: c.state, over: c.isStale)
                        HStack(alignment: .firstTextBaseline) {
                            Text(c.isStale ? c.state.after : c.state.note).font(.footnote).foregroundStyle(Tone.muted).lineLimit(2)
                            Spacer()
                            Countdown(state: c.state, over: c.isStale).font(.subheadline.weight(.semibold).monospacedDigit())
                        }
                    }.padding(.horizontal, 6)
                }
            } compactLeading: {
                Image(systemName: symbol(c.attributes.kind)).foregroundStyle(Tone.burgundy)
            } compactTrailing: {
                Countdown(state: c.state, over: c.isStale).font(.caption.weight(.semibold).monospacedDigit()).frame(maxWidth: 58)
            } minimal: {
                Image(systemName: symbol(c.attributes.kind)).foregroundStyle(Tone.burgundy)
            }
            .keylineTint(Tone.burgundy).widgetURL(URL(string: "osiris://follow"))
        }
    }
    private func symbol(_ k: FollowKind) -> String { k == .flight ? "airplane" : "moon.stars" }
}

private struct Countdown: View {
    var state: FollowState, over: Bool
    var body: some View {
        if over { Text("Now").foregroundStyle(Tone.text) }
        else { Text(timerInterval: state.updated...max(state.end, state.updated.addingTimeInterval(1)), countsDown: true).multilineTextAlignment(.trailing).foregroundStyle(Tone.text).frame(maxWidth: 90, alignment: .trailing) }
    }
}
private struct Along: View {
    var state: FollowState, over: Bool
    var body: some View {
        if over { ProgressView(value: 1).tint(Tone.burgundy).labelsHidden() }
        else { ProgressView(timerInterval: state.start...max(state.end, state.start.addingTimeInterval(1)), countsDown: false, label: { EmptyView() }, currentValueLabel: { EmptyView() }).tint(Tone.burgundy) }
    }
}
