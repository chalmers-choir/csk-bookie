import BookieAPI
import Foundation
import SwiftUI

@main
struct BookieApp: App {
    private let client: Client? = ProcessInfo.processInfo.environment["BOOKIE_API_BASE_URL"]
        .flatMap { URL(string: $0) }
        .flatMap { url in
            guard let scheme = url.scheme, ["http", "https"].contains(scheme),
                url.host != nil
            else { return nil }

            return BookieAPI.makeClient(serverURL: url)
        }

    var body: some Scene {
        WindowGroup {
            ContentView(client: client)
        }
    }
}

private struct ContentView: View {
    let client: Client?
    @State private var status = "Ready to check the API."
    @State private var isChecking = false

    var body: some View {
        VStack(spacing: 16) {
            Text("CSK Bookie")
                .font(.largeTitle.bold())
            if let client {
                Text(status)
                    .foregroundStyle(.secondary)
                Button("Check API connection") {
                    isChecking = true
                    Task { await checkConnection(using: client) }
                }
                .disabled(isChecking)
            } else {
                Text("Set BOOKIE_API_BASE_URL in the Xcode scheme to connect to the API.")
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
            _ = try await client.getHealth().ok.body.json
            status = "API is reachable."
        } catch {
            status = "API check failed."
        }
    }
}
