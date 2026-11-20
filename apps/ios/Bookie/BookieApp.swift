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

    init(serverURL: URL) {
        self.serverURL = serverURL
        #if os(iOS)
            let scanHaptics = ScanHaptics()
            _store = State(
                initialValue: DoorStore(
                    serverURL: serverURL, credentials: KeychainCredentialStore(),
                    onScanFeedback: scanHaptics.play))
        #else
            _store = State(
                initialValue: DoorStore(
                    serverURL: serverURL, credentials: KeychainCredentialStore()))
        #endif
    }

    var body: some View {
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
        .task { await store.start() }
    }
}
