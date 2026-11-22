import AuthenticationServices
import BookieDoor
import SwiftUI

#if DEBUG
    import BookieAPI
#endif

struct SignInView: View {
    let store: DoorStore
    let serverURL: URL
    @Environment(\.webAuthenticationSession) private var webAuthenticationSession
    @State private var code = ""
    @State private var hubAvailable = false
    @State private var attemptedHubSignIn = false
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
            showsCodeProgress: !attemptedHubSignIn, notice: store.notice, error: volunteerError,
            onSignIn: signIn
        ) {
            if hubAvailable {
                VStack(alignment: .leading, spacing: 12) {
                    Button(action: signInWithHub) {
                        if attemptedHubSignIn && store.isSigningIn {
                            ProgressView()
                                .accessibilityLabel("Signing in with CSK Hub")
                        } else {
                            Text("Sign in with CSK Hub")
                        }
                    }
                    .buttonStyle(.bordered)
                    .controlSize(.large)
                    .disabled(store.isSigningIn)
                    if attemptedHubSignIn, let error = store.signInError {
                        Label(error, systemImage: "exclamationmark.circle")
                            .foregroundStyle(.red)
                    }
                }
            }
            #if DEBUG
                developerTools
            #endif
        }
        .task {
            hubAvailable = await store.hubSignInAvailable()
        }
    }

    private var volunteerError: String? {
        if attemptedHubSignIn { return nil }
        #if DEBUG
            if attemptedSeededSignIn { return nil }
        #endif
        return store.signInError
    }

    private func signIn() {
        attemptedHubSignIn = false
        #if DEBUG
            attemptedSeededSignIn = false
        #endif
        let enteredCode = code
        Task { await store.signIn(code: enteredCode) }
    }

    private func signInWithHub() {
        attemptedHubSignIn = true
        codeFocused = false
        #if DEBUG
            attemptedSeededSignIn = false
        #endif

        Task {
            await store.signInWithHub { url in
                do {
                    let scheme = "se.csk.bookie.auth"
                    if #available(iOS 17.4, macOS 14.4, *) {
                        return try await webAuthenticationSession.authenticate(
                            using: url, callback: .customScheme(scheme), additionalHeaderFields: [:]
                        )
                    }
                    return try await webAuthenticationSession.authenticate(
                        using: url, callbackURLScheme: scheme)
                } catch let error as ASWebAuthenticationSessionError
                    where error.code == .canceledLogin
                {
                    return nil
                }
            }
        }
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
            attemptedHubSignIn = false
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
