import Foundation
import OpenAPIRuntime
import OpenAPIURLSession

public enum BookieAPI {
    public static func makeClient(
        serverURL: URL,
        transport: any ClientTransport = URLSessionTransport(),
        middlewares: [any ClientMiddleware] = []
    ) -> Client {
        Client(
            serverURL: serverURL,
            configuration: .init(dateTranscoder: BookieDateTranscoder()),
            transport: transport,
            middlewares: middlewares
        )
    }
}

private struct BookieDateTranscoder: DateTranscoder {
    private let fractionalSeconds = ISO8601DateTranscoder.iso8601WithFractionalSeconds
    private let wholeSeconds = ISO8601DateTranscoder.iso8601

    func encode(_ date: Date) throws -> String {
        try fractionalSeconds.encode(date)
    }

    func decode(_ dateString: String) throws -> Date {
        if let date = try? fractionalSeconds.decode(dateString) {
            return date
        }
        return try wholeSeconds.decode(dateString)
    }
}
