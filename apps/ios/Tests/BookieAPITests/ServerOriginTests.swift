import BookieAPI
import Foundation
import HTTPTypes
import OpenAPIRuntime
import Testing

@Test(arguments: [
    "http://localhost:3000",
    "http://bookie-mac.local:3000",
    "http://192.168.1.20:3000",
    "https://bookie.example",
])
func acceptsOriginWithoutPath(origin: String) throws {
    #expect(BookieAPI.serverURL(origin: origin) == URL(string: origin))
}

@Test func dropsTrailingSlashFromOrigin() {
    #expect(
        BookieAPI.serverURL(origin: "http://bookie-mac.local:3000/")
            == URL(string: "http://bookie-mac.local:3000"))
}

@Test(arguments: [
    nil,
    "",
    "$(BOOKIE_API_ORIGIN)",
    "http:",
    "bookie-mac.local:3000",
    "https://example.org@bookie.example",
    "ftp://bookie-mac.local",
    "http://bookie-mac.local:3000/api",
    "http://bookie-mac.local:3000?debug=1",
])
func rejectsMalformedOrigin(origin: String?) {
    #expect(BookieAPI.serverURL(origin: origin) == nil)
}

@Test func exposesTheNetworkFailureBehindAGeneratedOperation() async {
    let client = BookieAPI.makeClient(
        serverURL: URL(string: "http://bookie-mac.local:3000")!,
        transport: FailingTransport()
    )

    do {
        _ = try await client.getHealth()
        Issue.record("Expected the operation to fail")
    } catch {
        #expect(BookieAPI.networkFailure(in: error)?.code == .notConnectedToInternet)
    }
}

@Test func ignoresNonNetworkFailures() {
    struct Unrelated: Error {}
    #expect(BookieAPI.networkFailure(in: Unrelated()) == nil)
}

private struct FailingTransport: ClientTransport {
    func send(
        _ request: HTTPRequest,
        body: HTTPBody?,
        baseURL: URL,
        operationID: String
    ) async throws -> (HTTPResponse, HTTPBody?) {
        throw URLError(.notConnectedToInternet)
    }
}
