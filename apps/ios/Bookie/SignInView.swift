import BookieDoor
import SwiftUI

#if DEBUG
    import BookieAPI
#endif

struct SignInView: View {
    let store: DoorStore
    let serverURL: URL
    @State private var code = ""
    @FocusState private var codeFocused: Bool

    #if DEBUG
        @State private var developerToolsExpanded = false
        @State private var isCheckingConnection = false
        @State private var connectionStatus: String?
        @State private var attemptedSeededSignIn = false
    #endif

    var body: some View {
        StaffPassSignIn(
            code: $code, codeFocused: $codeFocused, isSigningIn: store.isSigningIn,
            notice: store.notice, error: volunteerError, onSignIn: signIn
        ) {
            #if DEBUG
                developerTools
            #endif
        }
    }

    private var volunteerError: String? {
        #if DEBUG
            if attemptedSeededSignIn { return nil }
        #endif
        return store.signInError
    }

    private func signIn() {
        #if DEBUG
            attemptedSeededSignIn = false
        #endif
        let enteredCode = code
        Task { await store.signIn(code: enteredCode) }
    }

    #if DEBUG
        private var developerTools: some View {
            DisclosureGroup("Developer tools", isExpanded: $developerToolsExpanded) {
                VStack(alignment: .leading, spacing: 12) {
                    Button("Sign in as seeded Door Staff") { signInSeeded(.door) }
                    Button("Sign in as seeded Organizer") { signInSeeded(.organizer) }
                    if attemptedSeededSignIn, let error = store.signInError {
                        Label(error, systemImage: "exclamationmark.circle")
                            .foregroundStyle(.red)
                    }
                    Divider()
                    Text(serverURL.absoluteString)
                        .font(.caption.monospaced())
                        .foregroundStyle(.secondary)
                        .textSelection(.enabled)
                    Button("Check API connection") {
                        Task { await checkConnection() }
                    }
                    .disabled(isCheckingConnection)
                    if let connectionStatus {
                        Text(connectionStatus)
                            .foregroundStyle(.secondary)
                    }
                }
                .padding(.top, 12)
                .frame(maxWidth: .infinity, alignment: .leading)
                .disabled(store.isSigningIn)
            }
            .font(.footnote)
        }

        private func signInSeeded(_ role: StaffRole) {
            attemptedSeededSignIn = true
            codeFocused = false
            Task { await store.signInSeeded(role) }
        }

        private func checkConnection() async {
            guard !isCheckingConnection else { return }
            isCheckingConnection = true
            connectionStatus = "Checking API connection…"
            defer { isCheckingConnection = false }
            do {
                let event = try await BookieAPI.makeClient(serverURL: serverURL)
                    .getPublicEvent(path: .init(slug: "winter-concert")).ok.body.json
                connectionStatus = "API is reachable. Read \(event.title)."
            } catch {
                if let failure = BookieAPI.networkFailure(in: error) {
                    connectionStatus =
                        "Can't reach the API: \(failure.localizedDescription) Check that the Mac API listens on the local network and that Local Network access is on in Settings → Privacy & Security."
                } else {
                    connectionStatus =
                        "API check failed. Is the seeded winter-concert Event available?"
                }
            }
        }
    #endif
}
