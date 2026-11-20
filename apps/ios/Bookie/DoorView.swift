import BookieDoor
import SwiftUI

private enum DoorRoute: Hashable {
    case findBooking
    case booking(String)
}

struct DoorView: View {
    let store: DoorStore
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.accessibilityVoiceOverEnabled) private var voiceOver
    @State private var path: [DoorRoute] = []
    @State private var successToast: DoorResult?

    var body: some View {
        NavigationStack(path: $path) {
            ScannerPane(store: store, isActive: path.isEmpty)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background { Color.black.ignoresSafeArea() }
                .overlay {
                    DoorCameraControls {
                        header
                    } dock: {
                        dock
                    }
                }
                .overlay {
                    if duplicate != nil {
                        DoorEdgeGlow(color: Color(red: 1, green: 0.23, blue: 0.33))
                            .transition(.opacity)
                    } else if successToast != nil {
                        DoorEdgeGlow(color: Color(red: 0.30, green: 1, blue: 0.60))
                            .transition(.opacity)
                    }
                }
                .animation(reduceMotion ? nil : .easeInOut(duration: 0.22), value: duplicate != nil)
                .preferredColorScheme(path.isEmpty ? .dark : nil)
                #if os(iOS)
                    .toolbar(.hidden, for: .navigationBar)
                #endif
                .navigationDestination(for: DoorRoute.self) { route in
                    Group {
                        switch route {
                        case .findBooking:
                            FindBookingView(store: store) { path.append(.booking($0)) }
                        case .booking(let bookingId):
                            BookingDetailView(store: store, bookingId: bookingId)
                        }
                    }
                    #if os(iOS)
                        .toolbar(.visible, for: .navigationBar)
                    #endif
                }
        }
        .undoConfirmation(store: store)
        .announcesResults(of: store)
        .task(id: store.connection) {
            if store.connection == .interrupted { await store.keepReconnecting() }
        }
        .task(id: store.result) {
            await showScanFeedback()
        }
        .task(id: DuplicateTimer(result: duplicate, confirming: store.undoConfirmation != nil)) {
            await dismissDuplicateLater()
        }
        #if os(iOS)
            .sensoryFeedback(trigger: store.manualResult) { _, result in
                switch result {
                case .alreadyCheckedIn: .error
                case .paymentRequired: .warning
                default: nil
                }
            }
        #endif
        .onChange(of: path.isEmpty) { _, showingScanner in
            if !showingScanner { successToast = nil }
        }
    }

    private var duplicate: DoorResult? {
        guard path.isEmpty, case .alreadyCheckedIn = store.result else { return nil }
        return store.result
    }

    /// Clears an Already-checked-in toast after a while, unless staff are confirming its undo.
    private func dismissDuplicateLater() async {
        // VoiceOver users may need longer to reach Undo, so the toast waits for them.
        guard let result = duplicate, store.undoConfirmation == nil, !voiceOver else { return }
        do {
            try await Task.sleep(for: .seconds(6))
        } catch {
            return
        }
        if store.result == result {
            withAnimation(reduceMotion ? nil : .easeInOut(duration: 0.22)) {
                store.dismissResult()
            }
        }
    }

    private func showScanFeedback() async {
        let animation: Animation? = reduceMotion ? nil : .easeInOut(duration: 0.22)
        let result = store.result
        guard path.isEmpty, let result, result.showsToast else {
            withAnimation(animation) { successToast = nil }
            return
        }

        withAnimation(animation) { successToast = result }
        do {
            try await Task.sleep(for: .seconds(3))
            if successToast == result {
                withAnimation(animation) { successToast = nil }
                // A payment toast has nothing left to act on, so clear it for the next scan.
                if case .paid = result, store.result == result { store.dismissResult() }
            }
        } catch {
            // A new result or navigation cancels this toast's timer.
        }
    }

    private var header: some View {
        HStack(spacing: 12) {
            Button {
                Task { await store.changeEvent() }
            } label: {
                DoorFloatingLabel("Exit", icon: "xmark")
            }
            .buttonStyle(.plain)
            .disabled(!store.canChangeEvent)

            Spacer(minLength: 0)
        }
    }

    @ViewBuilder
    private var eventCard: some View {
        if let event = store.selectedEvent {
            VStack(alignment: .trailing, spacing: 3) {
                Text(event.title).font(.headline)
                    .lineLimit(2)
                    .accessibilityAddTraits(.isHeader)
                Text(DoorFormat.eventDate(event))
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
            .multilineTextAlignment(.trailing)
            .padding(.horizontal, 12)
            .padding(.vertical, 8)
            .background(.regularMaterial, in: .rect(cornerRadius: 16))
        }
    }

    private var dock: some View {
        VStack(spacing: 12) {
            if let successToast, let detail = successToast.toastDetail {
                Label {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(successToast.title).font(.headline)
                        Text(detail).font(.subheadline).foregroundStyle(.secondary)
                    }
                } icon: {
                    Image(systemName: "checkmark.circle.fill")
                        .font(.title2)
                        .foregroundStyle(.green)
                        .accessibilityHidden(true)
                }
                .padding(.horizontal, 20)
                .padding(.vertical, 12)
                .background(.regularMaterial, in: .rect(cornerRadius: 18))
                .overlay { RoundedRectangle(cornerRadius: 18).strokeBorder(.green.opacity(0.4)) }
                .accessibilityElement(children: .combine)
                .transition(.opacity)
            } else if let duplicate {
                DuplicateToast(store: store, result: duplicate)
                    .transition(.opacity)
            } else if let result = store.result {
                switch result {
                case .checkedIn, .alreadyCheckedIn, .paid:
                    EmptyView()
                default:
                    ResultCard(
                        store: store, result: result, overCamera: true, findBooking: openSearch)
                }
            }

            if store.connection == .interrupted, !isUncertain {
                ConnectionBanner(store: store)
                    .padding(14)
                    .background(.thickMaterial, in: .rect(cornerRadius: 16))
            }

            HStack(spacing: 12) {
                Button(action: openSearch) {
                    DoorFloatingLabel("Search", icon: "magnifyingglass")
                }
                .buttonStyle(.plain)

                Spacer(minLength: 12)

                eventCard
            }
        }
    }

    private var isUncertain: Bool {
        if case .uncertain = store.result { true } else { false }
    }

    private func openSearch() { path.append(.findBooking) }
}

