import BookieAPI
import Foundation
import HTTPTypes
import OpenAPIRuntime
import Testing

private let staffId = "aa11bb22-cc33-4d44-8e55-ff6677889900"

@Test
func generatedStaffClientUsesBearerSession() async throws {
    let origin = URL(string: "https://bookie.example")!
    let transport = StaffSessionTransport()
    let client = BookieAPI.makeClient(serverURL: origin, transport: transport)
    let signIn = try await client.signInLocalStaff(
        body: .json(.init(role: .door, transport: .bearer))
    )
    .ok.body.json
    #expect(signIn.role == .door)
    let token = try #require(signIn.token)

    let authenticatedClient = BookieAPI.makeClient(
        serverURL: origin,
        transport: transport,
        middlewares: [BearerSession(token: token)]
    )
    let assignment = try await authenticatedClient.getStaffSession().ok.body.json
    #expect(assignment.role == .door)
    #expect(assignment.staffId == staffId)
}

private struct BearerSession: ClientMiddleware {
    let token: String

    func intercept(
        _ request: HTTPRequest,
        body: HTTPBody?,
        baseURL: URL,
        operationID: String,
        next: @Sendable (HTTPRequest, HTTPBody?, URL) async throws -> (HTTPResponse, HTTPBody?)
    ) async throws -> (HTTPResponse, HTTPBody?) {
        var authenticatedRequest = request
        authenticatedRequest.headerFields[.authorization] = "Bearer \(token)"
        return try await next(authenticatedRequest, body, baseURL)
    }
}

private struct StaffSessionTransport: ClientTransport {
    func send(
        _ request: HTTPRequest,
        body: HTTPBody?,
        baseURL: URL,
        operationID: String
    ) async throws -> (HTTPResponse, HTTPBody?) {
        let payload: HTTPBody
        if operationID == "signInLocalStaff" {
            #expect(request.method == .post)
            #expect(request.path == "/api/staff/dev/sign-in")
            let body = try #require(body)
            let data = try await Data(collecting: body, upTo: 1024)
            let fields = try JSONDecoder().decode([String: String].self, from: data)
            #expect(fields == ["role": "door", "transport": "bearer"])
            payload = HTTPBody(#"{"role":"door","token":"test-token"}"#)
        } else {
            #expect(request.method == .get)
            #expect(request.path == "/api/staff/session")
            #expect(request.headerFields[.authorization] == "Bearer test-token")
            payload = HTTPBody(#"{"role":"door","staffId":"\#(staffId)"}"#)
        }

        return (
            HTTPResponse(status: .ok, headerFields: [.contentType: "application/json"]), payload
        )
    }
}
