import BookieDoor
import SwiftUI

private enum DoorRoute: Hashable {
    case findBooking
    case booking(String)
}

struct DoorView: View {
    let store: DoorStore
    @State private var path: [DoorRoute] = []

    var body: some View {
        NavigationStack(path: $path) {
            VStack(spacing: 0) {
                ConnectionBanner(store: store)
                ScannerPane(store: store, isActive: path.isEmpty)
                    .frame(maxHeight: .infinity)
                if let result = store.result {
                    ResultCard(store: store, result: result) {
                        path.append(.findBooking)
                    }
                    .padding()
                }
                Button {
                    path.append(.findBooking)
                } label: {
                    Label("Find Booking", systemImage: "magnifyingglass")
                        .frame(maxWidth: .infinity)
                }
                .buttonStyle(.bordered)
                .controlSize(.large)
                .padding([.horizontal, .bottom])
            }
            .safeAreaInset(edge: .top) { EventHeader(store: store) }
            .navigationTitle("Door")
            #if os(iOS)
                .navigationBarTitleDisplayMode(.inline)
            #endif
            .toolbar { DoorToolbar(store: store) }
            .navigationDestination(for: DoorRoute.self) { route in
                switch route {
                case .findBooking:
                    FindBookingView(store: store) { path.append(.booking($0)) }
                case .booking(let bookingId):
                    BookingDetailView(store: store, bookingId: bookingId)
                }
            }
        }
        .undoConfirmation(store: store)
        .announcesResults(of: store)
        .task(id: store.connection) {
            if store.connection == .interrupted { await store.keepReconnecting() }
        }
    }
}

/// Keeps the selected Event's name and date visible during door work.
struct EventHeader: View {
    let store: DoorStore

    var body: some View {
        if let event = store.selectedEvent {
            VStack(alignment: .leading, spacing: 2) {
                Text(event.title).font(.headline)
                Text(DoorFormat.eventDate(event)).font(.subheadline).foregroundStyle(.secondary)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal)
            .padding(.vertical, 8)
            .background(.bar)
            .accessibilityElement(children: .combine)
            .accessibilityAddTraits(.isHeader)
        }
    }
}

struct DoorToolbar: ToolbarContent {
    let store: DoorStore

    var body: some ToolbarContent {
        ToolbarItem(placement: .cancellationAction) {
            Button("Change Event") { Task { await store.changeEvent() } }
                .disabled(!store.canChangeEvent)
        }
        ToolbarItem(placement: .primaryAction) {
            Menu {
                Button("Sign out", role: .destructive) { Task { await store.signOut() } }
            } label: {
                Label("Account", systemImage: "person.crop.circle")
            }
        }
    }
}

struct ConnectionBanner: View {
    let store: DoorStore

    var body: some View {
        if store.connection == .interrupted {
            HStack {
                Label(
                    "Bookie can't be reached. Scanning and payments are paused.",
                    systemImage: "wifi.exclamationmark")
                Spacer()
                Button("Try now") { Task { await store.reconnect() } }
                    .disabled(store.isWorking)
            }
            .font(.callout)
            .padding()
            .frame(maxWidth: .infinity)
            .background(.orange.opacity(0.2))
        }
    }
}

extension View {
    /// Confirms an undo against the selected check-in. Scanning is held while this is open.
    func undoConfirmation(store: DoorStore) -> some View {
        let target = store.undoConfirmation
        return confirmationDialog(
            "Undo check-in?",
            isPresented: Binding(
                get: { store.undoConfirmation != nil },
                set: { if !$0 { store.cancelUndo() } }
            ),
            titleVisibility: .visible,
            presenting: target
        ) { _ in
            Button("Undo check-in", role: .destructive) { Task { await store.confirmUndo() } }
            Button("Keep check-in", role: .cancel) { store.cancelUndo() }
        } message: { target in
            Text(
                "Ticket \(target.ticketNumber) was checked in at \(DoorFormat.time(target.checkedInAt, timeZone: store.timeZone))."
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
