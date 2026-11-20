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
    #if os(iOS)
        @Environment(\.scenePhase) private var scenePhase
        @State private var doorActivity: DoorActivityController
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
            isRestoring = false
        }
        #if os(iOS)
            .onChange(of: scenePhase, initial: true) { _, phase in
                doorActivity.setForeground(phase == .active)
            }
            .onChange(of: store.doorVisitID) { _, _ in doorActivity.refresh() }
            .onChange(of: store.doorStatusRevision) { _, _ in doorActivity.refresh() }
            .onOpenURL { url in
                if url == DoorActivityAttributes.link { doorActivity.refresh() }
            }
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
                EventPickerView(store: store)
            case .atDoor:
                DoorView(store: store)
            }
        }
    }
}