private struct DuplicateTimer: Hashable {
    let result: DoorResult?
    let confirming: Bool
}

/// An Already-checked-in scan: who admitted the Ticket, with Undo for that check-in.
private struct DuplicateToast: View {
    let store: DoorStore
    let result: DoorResult

    private let tint = Color(red: 1, green: 0.23, blue: 0.33)

    var body: some View {
        VStack(alignment: .trailing, spacing: 10) {
            HStack(alignment: .top, spacing: 12) {
                summary
                closeButton
            }
            if let target = result.undoTarget {
                Button("Undo?") { store.requestUndo(target) }
                    .font(.subheadline.weight(.semibold))
                    .buttonStyle(.bordered)
                    .tint(tint)
                    .disabled(!store.canSubmit)
            }
        }
        .padding(.horizontal, 20)
        .padding(.vertical, 12)
        .background(.regularMaterial, in: .rect(cornerRadius: 18))
        .overlay { RoundedRectangle(cornerRadius: 18).strokeBorder(tint.opacity(0.5)) }
    }

    private var summary: some View {
        Label {
            VStack(alignment: .leading, spacing: 2) {
                Text(result.title).font(.headline)
                Text(result.message(timeZone: store.timeZone))
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
        } icon: {
            Image(systemName: "exclamationmark.circle.fill")
                .font(.title2)
                .foregroundStyle(tint)
                .accessibilityHidden(true)
        }
        .accessibilityElement(children: .combine)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var closeButton: some View {
        Button {
            store.dismissResult()
        } label: {
            Image(systemName: "xmark")
                .font(.subheadline.weight(.semibold))
                .frame(width: 32, height: 32)
                .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .foregroundStyle(.secondary)
        .accessibilityLabel("Back to scanning")
    }
}

extension DoorResult {
    /// Successful scanner outcomes that show as a toast and clear themselves.
    fileprivate var showsToast: Bool { toastDetail != nil }

    fileprivate var toastDetail: String? {
        switch self {
        case .checkedIn(let ticket, _, _): "Ticket \(ticket.number)"
        case .paid: "Go ahead and scan ticket"
        default: nil
        }
    }
}

struct DoorCameraControls<Header: View, Dock: View>: View {
    @ViewBuilder let header: () -> Header
    @ViewBuilder let dock: () -> Dock

    var body: some View {
        ViewThatFits(in: .vertical) {
            VStack(spacing: 12) {
                header()
                Spacer(minLength: 12)
                dock()
            }
            ScrollView {
                VStack(spacing: 20) {
                    header()
                    dock()
                }
            }
        }
        .padding(.horizontal, 20)
        .padding(.vertical, 8)
        .frame(maxWidth: 560)
    }
}

struct DoorFloatingLabel: View {
    let title: String
    let icon: String

    init(_ title: String, icon: String) {
        self.title = title
        self.icon = icon
    }

    var body: some View {
        Label(title, systemImage: icon)
            .font(.subheadline.weight(.semibold))
            .multilineTextAlignment(.center)
            .padding(.horizontal, 16)
            .padding(.vertical, 8)
            .frame(minHeight: 48)
            .foregroundStyle(.white)
            .background(.regularMaterial, in: .capsule)
            .overlay { Capsule().strokeBorder(.white.opacity(0.16)) }
    }
}

struct DoorEdgeGlow: View {
    let color: Color

    var body: some View {
        let edge = RoundedRectangle(cornerRadius: 54)
        edge.strokeBorder(color.opacity(0.85), lineWidth: 12)
            .blur(radius: 13)
            .overlay { edge.strokeBorder(color, lineWidth: 3) }
            .padding(3)
            .ignoresSafeArea()
            .allowsHitTesting(false)
            .accessibilityHidden(true)
    }
}

struct ConnectionBanner: View {
    let store: DoorStore

    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        let layout =
            dynamicTypeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 8))
            : AnyLayout(HStackLayout(spacing: 12))

        layout {
            Label {
                VStack(alignment: .leading, spacing: 3) {
                    Text("Bookie is unreachable")
                        .font(.subheadline.weight(.semibold))
                    Text("Check-in and payments are paused.")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                }
            } icon: {
                Image(systemName: "wifi.exclamationmark")
                    .foregroundStyle(
                        colorScheme == .dark ? .orange : Color(red: 0.55, green: 0.29, blue: 0.05)
                    )
                    .accessibilityHidden(true)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityElement(children: .combine)

            Button("Try again") { Task { await store.reconnect() } }
                .font(.subheadline.weight(.semibold))
                .buttonStyle(.bordered)
                .controlSize(.large)
                .fixedSize(horizontal: true, vertical: false)
                .disabled(store.isWorking)
        }
    }
}

extension View {
    /// Confirms an undo against the selected check-in. Scanning is held while this is open.
    func undoConfirmation(store: DoorStore) -> some View {
        let target = store.undoConfirmation
        return confirmationDialog(
            "Are you sure?",
            isPresented: Binding(
                get: { store.undoConfirmation != nil },
                set: { if !$0 { store.cancelUndo() } }
            ),
            titleVisibility: .visible,
            presenting: target
        ) { target in
            Button("Undo check-in", role: .destructive) {
                Task { await store.confirmUndo(target) }
            }
            Button("Keep check-in", role: .cancel) { store.cancelUndo() }
        } message: { target in
            Text(
                "This undoes Ticket \(target.ticketNumber)’s check-in from \(DoorFormat.time(target.checkedInAt, timeZone: store.timeZone))."
            )
        }
    }

    /// Announces each new door result to VoiceOver.
    func announcesResults(of store: DoorStore) -> some View {
        onChange(of: store.result) { _, result in
            guard let result else { return }
            AccessibilityNotification.Announcement(
                "\(result.title). \(result.message(timeZone: store.timeZone))"
            ).post()
        }
    }
}
