import Foundation
import Testing

@testable import BookieDoor

@MainActor
private func makeStore(
    _ bookie: FakeBookie,
    credentials: MemoryCredentials = MemoryCredentials(token: "stored-token"),
    keys: Keys = Keys(),
    onScanFeedback: @escaping @MainActor (ScanFeedback) -> Void = { _ in }
) -> DoorStore {
    DoorStore(
        serverURL: URL(string: "https://bookie.example")!,
        transport: bookie,
        credentials: credentials,
        onScanFeedback: onScanFeedback,
        makeKey: { keys.next() }
    )
}

@MainActor
private func storeAtDoor(
    _ bookie: FakeBookie,
    credentials: MemoryCredentials = MemoryCredentials(token: "stored-token"),
    keys: Keys = Keys(),
    onScanFeedback: @escaping @MainActor (ScanFeedback) -> Void = { _ in }
) async throws -> DoorStore {
    let store = makeStore(
        bookie, credentials: credentials, keys: keys, onScanFeedback: onScanFeedback)
    await store.start()
    store.select(try #require(store.events.first))
    #expect(store.phase == .atDoor)
    return store
}

// MARK: - Sign-in and Event selection

@MainActor
@Suite struct SessionAndEvents {
    @Test func restoresAStoredSessionAndOpensItsOnlyPerformanceAfterAppRestoration() async throws {
        let bookie = FakeBookie()
        let store = makeStore(bookie)

        await store.start()

        #expect(store.phase == .choosingEvent)
        #expect(store.identity == StaffIdentity(staffId: volunteerId, role: .door))
        #expect(store.events.map(\.title) == ["Winter Concert"])
        #expect(store.selectedEvent == nil)
        store.openOnlyAssignedPerformance()
        #expect(store.phase == .atDoor)
        #expect(store.selectedEvent?.id == eventId)
        #expect(
            bookie.requests("listDoorPerformances").first?.authorization == "Bearer stored-token")
    }

    @Test func restoresADoorVisitOnlyAfterVerifyingTheActivityOwnerAndEvent() async throws {
        let bookie = FakeBookie()
        bookie.reply(
            "getDoorPerformanceStatus",
            .json(403, #"{"code":"STAFF_ACCESS_DENIED"}"#),
            .json(
                200,
                """
                {"title":"Winter Concert","startsAt":"2027-12-04T18:00:00.000Z",\
                "checkedInCount":17,"reservedTicketCount":25,"verifiedAt":"2027-12-04T17:30:00.000Z"}
                """)
        )
        let store = makeStore(bookie)
        await store.start()

        await #expect(throws: DoorEventStatusError.accessEnded) {
            try await store.restoreDoorVisit(eventID: eventId, staffID: otherStaffId)
        }
        #expect(bookie.requests("getDoorPerformanceStatus").isEmpty)
        await #expect(throws: DoorEventStatusError.accessEnded) {
            try await store.restoreDoorVisit(eventID: eventId, staffID: volunteerId)
        }
        #expect(store.doorVisitID == nil)

        let status = try await store.restoreDoorVisit(eventID: eventId, staffID: volunteerId)
        #expect(status.checkedInCount == 17)
        #expect(status.reservedTicketCount == 25)
        #expect(store.phase == .atDoor)
        #expect(store.selectedEvent?.id == eventId)
        #expect(store.doorVisitID != nil)
        #expect(
            bookie.requests("getDoorPerformanceStatus").last?.authorization == "Bearer stored-token"
        )
    }

    @Test func volunteerCodeSignInKeepsTheBearerSessionInTheCredentialStore() async throws {
        let bookie = FakeBookie()
        bookie.reply("signInVolunteer", .json(200, #"{"role":"door","token":"fresh-token"}"#))
        let credentials = MemoryCredentials()
        let store = makeStore(bookie, credentials: credentials)
        await store.start()
        #expect(store.phase == .signedOut)

        await store.signIn(code: "  K7QM-2XRP-9DTW-HC4N \n")

        #expect(credentials.stored == "fresh-token")
        #expect(store.phase == .atDoor)
        #expect(store.selectedEvent?.id == eventId)
        let body = try #require(bookie.requests("signInVolunteer").first?.body)
        #expect(body.contains(#""code":"K7QM-2XRP-9DTW-HC4N""#))
        #expect(body.contains(#""transport":"bearer""#))
        #expect(bookie.requests("getStaffSession").last?.authorization == "Bearer fresh-token")
    }

    @Test func rejectedCodeExplainsAndStaysSignedOut() async {
        let bookie = FakeBookie()
        bookie.reply("signInVolunteer", .json(401, #"{"code":"SIGN_IN_CODE_INVALID"}"#))
        let credentials = MemoryCredentials()
        let store = makeStore(bookie, credentials: credentials)
        await store.start()

        await store.signIn(code: "WRONG-CODE")

        #expect(store.phase == .signedOut)
        #expect(store.signInError?.contains("isn't valid") == true)
        #expect(credentials.stored == nil)
    }

    @Test func seededLocalIdentitySignsInWithABearerSession() async throws {
        let bookie = FakeBookie()
        bookie.reply("signInLocalStaff", .json(200, #"{"role":"organizer","token":"seeded"}"#))
        bookie.reply(
            "getStaffSession", .json(200, #"{"role":"organizer","staffId":"\#(otherStaffId)"}"#))
        let store = makeStore(bookie, credentials: MemoryCredentials())
        await store.start()

        await store.signInSeeded(.organizer)

        #expect(store.identity?.role == .organizer)
        let body = try #require(bookie.requests("signInLocalStaff").first?.body)
        #expect(body.contains(#""role":"organizer""#))
        #expect(body.contains(#""transport":"bearer""#))
    }

    @Test func signOutEndsTheSessionAndForgetsTheToken() async throws {
        let bookie = FakeBookie()
        bookie.reply("signOutStaff", .status(204))
        let credentials = MemoryCredentials(token: "stored-token")
        let store = try await storeAtDoor(bookie, credentials: credentials)

        await store.signOut()

        #expect(store.phase == .signedOut)
        #expect(store.selectedEvent == nil)
        #expect(credentials.stored == nil)
        #expect(bookie.requests("signOutStaff").first?.authorization == "Bearer stored-token")
    }
}

// MARK: - Scanning

@MainActor
@Suite struct Scanning {
    @Test func distinctCodesScannedDuringARequestEachGetTheirOwnDuplicateFeedback() async throws {
        let bookie = FakeBookie()
        let response = Fixture.checkedIn(result: "ALREADY_CHECKED_IN")
        let started = AsyncStream<Void>.makeStream()
        let resume = AsyncStream<Void>.makeStream()
        bookie.reply(
            "checkInTicket",
            .gatedJSON(200, response, started: started.continuation, resume: resume.stream),
            .json(200, response)
        )
        var feedback: [ScanFeedback] = []
        let store = try await storeAtDoor(bookie) { feedback.append($0) }

        async let first: Void = store.codeInView("qr-1")
        var firstRequest = started.stream.makeAsyncIterator()
        _ = await firstRequest.next()
        store.codeLeftView("qr-1")
        await store.codeInView("qr-1")
        await store.codeInView("qr-2")
        store.codeLeftView("qr-2")
        await store.codeInView("qr-2")
        await store.codeInView("qr-3")
        #expect(bookie.requests("checkInTicket").count == 1)

        resume.continuation.finish()
        await first

        #expect(
            bookie.requests("checkInTicket").compactMap(\.body) == [
                #"{"scanCode":"qr-1"}"#, #"{"scanCode":"qr-2"}"#, #"{"scanCode":"qr-3"}"#,
            ])
        #expect(feedback == [.alreadyCheckedIn, .alreadyCheckedIn, .alreadyCheckedIn])
        #expect(store.acceptsScans)
    }

    @Test func ignoresRepeatFramesAndBriefReappearanceButAcceptsADifferentCode() async throws {
        let bookie = FakeBookie()
        bookie.reply("checkInTicket", .json(200, Fixture.checkedIn()))
        let keys = Keys()
        var feedback: [ScanFeedback] = []
        let store = try await storeAtDoor(bookie, keys: keys) { feedback.append($0) }

        async let first: Void = store.codeInView("qr-1")
        async let second: Void = store.codeInView("qr-1")
        _ = await (first, second)
        await store.codeInView("qr-1")

        #expect(bookie.requests("checkInTicket").count == 1)
        #expect(feedback == [.checkedIn])
        guard case .checkedIn(let ticket, _, _) = store.result else {
            Issue.record("Expected Checked in, got \(String(describing: store.result))")
            return
        }
        #expect(ticket.number == 2)
        #expect(store.acceptsScans)

        store.codeLeftView("qr-1")
        await store.codeInView("qr-1")
        #expect(bookie.requests("checkInTicket").count == 1)
        #expect(feedback == [.checkedIn])

        await store.codeInView("qr-2")

        let sent = bookie.requests("checkInTicket")
        #expect(sent.count == 2)
        #expect(feedback == [.checkedIn, .checkedIn])
        #expect(sent.map(\.idempotencyKey) == keys.issued)
        #expect(sent[0].body?.contains(#""scanCode":"qr-1""#) == true)
        #expect(sent[1].body?.contains(#""scanCode":"qr-2""#) == true)
        #expect(sent[0].path == "/api/staff/performances/\(eventId)/check-ins")
    }

    @Test func holdsAWrongEventResultUntilStaffDismissIt() async throws {
        let bookie = FakeBookie()
        let started = AsyncStream<Void>.makeStream()
        let resume = AsyncStream<Void>.makeStream()
        bookie.reply(
            "checkInTicket",
            .gatedJSON(
                409, #"{"code":"WRONG_PERFORMANCE","replayed":false}"#,
                started: started.continuation, resume: resume.stream),
            .json(200, Fixture.checkedIn())
        )
        var feedback: [ScanFeedback] = []
        let store = try await storeAtDoor(bookie) { feedback.append($0) }

        async let first: Void = store.codeInView("other-event-qr")
        var firstRequest = started.stream.makeAsyncIterator()
        _ = await firstRequest.next()
        await store.codeInView("next-guest-qr")
        resume.continuation.finish()
        await first
        #expect(store.result == .wrongEvent)
        #expect(feedback == [.failed])
        #expect(!store.acceptsScans)

        await store.codeInView("next-guest-qr")
        #expect(bookie.requests("checkInTicket").count == 1)

        store.dismissResult()
        await store.codeInView("next-guest-qr")
        #expect(bookie.requests("checkInTicket").count == 2)
    }

    @Test func anUnknownCodeAllowsAnotherTicketImmediately() async throws {
        let bookie = FakeBookie()
        bookie.reply(
            "checkInTicket",
            .json(404, #"{"code":"TICKET_NOT_FOUND","replayed":false}"#),
            .json(200, Fixture.checkedIn())
        )
        let store = try await storeAtDoor(bookie)

        await store.codeInView("smudged")
        #expect(store.result == .ticketNotFound)
        await store.codeInView("smudged")
        #expect(bookie.requests("checkInTicket").count == 1)

        #expect(store.acceptsScans)
        await store.codeInView("next-guest-qr")
        #expect(bookie.requests("checkInTicket").count == 2)
    }

    @Test func aCodeCanBeScannedAgainOneSecondAfterCompletionIfItLeftView() {
        var gate = ScanGate()
        let start = ContinuousClock.Instant.now
        let completed = start.advanced(by: .milliseconds(800))
        let firstScan = gate.admit("qr-1", now: start)
        #expect(firstScan)
        gate.scanCompleted("qr-1", now: completed)
        gate.codeLeftView("qr-1")
        let duringCooldown = gate.admit("qr-1", now: completed.advanced(by: .milliseconds(500)))
        let afterCooldown = gate.admit("qr-1", now: completed.advanced(by: .seconds(1)))
        let stillInView = gate.admit("qr-1", now: completed.advanced(by: .seconds(2)))
        #expect(!duringCooldown)
        #expect(afterCooldown)
        #expect(!stillInView)
    }

    @Test func repeatScanShowsTheRecordedCheckInTimeAndStaffName() async throws {
        let bookie = FakeBookie()
        let active =
            #"{"id":"\#(checkInId)","checkedInAt":"2027-12-04T17:40:00Z","checkedInByStaffId":"\#(volunteerId)","checkedInByStaffName":"Morgan Lind"}"#
        bookie.reply(
            "checkInTicket",
            .json(
                200,
                Fixture.checkedIn(
                    result: "ALREADY_CHECKED_IN", ticket: Fixture.ticket(checkIn: active)))
        )
        var feedback: [ScanFeedback] = []
        let store = try await storeAtDoor(bookie) { feedback.append($0) }

        await store.codeInView("qr-1")

        let result = try #require(store.result)
        #expect(feedback == [.alreadyCheckedIn])
        #expect(store.manualResult == nil)
        #expect(result.title == "Already checked in")
        #expect(store.acceptsScans)
        #expect(result.undoTarget?.checkInId == checkInId)
        let message = result.message(
            timeZone: TimeZone(identifier: "Europe/Stockholm")!, locale: Locale(identifier: "sv_SE")
        )
        #expect(message.contains("18:40"))
        #expect(message.contains("Morgan Lind"))
    }

    @Test func retriedSuccessThatWasUndoneSinceIsNotReportedAsCheckedIn() async throws {
        let bookie = FakeBookie()
        bookie.reply(
            "checkInTicket", .json(200, Fixture.checkedIn(replayed: true, ticket: Fixture.ticket()))
        )
        var feedback: [ScanFeedback] = []
        let store = try await storeAtDoor(bookie) { feedback.append($0) }

        await store.codeInView("qr-1")

        guard case .noLongerCheckedIn = store.result else {
            Issue.record("Expected Not checked in, got \(String(describing: store.result))")
            return
        }
        #expect(store.result?.undoTarget == nil)
        #expect(feedback == [.failed])
    }
}

// MARK: - Payment

@MainActor
@Suite struct Payment {
    @Test func recordingPaymentUpdatesBookingDetailEvenWhenTheFollowupReadFails() async throws {
        let bookie = FakeBookie()
        bookie.reply("getDoorBooking", .json(200, Fixture.booking()), .offline)
        bookie.reply("checkInTicket", .json(409, Fixture.paymentRequired))
        bookie.reply("recordDoorPayment", .json(200, Fixture.paymentRecorded))
        let store = try await storeAtDoor(bookie)
        await store.openBooking(bookingId)
        await store.checkIn(ticketId: ticketId)

        guard case .paymentRequired(let prompt) = store.manualResult else {
            Issue.record("Expected payment to be required on Booking detail")
            return
        }
        #expect(prompt.bookingId == bookingId)
        #expect(store.booking?.payment.state == .due)
        #expect(bookie.requests("getDoorBooking").count == 1)

        await store.recordPaymentForBooking()

        #expect(store.booking?.payment.state == .paid)
        #expect(store.booking?.payment.amountDueMinor == 0)
        #expect(store.result == nil)
    }

    @Test func unpaidScanShowsThePartyAmountThenChecksInWithANewKeyAfterPayment() async throws {
        let bookie = FakeBookie()
        bookie.reply(
            "checkInTicket",
            .json(409, Fixture.paymentRequired),
            .json(200, Fixture.checkedIn())
        )
        bookie.reply("getDoorBooking", .json(200, Fixture.booking()))
        bookie.reply("recordDoorPayment", .json(200, Fixture.paymentRecorded))
        let keys = Keys()
        var feedback: [ScanFeedback] = []
        let store = try await storeAtDoor(bookie, keys: keys) { feedback.append($0) }

        await store.codeInView("qr-unpaid")
        #expect(feedback == [.paymentRequired])
        #expect(store.manualResult == nil)

        guard case .paymentRequired(let prompt) = store.result else {
            Issue.record("Expected Payment required, got \(String(describing: store.result))")
            return
        }
        #expect(prompt.reference == "CSK-7Q4M")
        #expect(prompt.ticketCount == 3)
        #expect(prompt.payment.amountDueMinor == 30000)
        let message = store.result!.message(
            timeZone: store.timeZone, locale: Locale(identifier: "en_SE"))
        #expect(message.contains("CSK-7Q4M"))
        #expect(message.contains("3 Tickets"))
        #expect(message.contains("300"))
        #expect(!store.acceptsScans)

        await store.recordPayment()
        guard case .paid(let paid) = store.result else {
            Issue.record("Expected Payment recorded, got \(String(describing: store.result))")
            return
        }
        #expect(paid.payment.state == .paid)
        #expect(bookie.requests("checkInTicket").count == 1)

        await store.checkInPaidTicket()
        #expect(feedback == [.paymentRequired])
        #expect(store.manualResult == store.result)

        let checkIns = bookie.requests("checkInTicket")
        #expect(checkIns.count == 2)
        #expect(checkIns[1].body?.contains(#""scanCode":"qr-unpaid""#) == true)
        #expect(checkIns[0].idempotencyKey != checkIns[1].idempotencyKey)
        #expect(
            bookie.requests("recordDoorPayment").first?.path
                == "/api/staff/performances/\(eventId)/bookings/\(bookingId)/door-payment")
        guard case .checkedIn = store.result else {
            Issue.record("Expected Checked in, got \(String(describing: store.result))")
            return
        }
    }

    @Test func uncertainPaymentIsRetriedAgainstTheSameBookingAfterRecovery() async throws {
        let bookie = FakeBookie()
        bookie.reply("checkInTicket", .json(409, Fixture.paymentRequired))
        bookie.reply("getDoorBooking", .json(200, Fixture.booking()))
        bookie.reply("recordDoorPayment", .offline, .json(200, Fixture.paymentRecorded))
        let store = try await storeAtDoor(bookie)
        await store.codeInView("qr-unpaid")

        await store.recordPayment()

        #expect(store.result == .uncertain(.payment))
        #expect(store.connection == .interrupted)
        #expect(!store.canSubmit)

        await store.reconnect()

        let marks = bookie.requests("recordDoorPayment")
        #expect(marks.count == 2)
        #expect(Set(marks.map(\.path)).count == 1)
        guard case .paid = store.result else {
            Issue.record("Expected Payment recorded, got \(String(describing: store.result))")
            return
        }
    }
}

// MARK: - Manual admission and undo

@MainActor
@Suite struct ManualAdmissionAndUndo {
    @Test func browsesAndPaginatesBeforeStartingANewSearch() async throws {
        let bookie = FakeBookie()
        let secondID = "10000000-0000-4000-8000-000000000099"
        let payment = Fixture.payment("not_required", due: 0)
        let first =
            #"{"id":"\#(bookingId)","reference":"CSK-7Q4M","contactName":"Ada Lindqvist","ticketCount":1,"checkedInCount":0,"payment":\#(payment)}"#
        let second =
            #"{"id":"\#(secondID)","reference":"CSK-7Q4N","contactName":"Bo Berg","ticketCount":1,"checkedInCount":0,"payment":\#(payment)}"#
        bookie.reply(
            "searchDoorBookings",
            .json(200, #"{"bookings":[\#(first)],"nextOffset":1,"nextCursor":"\#(bookingId)"}"#),
            .json(200, #"{"bookings":[\#(second)],"nextOffset":null}"#),
            .json(200, #"{"bookings":[\#(second)],"nextOffset":null}"#)
        )
        let store = try await storeAtDoor(bookie)

        await store.search("")
        #expect(store.searchResults.map(\.id) == [bookingId])
        await store.loadMoreSearchResults()
        #expect(store.searchResults.map(\.id) == [bookingId, secondID])
        await store.search("B")
        #expect(store.searchResults.map(\.id) == [secondID])

        let paths = bookie.requests("searchDoorBookings").map(\.path)
        try #require(paths.count == 3)
        #expect(!paths[0].contains("query="))
        #expect(paths[1].contains("after=\(bookingId)"))
        #expect(paths[2].contains("query=B"))
        #expect(!paths[2].contains("after="))
    }

    @Test func findsABookingAndChecksInOneSelectedTicket() async throws {
        let bookie = FakeBookie()
        bookie.reply(
            "searchDoorBookings",
            .json(
                200,
                #"{"bookings":[{"id":"\#(bookingId)","reference":"CSK-7Q4M","contactName":"Ada Lindqvist","ticketCount":3,"checkedInCount":0,"payment":\#(Fixture.payment("not_required", due: 0))}],"nextOffset":null}"#
            ))
        bookie.reply(
            "getDoorBooking",
            .json(200, Fixture.booking(payment: Fixture.payment("not_required", due: 0))),
            .json(
                200,
                Fixture.booking(
                    payment: Fixture.payment("not_required", due: 0),
                    ticket: Fixture.ticket(checkIn: Fixture.checkIn())))
        )
        bookie.reply("checkInTicket", .json(200, Fixture.checkedIn()))
        let store = try await storeAtDoor(bookie)

        await store.search("Ada")
        #expect(store.searchResults.map(\.reference) == ["CSK-7Q4M"])
        await store.openBooking(bookingId)
        let ticket = try #require(store.booking?.tickets.first)
        #expect(ticket.checkIn == nil)

        await store.checkIn(ticketId: ticket.id)

        #expect(bookie.requests("checkInTicket").first?.body == #"{"ticketId":"\#(ticketId)"}"#)
        #expect(store.booking?.tickets.first?.checkIn?.id == checkInId)
    }

    @Test func undoNeedsConfirmationAndTargetsTheSelectedCheckIn() async throws {
        let bookie = FakeBookie()
        bookie.reply("checkInTicket", .json(200, Fixture.checkedIn()))
        bookie.reply(
            "undoCheckIn",
            .json(
                200,
                #"{"result":"UNDONE","replayed":false,"bookingId":"\#(bookingId)","checkIn":{"id":"\#(checkInId)","checkedInAt":"2027-12-04T17:40:00Z","checkedInByStaffId":"\#(volunteerId)","undoneAt":"2027-12-04T17:41:00Z","undoneByStaffId":"\#(volunteerId)"},"ticket":\#(Fixture.ticket())}"#
            ))
        let keys = Keys()
        let store = try await storeAtDoor(bookie, keys: keys)
        await store.codeInView("qr-1")

        store.requestUndo(try #require(store.result?.undoTarget))
        #expect(store.undoConfirmation?.ticketNumber == 2)
        #expect(!store.acceptsScans)
        store.codeLeftView("qr-1")
        await store.codeInView("qr-2")
        #expect(bookie.requests("checkInTicket").count == 1)
        #expect(bookie.requests("undoCheckIn").isEmpty)

        await store.confirmUndo()

        let undo = try #require(bookie.requests("undoCheckIn").first)
        #expect(undo.path == "/api/staff/performances/\(eventId)/check-ins/\(checkInId)/undo")
        #expect(undo.idempotencyKey == keys.issued.last)
        #expect(undo.idempotencyKey != bookie.requests("checkInTicket").first?.idempotencyKey)
        guard case .undone = store.result else {
            Issue.record("Expected Check-in undone, got \(String(describing: store.result))")
            return
        }
    }

    @Test func confirmingUndoStillSubmitsAfterTheDialogDismisses() async throws {
        let bookie = FakeBookie()
        bookie.reply("checkInTicket", .json(200, Fixture.checkedIn()))
        bookie.reply(
            "undoCheckIn",
            .json(
                200,
                #"{"result":"UNDONE","replayed":false,"bookingId":"\#(bookingId)","checkIn":{"id":"\#(checkInId)","checkedInAt":"2027-12-04T17:40:00Z","checkedInByStaffId":"\#(volunteerId)","undoneAt":"2027-12-04T17:41:00Z","undoneByStaffId":"\#(volunteerId)"},"ticket":\#(Fixture.ticket())}"#
            ))
        let store = try await storeAtDoor(bookie)
        await store.codeInView("qr-1")
        let target = try #require(store.result?.undoTarget)
        store.requestUndo(target)

        // SwiftUI clears the dialog's binding before the confirm button's task runs.
        store.cancelUndo()
        await store.confirmUndo(target)

        #expect(bookie.requests("undoCheckIn").count == 1)
        guard case .undone = store.result else {
            Issue.record("Expected Check-in undone, got \(String(describing: store.result))")
            return
        }
    }

    @Test func staleUndoLeavesTheNewerCheckInInPlace() async throws {
        let bookie = FakeBookie()
        bookie.reply("checkInTicket", .json(200, Fixture.checkedIn()))
        bookie.reply(
            "undoCheckIn",
            .json(
                409,
                #"{"code":"STALE_CHECK_IN","replayed":false,"ticket":\#(Fixture.ticket(checkIn: Fixture.checkIn(newerCheckInId, at: "2027-12-04T17:50:00Z")))}"#
            ))
        let store = try await storeAtDoor(bookie)
        await store.codeInView("qr-1")
        store.requestUndo(try #require(store.result?.undoTarget))

        await store.confirmUndo()

        guard case .staleUndo(let ticket) = store.result else {
            Issue.record("Expected Not undone, got \(String(describing: store.result))")
            return
        }
        #expect(ticket.checkIn?.id == newerCheckInId)
    }
}

// MARK: - Interruption and recovery

@MainActor
@Suite struct Recovery {
    @Test func pausesWritesAndRetriesAnUncertainCheckInWithItsOriginalKey() async throws {
        let bookie = FakeBookie()
        bookie.reply(
            "checkInTicket", .offline, .json(200, Fixture.checkedIn(replayed: true)))
        var feedback: [ScanFeedback] = []
        let store = try await storeAtDoor(bookie) { feedback.append($0) }

        await store.codeInView("qr-1")
        #expect(store.result == .uncertain(.checkIn))
        #expect(feedback.isEmpty)
        #expect(store.connection == .interrupted)
        store.dismissResult()
        #expect(store.result == .uncertain(.checkIn))
        await store.codeInView("qr-2")
        #expect(bookie.requests("checkInTicket").count == 1)

        bookie.reply("listDoorPerformances", .offline)
        await store.reconnect()
        #expect(store.connection == .interrupted)
        #expect(bookie.requests("checkInTicket").count == 1)
        #expect(feedback.isEmpty)

        bookie.reply("listDoorPerformances", .json(200, "[\(Fixture.event(eventId))]"))
        await store.reconnect()

        let attempts = bookie.requests("checkInTicket")
        #expect(attempts.count == 2)
        #expect(attempts[0].idempotencyKey == attempts[1].idempotencyKey)
        #expect(attempts[1].body?.contains("qr-1") == true)
        #expect(store.connection == .online)
        guard case .checkedIn = store.result else {
            Issue.record("Expected Checked in, got \(String(describing: store.result))")
            return
        }
        // The recovery read happened before the retry.
        let order = bookie.requests.map(\.operationID).suffix(2)
        #expect(Array(order) == ["listDoorPerformances", "checkInTicket"])

        await store.reconnect()
        await store.codeInView("qr-1")
        #expect(feedback == [.checkedIn])
        #expect(bookie.requests("checkInTicket").count == 2)
    }

    @Test func sessionExpiryHidesBookingDataThenTheSameActorResumesTheAction() async throws {
        let bookie = FakeBookie()
        bookie.reply("checkInTicket", .offline, .json(200, Fixture.checkedIn(replayed: true)))
        bookie.reply("getDoorBooking", .json(200, Fixture.booking()))
        let credentials = MemoryCredentials(token: "stored-token")
        let store = try await storeAtDoor(bookie, credentials: credentials)
        await store.openBooking(bookingId)
        await store.checkIn(ticketId: ticketId)
        #expect(store.connection == .interrupted)

        bookie.reply("listDoorPerformances", .json(401, #"{"code":"STAFF_SESSION_REQUIRED"}"#))
        await store.reconnect()

        #expect(store.phase == .signedOut)
        #expect(store.booking == nil)
        #expect(store.result == nil)
        #expect(store.selectedEvent == nil)
        #expect(credentials.stored == nil)
        #expect(store.notice != nil)

        bookie.reply("listDoorPerformances", .json(200, "[\(Fixture.event(eventId))]"))
        bookie.reply("signInVolunteer", .json(200, #"{"role":"door","token":"new-token"}"#))
        await store.signIn(code: "K7QM-2XRP-9DTW-HC4N")

        #expect(store.phase == .atDoor)
        #expect(store.selectedEvent?.id == eventId)
        let attempts = bookie.requests("checkInTicket")
        #expect(attempts.count == 2)
        #expect(attempts[0].idempotencyKey == attempts[1].idempotencyKey)
        #expect(attempts[1].authorization == "Bearer new-token")
    }

    @Test func aDifferentStaffActorReloadsInsteadOfResumingTheAction() async throws {
        let bookie = FakeBookie()
        bookie.reply("checkInTicket", .offline)
        let store = try await storeAtDoor(bookie)
        await store.codeInView("qr-1")
        bookie.reply("listDoorPerformances", .json(401, #"{"code":"STAFF_SESSION_REQUIRED"}"#))
        await store.reconnect()
        #expect(store.phase == .signedOut)

        bookie.reply("listDoorPerformances", .json(200, "[\(Fixture.event(eventId))]"))
        bookie.reply(
            "getStaffSession", .json(200, #"{"role":"door","staffId":"\#(otherStaffId)"}"#))
        bookie.reply("signInVolunteer", .json(200, #"{"role":"door","token":"colleague"}"#))
        await store.signIn(code: "OTHER-CODE")

        #expect(store.phase == .atDoor)
        #expect(store.result == nil)
        #expect(bookie.requests("checkInTicket").count == 1)
    }

    @Test func returnsToTheEventPickerWhenAccessIsGoneAfterSignIn() async throws {
        let bookie = FakeBookie()
        bookie.reply("checkInTicket", .json(401, #"{"code":"STAFF_SESSION_REQUIRED"}"#))
        let store = try await storeAtDoor(bookie)
        await store.codeInView("qr-1")
        #expect(store.phase == .signedOut)

        bookie.reply(
            "listDoorPerformances", .json(200, "[\(Fixture.event(otherEventId, title: "Spring"))]"))
        bookie.reply("signInVolunteer", .json(200, #"{"role":"door","token":"new-token"}"#))
        await store.signIn(code: "K7QM-2XRP-9DTW-HC4N")

        #expect(store.phase == .choosingEvent)
        #expect(store.selectedEvent == nil)
        #expect(store.notice?.contains("no longer have access") == true)
    }

    @Test func aRejectedScanIsNotResubmittedAfterSigningInAgain() async throws {
        let bookie = FakeBookie()
        bookie.reply(
            "checkInTicket",
            .json(401, #"{"code":"STAFF_SESSION_REQUIRED"}"#),
            .json(200, Fixture.checkedIn())
        )
        bookie.reply("signInVolunteer", .json(200, #"{"role":"door","token":"new-token"}"#))
        let store = try await storeAtDoor(bookie)
        await store.codeInView("qr-1")

        await store.signIn(code: "K7QM-2XRP-9DTW-HC4N")

        #expect(store.phase == .atDoor)
        #expect(bookie.requests("checkInTicket").count == 1)
    }

    @Test func changingEventWaitsUntilAnUncertainActionIsResolved() async throws {
        let bookie = FakeBookie()
        bookie.reply("checkInTicket", .offline, .json(200, Fixture.checkedIn(replayed: true)))
        let store = try await storeAtDoor(bookie)
        await store.codeInView("qr-1")
        #expect(!store.canChangeEvent)

        await store.changeEvent()

        #expect(store.phase == .atDoor)
        #expect(store.result == .uncertain(.checkIn))
        await store.reconnect()
        #expect(bookie.requests("checkInTicket").count == 2)
        #expect(store.canChangeEvent)
    }

    @Test func revokedEventAccessReturnsToThePicker() async throws {
        let bookie = FakeBookie()
        bookie.reply("checkInTicket", .json(403, #"{"code":"STAFF_ACCESS_DENIED"}"#))
        let store = try await storeAtDoor(bookie)

        bookie.reply("listDoorPerformances", .json(200, "[]"))
        await store.codeInView("qr-1")

        #expect(store.phase == .choosingEvent)
        #expect(store.notice == "You no longer have access to Winter Concert. Choose an Event.")
        #expect(store.events.isEmpty)
    }
}

@Test func formatsTheAmountDueInMajorUnits() {
    let text = DoorFormat.amount(30000, currency: "SEK", locale: Locale(identifier: "sv_SE"))
    #expect(text.contains("300"))
    #expect(!text.contains("30 000"))
}
