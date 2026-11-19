import BookieAPI
import Foundation
import HTTPTypes
import OpenAPIRuntime
import Testing

@Test(arguments: [201, 200, 409])
func generatedBookingClientSendsTheAttemptAndDecodesTheResponse(status: Int) async throws {
    let key = UUID().uuidString
    let client = BookieAPI.makeClient(
        serverURL: URL(string: "https://bookie.example")!,
        transport: PublicBookingTransport(key: key, status: status)
    )
    let output = try await client.createPublicBooking(
        path: .init(slug: "winter-concert"),
        headers: .init(idempotency_hyphen_key: key),
        body: .json(
            .init(
                name: "Ada Lind",
                email: "ada@example.com",
                quantity: 2,
                quote: .init(unitPriceMinor: 12500, currency: "SEK"),
                deliveryLocale: .en
            )
        )
    )

    if status == 409 {
        let conflict = try output.conflict.body.json
        guard case .PRICE_CHANGED(let quote) = conflict else {
            Issue.record("Expected the current quote on a price conflict")
            return
        }
        #expect(quote.unitPriceMinor == 15000)
        #expect(quote.totalDueMinor == 30000)
        #expect(quote.currency == "SEK")
    } else {
        let receipt = try status == 201 ? output.created.body.json : output.ok.body.json
        #expect(receipt.bookingReference == "4BQX8JKMY7")
        #expect(receipt.ticketCount == 2)
        #expect(receipt.totalDueMinor == 25000)
        #expect(receipt.email == "ada@example.com")
        #expect(receipt.event.slug == "winter-concert")
    }
}

private struct PublicBookingTransport: ClientTransport {
    let key: String
    let status: Int

    func send(
        _ request: HTTPRequest,
        body: HTTPBody?,
        baseURL: URL,
        operationID: String
    ) async throws -> (HTTPResponse, HTTPBody?) {
        #expect(operationID == "createPublicBooking")
        #expect(request.method == .post)
        #expect(request.path == "/api/events/winter-concert/bookings")
        let keyHeader = try #require(HTTPField.Name("Idempotency-Key"))
        #expect(request.headerFields[keyHeader] == key)
        let body = try #require(body)
        let data = try await Data(collecting: body, upTo: 1024)
        let input = try JSONDecoder().decode(Components.Schemas.PublicBookingInput.self, from: data)
        #expect(input.quantity == 2)
        #expect(input.quote.unitPriceMinor == 12500)
        #expect(input.deliveryLocale == .en)

        let payload: HTTPBody
        if status == 409 {
            payload = HTTPBody(
                """
                {"code":"PRICE_CHANGED","unitPriceMinor":15000,"totalDueMinor":30000,"currency":"SEK"}
                """
            )
        } else {
            payload = HTTPBody(
                """
                {
                    "bookingReference": "4BQX8JKMY7",
                    "ticketCount": 2,
                    "unitPriceMinor": 12500,
                    "totalDueMinor": 25000,
                    "currency": "SEK",
                    "email": "ada@example.com",
                    "event": {
                        "slug": "winter-concert",
                        "startsAt": "2027-02-12T18:00:00.125Z",
                        "timeZone": "Europe/Stockholm",
                        "venue": "Concert Hall"
                    }
                }
                """
            )
        }
        return (
            HTTPResponse(
                status: .init(code: status),
                headerFields: [.contentType: "application/json", .cacheControl: "no-store"]
            ),
            payload
        )
    }
}
