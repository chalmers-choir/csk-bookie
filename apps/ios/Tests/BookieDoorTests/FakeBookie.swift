import BookieDoor
import Foundation
import HTTPTypes
import OpenAPIRuntime

let eventId = "6f1c1d1e-8a3b-4c55-9a51-0d6c5b0f5a10"
let otherEventId = "7a2d2e2f-9b4c-4d66-8b62-1e7d6c1a6b21"
let bookingId = "0f1e2d3c-4b5a-4968-8776-655443322110"
let ticketId = "1b2c3d4e-5f60-4a7b-8c9d-0e1f2a3b4c5d"
let checkInId = "9a8b7c6d-5e4f-4a3b-9c2d-1e0f9a8b7c6d"
let newerCheckInId = "8b7c6d5e-4f3a-4b2c-8d1e-0f9a8b7c6d5e"
let volunteerId = "aa11bb22-cc33-4d44-8e55-ff6677889900"
let otherStaffId = "bb22cc33-dd44-4e55-8f66-007788990011"

/// A scripted Bookie API. Each operation answers from its queue, then repeats its last reply.
final class FakeBookie: ClientTransport, @unchecked Sendable {
    enum Reply {
        case json(Int, String)
        case gatedJSON(
            Int, String, started: AsyncStream<Void>.Continuation, resume: AsyncStream<Void>)
        case status(Int)
        case offline
    }

    struct Request {
        let operationID: String
        let path: String
        let authorization: String?
        let idempotencyKey: String?
        let body: String?
    }

    private let lock = NSLock()
    private var replies: [String: [Reply]] = [:]
    private var log: [Request] = []

    init() {
        reply("getStaffSession", .json(200, #"{"role":"door","staffId":"\#(volunteerId)"}"#))
        reply("listDoorPerformances", .json(200, "[\(Fixture.event(eventId))]"))
    }

    func reply(_ operationID: String, _ replies: Reply...) {
        lock.withLock { self.replies[operationID] = replies }
    }

    var requests: [Request] { lock.withLock { log } }

    func requests(_ operationID: String) -> [Request] {
        requests.filter { $0.operationID == operationID }
    }

    func send(
        _ request: HTTPRequest,
        body: HTTPBody?,
        baseURL: URL,
        operationID: String
    ) async throws -> (HTTPResponse, HTTPBody?) {
        var bodyText: String?
        if let body { bodyText = try await Self.compactJSON(from: body) }
        let keyHeader = HTTPField.Name("Idempotency-Key")!
        let reply: Reply? = lock.withLock {
            log.append(
                Request(
                    operationID: operationID,
                    path: request.path ?? "",
                    authorization: request.headerFields[.authorization],
                    idempotencyKey: request.headerFields[keyHeader],
                    body: bodyText
                ))
            guard var queue = replies[operationID], let next = queue.first else { return nil }
            if queue.count > 1 {
                queue.removeFirst()
                replies[operationID] = queue
            }
            return next
        }
        switch reply {
        case .json(let status, let payload):
            return Self.jsonResponse(status, payload)
        case .gatedJSON(let code, let body, let started, let resume):
            started.yield()
            var gate = resume.makeAsyncIterator()
            _ = await gate.next()
            return Self.jsonResponse(code, body)
        case .status(let status):
            return (HTTPResponse(status: .init(code: status)), nil)
        case .offline, nil:
            throw URLError(.networkConnectionLost)
        }
    }

    private static func jsonResponse(_ status: Int, _ payload: String) -> (HTTPResponse, HTTPBody) {
        (
            HTTPResponse(
                status: .init(code: status), headerFields: [.contentType: "application/json"]),
            HTTPBody(payload)
        )
    }

    /// Re-encodes a request body compactly with sorted keys, so tests can match it as text.
    private static func compactJSON(from body: HTTPBody) async throws -> String {
        let data = try await Data(collecting: body, upTo: 4096)
        let object = try JSONSerialization.jsonObject(with: data)
        let compact = try JSONSerialization.data(
            withJSONObject: object, options: [.sortedKeys, .withoutEscapingSlashes])
        return String(decoding: compact, as: UTF8.self)
    }
}

final class MemoryCredentials: StaffCredentialStore, @unchecked Sendable {
    private let lock = NSLock()
    private var token: String?

    init(token: String? = nil) {
        self.token = token
    }

    var stored: String? { lock.withLock { token } }
    func loadToken() -> String? { stored }
    func saveToken(_ token: String) throws { lock.withLock { self.token = token } }
    func clearToken() { lock.withLock { token = nil } }
}

/// Sequential request keys, so tests can tell a retry from a fresh action.
@MainActor
final class Keys {
    private(set) var issued: [String] = []

    func next() -> String {
        let key = String(format: "00000000-0000-4000-8000-%012d", issued.count + 1)
        issued.append(key)
        return key
    }
}

enum Fixture {
    static func event(_ id: String, title: String = "Winter Concert") -> String {
        #"{"id":"\#(id)","title":"\#(title)","venue":"Concert Hall","address":"Götaplatsen 8, Göteborg","startsAt":"2027-12-04T18:00:00Z","timeZone":"Europe/Stockholm"}"#
    }

    static func checkIn(_ id: String = checkInId, at time: String = "2027-12-04T17:40:00Z")
        -> String
    {
        #"{"id":"\#(id)","checkedInAt":"\#(time)","checkedInByStaffId":"\#(volunteerId)"}"#
    }

    static func ticket(number: Int = 2, checkIn: String? = nil) -> String {
        #"{"id":"\#(ticketId)","number":\#(number),"priceClassName":"Ordinary","checkIn":\#(checkIn ?? "null")}"#
    }

    static func checkedIn(
        result: String = "CHECKED_IN", replayed: Bool = false, ticket: String? = nil
    ) -> String {
        #"{"result":"\#(result)","replayed":\#(replayed),"bookingId":"\#(bookingId)","checkIn":\#(checkIn()),"ticket":\#(ticket ?? Self.ticket(checkIn: checkIn()))}"#
    }

    static func payment(_ state: String = "due", due: Int = 30000) -> String {
        let paid = state == "paid"
        return
            #"{"state":"\#(state)","totalDueMinor":30000,"amountDueMinor":\#(due),"currency":"SEK","paidAt":\#(paid ? #""2027-12-04T17:35:00Z""# : "null"),"paidByStaffId":\#(paid ? #""\#(volunteerId)""# : "null")}"#
    }

    static let paymentRequired =
        #"{"code":"PAYMENT_REQUIRED","replayed":false,"bookingId":"\#(bookingId)","payment":\#(payment()),"ticket":\#(ticket())}"#

    static func booking(payment: String = Fixture.payment(), ticket: String = Fixture.ticket())
        -> String
    {
        #"{"id":"\#(bookingId)","reference":"CSK-7Q4M","contactName":"Ada Lindqvist","ticketCount":3,"checkedInCount":0,"payment":\#(payment),"lines":[],"tickets":[\#(ticket)]}"#
    }

    static let paymentRecorded =
        #"{"result":"PAYMENT_RECORDED","bookingId":"\#(bookingId)","payment":\#(payment("paid", due: 0))}"#
}
