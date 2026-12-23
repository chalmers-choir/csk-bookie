import BookieAPI
import Foundation
import Testing

@Test func decodesSeparateGuestAndDemoPayments() throws {
    let json = """
        {"liveEnabled":true,"demoEnabled":true,"hasMore":false,
        "payments":[{"id":"8095bbf3-48df-4456-b22e-c5069872dd61","paymentId":"tr_live",
        "createdAt":"2026-12-12T12:00:00Z","status":"needs_review","title":"Winter",
        "startsAt":"2026-12-24T19:00:00Z","reference":null,"totalMinor":12500}],
        "demos":[{"id":"ca9cfaed-26b2-4e7e-9bcb-3cae6986695a","paymentId":"tr_demo",
        "createdAt":"2026-12-12T11:00:00Z","webhookAt":null,"status":"open","unitMinor":9500,"quantity":2}],
        "exceptions":{"checkoutsNeedingReview":1,"deliveriesNeedingAttention":0,
        "bookings":[{"bookingId":"5f0c3f4e-9d43-4c55-8a0e-2b9a1c1f7d10",
        "performanceId":"0b6a9d3e-7c21-4f0e-9e57-6d3f2a8b4c11","reference":"ABCDEFGH23",
        "reason":"chargeback","openedAt":"2026-12-13T10:00:00Z","title":"Winter",
        "startsAt":"2026-12-24T19:00:00Z"}]}}
        """
    let decoder = JSONDecoder()
    decoder.dateDecodingStrategy = .iso8601
    let overview = try decoder.decode(
        Components.Schemas.PaymentOverview.self, from: Data(json.utf8))
    #expect(overview.payments.first?.status == "needs_review")
    #expect(overview.payments.first?.totalMinor == 12500)
    #expect(overview.demos.first?.quantity == 2)
    #expect(overview.demos.first?.webhookAt == nil)
    #expect(overview.exceptions.checkoutsNeedingReview == 1)
    #expect(overview.exceptions.bookings.first?.reason.rawValue == "chargeback")
}
