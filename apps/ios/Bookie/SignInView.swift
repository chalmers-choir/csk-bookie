import BookieAPI
import BookieDoor
import SwiftUI

struct SignInView: View {
    let store: DoorStore
    let serverURL: URL
    @State private var code = ""
    @State private var connectionStatus: String?

    var body: some View {
        NavigationStack {
            Form {
                if let notice = store.notice {
                    Section {
                        Label(notice, systemImage: "exclamationmark.circle")
                    }
                }

                Section {
                    TextField("Sign-in code", text: $code)
                        .textContentType(.oneTimeCode)
                        .autocorrectionDisabled()
                        #if os(iOS)
                            .textInputAutocapitalization(.characters)
                        #endif
                        .font(.body.monospaced())
                        .onSubmit(signIn)
                    Button(action: signIn) {
                        if store.isSigningIn {
                            ProgressView()
                        } else {
                            Text("Sign in")
                        }
                    }
                    .disabled(
                        store.isSigningIn || code.trimmingCharacters(in: .whitespaces).isEmpty)
                } header: {
                    Text("Volunteer sign-in")
                } footer: {
                    Text("Enter or paste the code the Organizer gave you.")
                }

                if let error = store.signInError {
                    Section {
                        Label(error, systemImage: "xmark.octagon")
                            .foregroundStyle(.red)
                    }
                }

                #if DEBUG
                    Section {
                        Button("Sign in as seeded Door Staff") {
                            Task { await store.signInSeeded(.door) }
                        }
                        Button("Sign in as seeded Organizer") {
                            Task { await store.signInSeeded(.organizer) }
                        }
                    } header: {
                        Text("Local development")
                    } footer: {
                        Text(
                            "Uses the API's seeded staff. Available only when local sign-in is enabled."
                        )
                    }
                #endif

                Section {
                    Text(serverURL.absoluteString)
                        .font(.footnote.monospaced())
                    Button("Check API connection") {
                        Task { await checkConnection() }
                    }
                    if let connectionStatus {
                        Text(connectionStatus)
                            .foregroundStyle(.secondary)
                    }
                } header: {
                    Text("API")
                }
            }
            .disabled(store.isSigningIn)
            .navigationTitle("CSK Bookie")
        }
    }

    private func signIn() {
        Task { await store.signIn(code: code) }
    }

    private func checkConnection() async {
        connectionStatus = "Checking API connection…"
        do {
            let event = try await BookieAPI.makeClient(serverURL: serverURL)
                .getPublicEvent(path: .init(slug: "winter-concert")).ok.body.json
            connectionStatus = "API is reachable. Read \(event.title)."
        } catch {
            if let failure = BookieAPI.networkFailure(in: error) {
                connectionStatus =
                    "Can't reach the API: \(failure.localizedDescription) Check that the Mac API listens on the local network and that Local Network access is on in Settings → Privacy & Security."
            } else {
                connectionStatus = "API check failed. Is the seeded winter-concert Event available?"
            }
        }
    }
}
