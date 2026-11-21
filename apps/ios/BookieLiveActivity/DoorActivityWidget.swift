import ActivityKit
import SwiftUI
import WidgetKit

@main
struct BookieWidgets: WidgetBundle {
    var body: some Widget {
        DoorActivityWidget()
        if #available(iOS 18.0, *) {
            ScannerControl()
        }
    }
}

@available(iOS 18.0, *)
struct ScannerControl: ControlWidget {
    var body: some ControlWidgetConfiguration {
        StaticControlConfiguration(kind: "se.csk.bookie.open-scanner") {
            ControlWidgetButton(action: OpenScannerIntent()) {
                Label("Open Bookie Scanner", systemImage: "qrcode.viewfinder")
            }
        }
        .displayName("Open Bookie Scanner")
        .description("Open the Ticket scanner for the selected Event.")
    }
}

struct DoorActivityWidget: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: DoorActivityAttributes.self) { context in
            VStack(alignment: .leading, spacing: 8) {
                Text(context.state.title)
                    .font(.headline)
                    .lineLimit(2)
                HStack {
                    StartTime(startsAt: context.state.startsAt)
                    Spacer()
                    Label {
                        admissionCount(context.state)
                    } icon: {
                        Image(systemName: "checkmark.circle")
                    }
                    .monospacedDigit()
                }
                verification(context)
            }
            .padding()
            .widgetURL(DoorActivityAttributes.link)
        } dynamicIsland: { context in
            DynamicIsland {
                DynamicIslandExpandedRegion(.center) {
                    Text(context.state.title)
                        .font(.headline)
                        .lineLimit(1)
                }
                DynamicIslandExpandedRegion(.bottom) {
                    HStack {
                        StartTime(startsAt: context.state.startsAt)
                        Spacer()
                        admissionCount(context.state)
                            .monospacedDigit()
                    }
                    verification(context)
                }
            } compactLeading: {
                StartTime(startsAt: context.state.startsAt, compact: true)
            } compactTrailing: {
                HStack(spacing: 3) {
                    if context.isStale { staleWarning }
                    Text(context.state.checkedInCount, format: .number)
                        .monospacedDigit()
                        .accessibilityLabel("\(context.state.checkedInCount) Tickets admitted")
                }
            } minimal: {
                if context.isStale {
                    staleWarning
                } else {
                    Text(context.state.checkedInCount, format: .number)
                        .monospacedDigit()
                        .accessibilityLabel("\(context.state.checkedInCount) Tickets admitted")
                }
            }
            .widgetURL(DoorActivityAttributes.link)
        }
    }

    private var staleWarning: some View {
        Image(systemName: "exclamationmark.triangle.fill")
            .foregroundStyle(.yellow)
            .accessibilityLabel("Count may be out of date")
    }

    private func admissionCount(_ state: DoorActivityAttributes.ContentState) -> Text {
        if let total = state.reservedTicketCount {
            Text("\(state.checkedInCount) of \(total) admitted")
        } else {
            Text("\(state.checkedInCount) admitted")
        }
    }

    private func verification(_ context: ActivityViewContext<DoorActivityAttributes>) -> some View {
        HStack(spacing: 4) {
            if context.isStale {
                staleWarning
                Text("Count may be out of date ·")
            }
            Text("Verified")
            Text(context.state.verifiedAt, style: .time)
        }
        .font(.caption)
        .foregroundStyle(.secondary)
        .accessibilityElement(children: .combine)
    }
}

private struct StartTime: View {
    let startsAt: Date
    var compact = false

    var body: some View {
        let now = Date.now
        if now < startsAt {
            Text(timerInterval: now...startsAt, pauseTime: startsAt, countsDown: true)
                .monospacedDigit()
                .multilineTextAlignment(.leading)
                .accessibilityLabel("Time until scheduled start")
        } else if compact {
            Image(systemName: "clock.badge.checkmark")
                .accessibilityLabel("Scheduled start passed")
        } else {
            Text("Scheduled start passed")
        }
    }
}
