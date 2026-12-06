import BookieAPI
import Foundation
import HTTPTypes
import OpenAPIRuntime
import Testing

private let eventId = "6f1c1d1e-8a3b-4c55-9a51-0d6c5b0f5a10"
private let ticketId = "1b2c3d4e-5f60-4a7b-8c9d-0e1f2a3b4c5d"
private let checkInId = "9a8b7c6d-5e4f-4a3b-9c2d-1e0f9a8b7c6d"
private let bookingId = "0f1e2d3c-4b5a-4968-8776-655443322110"
private let staffId = "aa11bb22-cc33-4d44-8e55-ff6677889900"

@Test func generatedDoorClientScansATicketAndDecodesAReplay() async throws {
    let client = BookieAPI.makeClient(
        serverURL: URL(string: "https://bookie.example")!,
        transport: DoorTransport(
            operation: "checkInTicket",
            path: "/api/staff/performances/\(eventId)/check-ins",
            status: 200,
            payload: """
                {
                    "result": "CHECKED_IN",
                    "replayed": true,
                    "bookingId": "\(bookingId)",
                    "checkIn": {"id": "\(checkInId)", "checkedInAt": "2027-12-04T17:40:00.000Z", "checkedInByStaffId": "\(staffId)"},
                    "ticket": {"id": "\(ticketId)", "number": 2, "priceClassName": "Ordinary", "checkIn": null}
                }
                """
        )
    )
    let output = try await client.checkInTicket(
        path: .init(performanceId: eventId),
        headers: .init(idempotency_hyphen_key: UUID().uuidString),
        body: .json(.init(scanCode: "opaque-code"))
    )
    let result = try output.ok.body.json
    #expect(result.result == .CHECKED_IN)
    #expect(result.replayed)
    #expect(result.checkIn.id == checkInId)
    #expect(result.ticket.number == 2)
    #expect(result.ticket.checkIn == nil)
}

@Test func generatedDoorClientDecodesAnUnpaidTicket() async throws {
    let client = BookieAPI.makeClient(
        serverURL: URL(string: "https://bookie.example")!,
        transport: DoorTransport(
            operation: "checkInTicket",
            path: "/api/staff/performances/\(eventId)/check-ins",
            status: 409,
            payload: """
                {
                    "code": "PAYMENT_REQUIRED",
                    "replayed": false,
                    "bookingId": "\(bookingId)",
                    "payment": {"state": "due", "totalDueMinor": 30000, "amountDueMinor": 30000, "currency": "SEK", "paidAt": null, "paidByStaffId": null},
                    "ticket": {"id": "\(ticketId)", "number": 1, "priceClassName": "Ordinary", "checkIn": null}
                }
                """
        )
    )
    let output = try await client.checkInTicket(
        path: .init(performanceId: eventId),
        headers: .init(idempotency_hyphen_key: UUID().uuidString),
        body: .json(.init(ticketId: ticketId))
    )
    guard case .PAYMENT_REQUIRED(let unpaid) = try output.conflict.body.json else {
        Issue.record("Expected PAYMENT_REQUIRED")
        return
    }
    #expect(unpaid.payment.state == .due)
    #expect(unpaid.payment.amountDueMinor == 30000)
}

@Test func generatedDoorClientDecodesAStaleUndo() async throws {
    let client = BookieAPI.makeClient(
        serverURL: URL(string: "https://bookie.example")!,
        transport: DoorTransport(
            operation: "undoCheckIn",
            path: "/api/staff/performances/\(eventId)/check-ins/\(checkInId)/undo",
            status: 409,
            payload: """
                {
                    "code": "STALE_CHECK_IN",
                    "replayed": false,
                    "ticket": {
                        "id": "\(ticketId)",
                        "number": 1,
                        "priceClassName": "Ordinary",
                        "checkIn": {"id": "\(staffId)", "checkedInAt": "2027-12-04T17:45:00Z", "checkedInByStaffId": "\(staffId)"}
                    }
                }
                """
        )
    )
    let output = try await client.undoCheckIn(
        path: .init(performanceId: eventId, checkInId: checkInId),
        headers: .init(idempotency_hyphen_key: UUID().uuidString)
    )
    guard case .STALE_CHECK_IN(let stale) = try output.conflict.body.json else {
        Issue.record("Expected STALE_CHECK_IN")
        return
    }
    #expect(stale.ticket.checkIn?.checkedInByStaffId == staffId)
}

private struct DoorTransport: ClientTransport {
    let operation: String
    let path: String
    let status: Int
    let payload: String

    func send(
        _ request: HTTPRequest,
        body: HTTPBody?,
        baseURL: URL,
        operationID: String
    ) async throws -> (HTTPResponse, HTTPBody?) {
        #expect(operationID == operation)
        #expect(request.method == .post)
        #expect(request.path == path)
        let keyHeader = try #require(HTTPField.Name("Idempotency-Key"))
        #expect(request.headerFields[keyHeader] != nil)
        return (
            HTTPResponse(
                status: .init(code: status),
                headerFields: [.contentType: "application/json"]
            ),
            HTTPBody(payload)
        )
    }
}
