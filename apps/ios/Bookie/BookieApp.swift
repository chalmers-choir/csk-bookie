import BookieAPI
import Foundation
import SwiftUI

@main
struct BookieApp: App {
    private let serverURL = BookieAPI.serverURL(
        origin: Bundle.main.object(forInfoDictionaryKey: "BookieAPIOrigin") as? String
    )

    var body: some Scene {
        WindowGroup {
            ContentView(serverURL: serverURL)
        }
    }
}

private let seededEventSlug = "winter-concert"

private struct ContentView: View {
    let serverURL: URL?
    @State private var status = "Ready to check the API."
    @State private var isChecking = false

    var body: some View {
        VStack(spacing: 16) {
            Text("CSK Bookie")
                .font(.largeTitle.bold())
            if let serverURL {
                Text(serverURL.absoluteString)
                    .font(.footnote.monospaced())
                Text(status)
                    .foregroundStyle(.secondary)
                Button("Check API connection") {
                    isChecking = true
                    Task {
                        await checkConnection(using: BookieAPI.makeClient(serverURL: serverURL))
                    }
                }
                .disabled(isChecking)
            } else {
                Text("Set BOOKIE_API_ORIGIN in Bookie/Local.xcconfig, then rebuild.")
                    .foregroundStyle(.secondary)
            }
        }
        .multilineTextAlignment(.center)
        .padding(32)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private func checkConnection(using client: Client) async {
        status = "Checking API connection…"
        defer { isChecking = false }

        do {
            let event = try await client.getPublicEvent(path: .init(slug: seededEventSlug)).ok.body
                .json
            status = "API is reachable. Read \(event.title)."
        } catch {
            if let failure = BookieAPI.networkFailure(in: error) {
                status =
                    "Can't reach the API: \(failure.localizedDescription) Check that the Mac API listens on the local network and that Local Network access is on in Settings → Privacy & Security."
            } else {
                status = "API check failed. Is the seeded \(seededEventSlug) Event available?"
            }
        }
    }
}
