import BookieAPI
import Foundation
import HTTPTypes
import OpenAPIRuntime
import Testing

@Test(arguments: [0.0, 0.125])
func decodesPublicEventWithNullableBookingDates(fractionalSeconds: Double) async throws {
    let timestamp = fractionalSeconds == 0 ? "2026-12-25T19:00:00Z" : "2026-12-25T19:00:00.125Z"
    let client = BookieAPI.makeClient(
        serverURL: URL(string: "https://bookie.example")!,
        transport: PublicEventTransport(timestamp: timestamp)
    )

    let event = try await client.getPublicEvent(path: .init(slug: "winter-concert")).ok.body.json

    let performance = try #require(event.performances.first)
    #expect(performance.startsAt == Date(timeIntervalSince1970: 1_798_225_200 + fractionalSeconds))
    #expect(performance.bookingOpensAt == nil)
    #expect(performance.bookingClosesAt == nil)
    #expect(performance.bookingState == .open)
}

private struct PublicEventTransport: ClientTransport {
    let timestamp: String

    func send(
        _ request: HTTPRequest,
        body: HTTPBody?,
        baseURL: URL,
        operationID: String
    ) async throws -> (HTTPResponse, HTTPBody?) {
        #expect(request.method == .get)
        #expect(request.path == "/api/events/winter-concert")
        return (
            HTTPResponse(status: .ok, headerFields: [.contentType: "application/json"]),
            HTTPBody(
                """
                {
                    "slug": "winter-concert",
                    "title": "Winter Concert",
                    "summary": "",
                    "body": "",
                    "paymentNote": null,
                    "subchoirs": [],
                    "priceClasses": [{"id":"11111111-1111-4111-8111-111111111111","name":"Ordinary","onlinePriceMinor":0,"doorPriceMinor":null}],
                    "allowReservations": false,
                    "currency": "SEK",
                    "performances": [{
                        "id": "22222222-2222-4222-8222-222222222222",
                        "venue": "Gothenburg",
                        "address": "Götaplatsen 8, Göteborg",
                        "startsAt": "\(timestamp)",
                        "timeZone": "Europe/Stockholm",
                        "bookingOpensAt": null,
                        "bookingClosesAt": null,
                        "bookingState": "open",
                        "started": false
                    }]
                }
                """
            )
        )
    }
}
