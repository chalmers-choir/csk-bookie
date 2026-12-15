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

    /// Returns the server URL for an HTTP(S) origin such as `http://bookie-mac.local:3000`.
    ///
    /// Returns `nil` when the value is missing, unexpanded, or includes a path or query,
    /// because generated operations already supply `/api`.
    public static func serverURL(origin: String?) -> URL? {
        guard let origin,
            var components = URLComponents(string: origin),
            let scheme = components.scheme?.lowercased(), ["http", "https"].contains(scheme),
            components.host?.isEmpty == false,
            components.user == nil, components.password == nil,
            components.query == nil, components.fragment == nil,
            ["", "/"].contains(components.path)
        else { return nil }

        components.path = ""
        return components.url
    }

    /// Returns the URL loading failure behind a generated operation error, if there is one.
    public static func networkFailure(in error: any Error) -> URLError? {
        if let error = error as? URLError { return error }
        if let error = error as? ClientError { return networkFailure(in: error.underlyingError) }
        return nil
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
