import BookieAPI
import BookieDoor
import Foundation
import SwiftUI

@main
struct BookieApp: App {
    private let serverURL = BookieAPI.serverURL(
        origin: Bundle.main.object(forInfoDictionaryKey: "BookieAPIOrigin") as? String
    )

    var body: some Scene {
        WindowGroup {
            if let serverURL {
                RootView(serverURL: serverURL)
            } else {
                ContentUnavailableView(
                    "No API origin",
                    systemImage: "network.slash",
                    description: Text(
                        "Set BOOKIE_API_ORIGIN in Bookie/Local.xcconfig, then rebuild.")
                )
            }
        }
    }
}

private struct RootView: View {
    let serverURL: URL
    @State private var store: DoorStore
    @State private var isRestoring = true
    @State private var scannerVisit: UUID?
    @State private var scannerRequest: UUID?
    #if os(iOS)
        @Environment(\.scenePhase) private var scenePhase
        @State private var doorActivity: DoorActivityController
        private let scannerLaunch = ScannerLaunch.shared
        private let selectionKey = "scannerEventSelection"
    #endif

    init(serverURL: URL) {
        self.serverURL = serverURL
        #if os(iOS)
            let scanHaptics = ScanHaptics()
            let store = DoorStore(
                serverURL: serverURL, credentials: KeychainCredentialStore(),
                onScanFeedback: scanHaptics.play)
            _store = State(initialValue: store)
            _doorActivity = State(initialValue: DoorActivityController(store: store))
        #else
            _store = State(
                initialValue: DoorStore(
                    serverURL: serverURL, credentials: KeychainCredentialStore()))
        #endif
    }

    var body: some View {
        #if os(iOS)
            let request = pendingScannerRequest
        #endif
        ZStack {
            if isRestoring {
                ProgressView("Checking your session…")
            } else {
                doorContent
            }
        }
        .task {
            guard isRestoring else { return }
            await store.start()
            #if os(iOS)
                await doorActivity.restore()
            #endif
            store.openOnlyAssignedPerformance()
            isRestoring = false
        }
        #if os(iOS)
            .onChange(of: scenePhase, initial: true) { _, phase in
                doorActivity.setForeground(phase == .active)
            }
            .onChange(of: store.doorVisitID) { _, _ in
                rememberEventSelection()
                doorActivity.refresh()
            }
            .onChange(of: store.doorStatusRevision) { _, _ in doorActivity.refresh() }
            .onChange(of: store.phase) { _, phase in
                if phase == .signedOut { UserDefaults.standard.removeObject(forKey: selectionKey) }
            }
            .task(id: request) {
                if let request { await openScanner(request) }
            }
            .onOpenURL { url in
                if url == DoorActivityAttributes.link { doorActivity.refresh() }
            }
        #endif
    }

    #if os(iOS)
        private var pendingScannerRequest: UUID? {
            guard !isRestoring, scenePhase == .active, !store.isWorking, !store.isLoadingEvents,
                store.phase != .starting, store.phase != .unreachable
            else { return nil }
            return scannerLaunch.request
        }

        private func openScanner(_ request: UUID) async {
            let selection = UserDefaults.standard.dictionary(forKey: selectionKey)
            let rememberedEventID: String? =
                if let staffID = store.identity?.staffId,
                    selection?["staffID"] as? String == staffID,
                    selection?["serverURL"] as? String == serverURL.absoluteString
                {
                    selection?["eventID"] as? String
                } else {
                    nil
                }
            let access = await store.prepareScanner(rememberedEventID: rememberedEventID)
            guard !Task.isCancelled, scannerLaunch.request == request else { return }
            scannerLaunch.request = nil
            switch access {
            case .verified:
                scannerVisit = store.doorVisitID
                scannerRequest = request
            case .noEvent:
                UserDefaults.standard.removeObject(forKey: selectionKey)
            case .unavailable:
                break
            }
        }

        private func rememberEventSelection() {
            if let staffID = store.identity?.staffId, let eventID = store.selectedEvent?.id {
                UserDefaults.standard.set(
                    [
                        "staffID": staffID, "eventID": eventID,
                        "serverURL": serverURL.absoluteString,
                    ],
                    forKey: selectionKey)
            } else {
                UserDefaults.standard.removeObject(forKey: selectionKey)
            }
        }
    #endif

    private var isOpeningScanner: Bool {
        #if os(iOS)
            scannerLaunch.request != nil
        #else
            false
        #endif
    }

    private var doorContent: some View {
        Group {
            switch store.phase {
            case .starting:
                ProgressView("Checking your session…")
            case .unreachable:
                ContentUnavailableView {
                    Label("Can't reach Bookie", systemImage: "wifi.exclamationmark")
                } description: {
                    Text("Bookie couldn't check your session. Check the connection and try again.")
                } actions: {
                    Button("Try again") { Task { await store.retryStart() } }
                        .buttonStyle(.borderedProminent)
                    Button("Sign out") { Task { await store.signOut() } }
                }
            case .signedOut:
                SignInView(store: store, serverURL: serverURL)
            case .choosingEvent:
                if store.identity?.role == .organizer {
                    OrganizerHomeView(store: store)
                } else {
                    EventPickerView(store: store)
                }
            case .atDoor:
                DoorView(
                    store: store,
                    scannerRequest: scannerVisit == store.doorVisitID ? scannerRequest : nil,
                    isOpeningScanner: isOpeningScanner)
            }
        }
    }
}
