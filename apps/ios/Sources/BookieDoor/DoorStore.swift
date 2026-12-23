import BookieAPI
import CryptoKit
import Foundation
import HTTPTypes
import Observation
import OpenAPIRuntime
import OpenAPIURLSession
import Security

public enum StaffRole: String, Hashable, Sendable {
    case organizer
    case door
}

/// The Staff Actor behind the current session.
public struct StaffIdentity: Hashable, Sendable {
    public let staffId: String
    public let role: StaffRole

    public init(staffId: String, role: StaffRole) {
        self.staffId = staffId
        self.role = role
    }
}

public enum DoorPhase: Hashable, Sendable {
    /// Checking a session stored in the Keychain.
    case starting
    /// A stored session exists, but Bookie couldn't be reached to check it.
    case unreachable
    case signedOut
    case choosingEvent
    case atDoor
}

public enum ConnectionState: Hashable, Sendable {
    case online
    /// Writes are paused until an authenticated read succeeds.
    case interrupted
}

public typealias DoorEventStatus = Components.Schemas.DoorPerformanceStatus

public enum DoorEventStatusError: Error {
    case accessEnded
    case unavailable
}

public enum ScannerEventAccess {
    case verified
    case noEvent
    case unavailable
}

/// Door state for one staff device: session, Event selection, admission, payment and undo.
///
/// Every write carries the Staff Actor and request key it was first sent with. When its
/// response is lost, the write stays pending and is retried with the same key after an
/// authenticated read succeeds, but only for the same Staff Actor and Event.
@MainActor
@Observable
public final class DoorStore {
    public private(set) var phase: DoorPhase = .starting
    public private(set) var identity: StaffIdentity?
    public private(set) var notice: String?

    public private(set) var isSigningIn = false
    public private(set) var signInError: String?

    public private(set) var events: [DoorEvent] = []
    public private(set) var isLoadingEvents = false
    public private(set) var eventsError: String?
    public private(set) var selectedEvent: DoorEvent?
    public private(set) var doorVisitID: UUID?
    public private(set) var doorStatusRevision = 0
    public private(set) var didConfirmCheckIn = false

    public private(set) var connection: ConnectionState = .online
    public private(set) var isWorking = false
    public private(set) var result: DoorResult?
    public private(set) var scanFeedbackRevision = 0
    public private(set) var undoConfirmation: UndoTarget?

    public private(set) var searchQuery = ""
    public private(set) var searchResults: [DoorBookingSummary] = []
    public private(set) var nextSearchCursor: String?
    public private(set) var searchMessage: String?
    public private(set) var isLoadingSearch = false
    public private(set) var searchFailed = false
    public private(set) var booking: DoorBooking?

    private let publicClient: Client
    private let serverURL: URL
    private let transport: any ClientTransport
    private let credentials: any StaffCredentialStore
    private let onScanFeedback: @MainActor (ScanFeedback) -> Void
    private let makeKey: () -> String

    private var token: String?
    private var scanGate = ScanGate()
    private var activeScanCode: String?
    private var queuedScanCodes: [String] = []
    private var pending: PendingWrite?
    private var resultIsFromScan = false
    private var eventToRestore: String?
    private var searchRequestID = UUID()

    public init(
        serverURL: URL,
        transport: any ClientTransport = URLSessionTransport(),
        credentials: any StaffCredentialStore,
        onScanFeedback: @escaping @MainActor (ScanFeedback) -> Void = { _ in },
        makeKey: @escaping () -> String = { UUID().uuidString.lowercased() }
    ) {
        self.serverURL = serverURL
        self.transport = transport
        self.credentials = credentials
        self.onScanFeedback = onScanFeedback
        self.makeKey = makeKey
        publicClient = BookieAPI.makeClient(serverURL: serverURL, transport: transport)
    }

    private var canUseDoor: Bool {
        phase == .atDoor && connection == .online && undoConfirmation == nil
    }

    /// Other door commands require an available, idle session.
    public var canSubmit: Bool { canUseDoor && !isWorking }

    /// The camera can read the next code while its previous scan is in flight.
    public var acceptsScans: Bool {
        canUseDoor && (!isWorking || activeScanCode != nil) && !(result?.holdsScanning ?? false)
    }

    /// Camera results have their own feedback. Manual results can still trigger system feedback.
    public var manualResult: DoorResult? {
        resultIsFromScan ? nil : result
    }

    /// The selected Event's time zone, used for check-in times.
    public var timeZone: TimeZone {
        selectedEvent.flatMap { TimeZone(identifier: $0.timeZone) } ?? .current
    }

    public var hasUncertainCheckIn: Bool {
        guard let pending, pending.isUncertain else { return false }
        switch pending.action {
        case .checkIn, .undo: return true
        case .payment: return false
        }
    }

    // MARK: - Session

    /// Restores a stored session so the app can restore a prior door visit.
    public func start() async {
        guard let stored = credentials.loadToken() else {
            phase = .signedOut
            return
        }
        token = stored
        await verifyStoredSession()
    }

    public func retryStart() async {
        guard phase == .unreachable else { return }
        phase = .starting
        await verifyStoredSession()
    }

    public func signIn(code: String) async {
        let code = code.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !code.isEmpty else {
            signInError = "Enter your sign-in code."
            return
        }
        await signIn {
            switch try await $0.signInVolunteer(body: .json(.init(code: code, transport: .bearer)))
            {
            case .ok(let ok):
                return .token(try ok.body.json.token)
            case .unauthorized, .badRequest:
                return .rejected(
                    "That sign-in code isn't valid. It may have been rotated, revoked or expired. Check it with the Organizer."
                )
            case .tooManyRequests(let limited):
                return .rejected(
                    "Too many attempts. Try again in \(limited.headers.Retry_hyphen_After) seconds."
                )
            case .internalServerError, .undocumented:
                return .rejected("Bookie couldn't sign you in. Try again.")
            }
        }
    }

    public func hubSignInAvailable() async -> Bool {
        (try? await publicClient.getHubSignInAvailability().ok.body.json.enabled) == true
    }

    public func signInWithHub(
        authenticate: (URL) async throws -> URL?
    ) async {
        await signIn { client in
            var random = [UInt8](repeating: 0, count: 32)
            let status = SecRandomCopyBytes(kSecRandomDefault, random.count, &random)
            guard status == errSecSuccess else {
                return .rejected("Bookie couldn't start CSK Hub sign-in. Try again.")
            }

            let verifier = Self.base64URL(Data(random))
            let challenge = Self.base64URL(Data(SHA256.hash(data: Data(verifier.utf8))))
            let startURL = serverURL.appending(path: "api/staff/hub/sign-in")
                .appending(queryItems: [URLQueryItem(name: "challenge", value: challenge)])
            guard let callback = try await authenticate(startURL) else { return .token(nil) }
            guard callback.scheme == "se.csk.bookie.auth", callback.host == "sign-in" else {
                return .rejected("Bookie couldn't complete CSK Hub sign-in. Try again.")
            }

            let query = URLComponents(url: callback, resolvingAgainstBaseURL: false)?.queryItems
            if query?.contains(URLQueryItem(name: "error", value: "denied")) == true {
                return .rejected("This CSK Hub account does not have Organizer access in Bookie.")
            }
            guard let code = query?.first(where: { $0.name == "code" })?.value else {
                return .rejected("Bookie couldn't complete CSK Hub sign-in. Try again.")
            }
            switch try await client.redeemHubSignIn(
                body: .json(.init(code: code, verifier: verifier)))
            {
            case .ok(let response):
                return .token(try response.body.json.token)
            case .unauthorized:
                return .rejected("This sign-in request expired. Sign in with CSK Hub again.")
            default:
                return .rejected("Bookie couldn't complete CSK Hub sign-in. Try again.")
            }
        }
    }

    private static func base64URL(_ data: Data) -> String {
        data.base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }

    /// Signs in as a seeded local identity. The API offers this only in local development.
    public func signInSeeded(_ role: StaffRole) async {
        await signIn {
            let body = Operations.signInLocalStaff.Input.Body.jsonPayload(
                role: role == .organizer ? .organizer : .door, transport: .bearer)
            switch try await $0.signInLocalStaff(body: .json(body)) {
            case .ok(let ok):
                return .token(try ok.body.json.token)
            case .notFound:
                return .rejected("Local staff sign-in is off. Enable it in the API's .env.")
            case .serviceUnavailable:
                return .rejected("Seed the local staff first with bun run db:seed.")
            case .badRequest, .internalServerError, .undocumented:
                return .rejected("Bookie couldn't sign you in. Try again.")
            }
        }
    }

    public func signOut() async {
        let client = authorizedClient
        pending = nil
        eventToRestore = nil
        endSession()
        notice = nil
        _ = try? await client?.signOutStaff()
    }

    // MARK: - Events

    public func loadEvents() async {
        guard let client = authorizedClient, !isLoadingEvents else { return }
        isLoadingEvents = true
        eventsError = nil
        defer { isLoadingEvents = false }

        let output: Operations.listDoorPerformances.Output
        do {
            output = try await client.listDoorPerformances()
        } catch {
            eventsError = unreachableMessage(error)
            return
        }
        switch output {
        case .ok(let ok):
            guard let list = try? ok.body.json else {
                eventsError = "Bookie couldn't load Events. Try again."
                return
            }
            events = list
            if restoreEventIfAccessible() { await resumePending() }
        case .unauthorized:
            sessionExpired()
        case .forbidden:
            events = []
            eventsError = "This sign-in has no Event access."
        case .badRequest, .internalServerError, .undocumented:
            eventsError = "Bookie couldn't load Events. Try again."
        }
    }

    /// After restoring any prior door visit, enter directly when there is only one assignment.
    public func openOnlyAssignedPerformance() {
        guard phase == .choosingEvent, identity?.role == .door, notice == nil,
            events.count == 1, let performance = events.first
        else { return }
        enter(performance)
    }

    public func select(_ event: DoorEvent) {
        guard phase == .choosingEvent else { return }
        enter(event)
    }

    /// Verifies the current or remembered Event before the system control opens the scanner.
    public func prepareScanner(rememberedEventID: String?) async -> ScannerEventAccess {
        guard phase == .atDoor || phase == .choosingEvent,
            let eventID = selectedEvent?.id ?? rememberedEventID,
            let client = authorizedClient
        else { return .noEvent }

        let session = token
        let visit = doorVisitID
        let output = try? await client.listDoorPerformances()
        guard !Task.isCancelled, token == session, doorVisitID == visit else {
            return .unavailable
        }

        switch output {
        case .unauthorized:
            sessionExpired()
            return .noEvent
        case .forbidden:
            if phase == .atDoor { await accessLost(reloadEvents: false) }
            events = []
            eventsError = "This sign-in has no Event access."
            return .noEvent
        case .ok(let response):
            guard let list = try? response.body.json else { fallthrough }
            events = list
            eventsError = nil
            if let event = list.first(where: { $0.id == eventID }) {
                if phase == .choosingEvent {
                    enter(event)
                } else {
                    selectedEvent = event
                }
                return .verified
            }
            if phase == .atDoor { await accessLost(reloadEvents: false) }
            return .noEvent
        default:
            if phase == .atDoor {
                interruptRead()
            } else {
                eventsError = "Bookie couldn't check Event access. Try again."
            }
            return .unavailable
        }
    }

    /// Read independently of the admission commands, using the current staff session.
    public func readDoorStatus(eventID: String) async throws -> DoorEventStatus {
        guard let client = authorizedClient else { throw DoorEventStatusError.accessEnded }
        switch try await client.getDoorPerformanceStatus(path: .init(performanceId: eventID)) {
        case .ok(let response): return try response.body.json
        case .unauthorized, .forbidden, .notFound: throw DoorEventStatusError.accessEnded
        case .badRequest, .internalServerError, .undocumented:
            throw DoorEventStatusError.unavailable
        }
    }

    /// Restore only for the Staff Actor who started the activity, after a fresh authorized read.
    public func restoreDoorVisit(eventID: String, staffID: String) async throws -> DoorEventStatus {
        guard phase == .choosingEvent, identity?.staffId == staffID,
            let event = events.first(where: { $0.id == eventID })
        else { throw DoorEventStatusError.accessEnded }
        let session = token
        let status = try await readDoorStatus(eventID: eventID)
        guard !Task.isCancelled, phase == .choosingEvent, token == session else {
            throw CancellationError()
        }
        enter(event)
        return status
    }

    /// Staff can leave the Event once nothing is in flight or waiting to be confirmed.
    public var canChangeEvent: Bool {
        connection == .online && !isWorking
    }

    public func changeEvent() async {
        guard canChangeEvent else { return }
        pending = nil
        selectedEvent = nil
        doorVisitID = nil
        hideBookingData()
        connection = .online
        phase = .choosingEvent
        await loadEvents()
    }

    // MARK: - Scanning

    /// Call for every camera frame that contains a code. Repeat frames are ignored.
    public func codeInView(_ code: String) async {
        guard acceptsScans, code != activeScanCode, !queuedScanCodes.contains(code),
            scanGate.admit(code)
        else { return }
        queuedScanCodes.append(code)
        guard activeScanCode == nil else { return }

        let visit = doorVisitID
        defer {
            activeScanCode = nil
            discardQueuedScans()
        }
        while acceptsScans, !queuedScanCodes.isEmpty {
            let next = queuedScanCodes.removeFirst()
            activeScanCode = next
            await submitCheckIn(.scanCode(next), key: makeKey(), fromScan: true)
            guard doorVisitID == visit else { return }
            scanGate.scanCompleted(next)
        }
    }

    /// Forget camera readings that haven't been submitted when the scanner closes or pauses.
    public func discardQueuedScans() {
        for code in queuedScanCodes { scanGate.codeLeftView(code) }
        queuedScanCodes.removeAll()
    }

    /// Call when a code leaves the camera's view. Its cooldown still applies.
    public func codeLeftView(_ code: String) {
        scanGate.codeLeftView(code)
    }

    public func dismissResult() {
        if case .uncertain = result { return }
        result = nil
    }

    // MARK: - Admission and payment

    /// Manual admission of one unused Ticket selected in Booking detail.
    public func checkIn(ticketId: String) async {
        guard canSubmit else { return }
        await submitCheckIn(.ticketId(ticketId), key: makeKey())
    }

    /// Checks in the Ticket from a paid result, as a new staff action with a new key.
    public func checkInPaidTicket() async {
        guard canSubmit, case .paid(let prompt) = result else { return }
        await submitCheckIn(prompt.selector, key: makeKey())
    }

    /// Records the door payment for the unpaid Booking in the current result.
    public func recordPayment() async {
        guard canSubmit, case .paymentRequired(let prompt) = result else { return }
        await submitPayment(bookingId: prompt.bookingId, prompt: prompt)
    }

    /// Records the door payment for the open Booking.
    public func recordPaymentForBooking() async {
        guard canSubmit, let booking else { return }
        await submitPayment(bookingId: booking.id, prompt: nil)
    }

    // MARK: - Undo

    public func requestUndo(_ target: UndoTarget) {
        guard canSubmit else { return }
        undoConfirmation = target
    }

    public func requestUndo(ticket: DoorTicket) {
        guard let booking, let checkIn = ticket.checkIn else { return }
        requestUndo(
            UndoTarget(
                checkInId: checkIn.id,
                checkedInAt: checkIn.checkedInAt,
                ticketNumber: ticket.number,
                bookingId: booking.id
            ))
    }

    public func cancelUndo() {
        undoConfirmation = nil
    }

    public func confirmUndo() async {
        guard let target = undoConfirmation else { return }
        await confirmUndo(target)
    }

    /// Submits the undo staff confirmed. Takes the target directly because dismissing the
    /// confirmation clears `undoConfirmation` before this task runs.
    public func confirmUndo(_ target: UndoTarget) async {
        guard connection == .online, !isWorking else { return }
        undoConfirmation = nil
        await submitUndo(target, key: makeKey())
    }

    // MARK: - Find Booking

    public func search(_ query: String) async {
        guard !Task.isCancelled else { return }
        searchRequestID = UUID()
        searchQuery = query.trimmingCharacters(in: .whitespacesAndNewlines)
        searchResults = []
        nextSearchCursor = nil
        await loadSearchPage(after: nil)
    }

    public func loadMoreSearchResults() async {
        guard !isLoadingSearch, let cursor = nextSearchCursor else { return }
        await loadSearchPage(after: cursor)
    }

    public func openBooking(_ bookingId: String) async {
        guard let event = selectedEvent, let client = authorizedClient else { return }
        let output: Operations.getDoorBooking.Output
        do {
            output = try await client.getDoorBooking(
                path: .init(performanceId: event.id, bookingId: bookingId))
        } catch {
            interruptRead()
            return
        }
        switch output {
        case .ok(let ok):
            booking = try? ok.body.json
        case .notFound(let missing):
            if case .BOOKING_NOT_FOUND = try? missing.body.json {
                searchMessage = "That Booking is no longer available."
            } else {
                await accessLost()
            }
        case .unauthorized:
            sessionExpired()
        case .forbidden:
            await accessLost()
        case .badRequest, .internalServerError, .undocumented:
            interruptRead()
        }
    }

    public func closeBooking() {
        if case .paymentRequired(let prompt) = manualResult, prompt.bookingId == booking?.id {
            dismissResult()
        }
        booking = nil
    }

    // MARK: - Recovery

    /// Resumes after an authenticated read succeeds and retries an uncertain write.
    public func reconnect() async {
        guard connection == .interrupted, !isWorking, let client = authorizedClient,
            let event = selectedEvent
        else { return }
        isWorking = true
        let output = try? await client.listDoorPerformances()
        isWorking = false

        switch output {
        case .ok(let ok):
            guard let list = try? ok.body.json else { return }
            events = list
            guard let current = list.first(where: { $0.id == event.id }) else {
                await accessLost()
                return
            }
            selectedEvent = current
            connection = .online
            await resumePending()
            doorStatusRevision += 1
        case .unauthorized:
            sessionExpired()
        case .forbidden:
            await accessLost()
        default:
            return
        }
    }

    /// Tries to recover every few seconds while writes are paused.
    public func keepReconnecting(every interval: Duration = .seconds(3)) async {
        while connection == .interrupted, !Task.isCancelled {
            try? await Task.sleep(for: interval)
            await reconnect()
        }
    }
}

// MARK: - Private

extension DoorStore {
    private struct PendingWrite {
        enum Action {
            case checkIn(TicketSelector, key: String, fromScan: Bool)
            case undo(UndoTarget, key: String)
            case payment(bookingId: String, prompt: PaymentPrompt?)
        }

        let action: Action
        let staffId: String
        let eventId: String
        /// The response was lost, so the outcome is unknown and the write must be retried.
        var isUncertain: Bool
    }

    private enum SignInAttempt {
        case token(String?)
        case rejected(String)
    }

    private enum IdentityRead {
        case identity(StaffIdentity)
        case rejected
        case unreachable
    }

    private var authorizedClient: Client? {
        guard let token else { return nil }
        let session = BearerSession(token: token)
        return BookieAPI.makeClient(
            serverURL: serverURL, transport: transport, middlewares: [session])
    }

    /// Authenticated API access for Organizer screens while this staff session is active.
    public var managementClient: Client? { authorizedClient }

    public func publicEventURL(path: String) -> URL? {
        URL(string: path, relativeTo: serverURL)?.absoluteURL
    }

    /// Saves an Organizer Event payload with explicit JSON nulls for nullable schedule and price fields.
    /// Swift OpenAPI's generated optional payloads omit nil keys, while the API requires these keys.
    /// Sends an Organizer write with a JSON body, such as creating an Event or Performance or
    /// patching one. Returns the `id` of the created or updated resource.
    public func sendOrganizerJSON(_ json: Data, path: String, method: String) async throws
        -> String
    {
        let data = try await organizerData(
            path: path, method: method, body: json, contentType: "application/json")
        guard let payload = try JSONSerialization.jsonObject(with: data) as? [String: Any],
            let id = payload["id"] as? String
        else { throw OrganizerRequestError.invalidResponse }
        return id
    }

    /// Explicit null fields and multipart image uploads use the same authenticated transport.
    public func organizerData(
        path: String, method: String = "GET", body: Data? = nil, contentType: String? = nil
    ) async throws -> Data {
        guard identity?.role == .organizer, let token else {
            throw OrganizerRequestError.sessionEnded
        }
        guard path.hasPrefix("api/staff/"), !path.contains("..") else {
            throw OrganizerRequestError.invalidResponse
        }
        var request = URLRequest(
            url: serverURL.appending(path: path), cachePolicy: .reloadIgnoringLocalCacheData)
        request.httpMethod = method
        request.httpShouldHandleCookies = false
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        request.setValue(contentType, forHTTPHeaderField: "Content-Type")
        request.httpBody = body
        let (data, response) = try await URLSession.shared.data(for: request)
        guard self.token == token else { throw OrganizerRequestError.sessionEnded }
        guard let response = response as? HTTPURLResponse else {
            throw OrganizerRequestError.invalidResponse
        }
        if response.statusCode == 401 { throw OrganizerRequestError.sessionEnded }
        guard (200..<300).contains(response.statusCode) else {
            let code =
                (try? JSONSerialization.jsonObject(with: data) as? [String: Any])?["code"]
                as? String
            throw OrganizerRequestError.rejected(code ?? "unknown")
        }
        return data
    }

    public enum OrganizerRequestError: Error {
        case sessionEnded
        case rejected(String)
        case invalidResponse
    }

    private func signIn(_ attempt: (Client) async throws -> SignInAttempt) async {
        guard !isSigningIn else { return }
        isSigningIn = true
        signInError = nil
        defer { isSigningIn = false }

        let outcome: SignInAttempt
        do {
            outcome = try await attempt(publicClient)
        } catch {
            signInError = unreachableMessage(error)
            return
        }
        guard case .token(let newToken?) = outcome else {
            if case .rejected(let message) = outcome { signInError = message }
            return
        }

        token = newToken
        try? credentials.saveToken(newToken)
        switch await readIdentity() {
        case .identity(let identity):
            await beginSession(as: identity)
            openOnlyAssignedPerformance()
        case .rejected:
            endSession()
            signInError = "Bookie rejected the new session. Try again."
        case .unreachable:
            endSession()
            signInError = "Bookie couldn't confirm the sign-in. Try again."
        }
    }

    private func verifyStoredSession() async {
        switch await readIdentity() {
        case .identity(let identity):
            await beginSession(as: identity)
        case .rejected:
            endSession()
        case .unreachable:
            phase = .unreachable
        }
    }

    private func readIdentity() async -> IdentityRead {
        guard let client = authorizedClient else { return .rejected }
        do {
            switch try await client.getStaffSession() {
            case .ok(let ok):
                let session = try ok.body.json
                return .identity(
                    StaffIdentity(
                        staffId: session.staffId,
                        role: session.role == .organizer ? .organizer : .door
                    ))
            case .unauthorized:
                return .rejected
            case .internalServerError, .undocumented:
                return .unreachable
            }
        } catch {
            return .unreachable
        }
    }

    private func beginSession(as newIdentity: StaffIdentity) async {
        identity = newIdentity
        signInError = nil
        // A different Staff Actor reloads current state instead of resuming someone else's action.
        if let pending, pending.staffId != newIdentity.staffId || eventToRestore == nil {
            self.pending = nil
        }
        phase = .choosingEvent
        await loadEvents()
    }

    /// Returns to the Event an expired session was working on, but only if it is still listed.
    private func restoreEventIfAccessible() -> Bool {
        guard let restoring = eventToRestore else { return false }
        eventToRestore = nil
        guard let event = events.first(where: { $0.id == restoring }) else {
            pending = nil
            notice = "You no longer have access to the Event you were working on. Choose an Event."
            return false
        }
        enter(event)
        return true
    }

    private func enter(_ event: DoorEvent) {
        selectedEvent = event
        doorVisitID = UUID()
        didConfirmCheckIn = false
        hideBookingData()
        connection = .online
        notice = nil
        phase = .atDoor
    }

    private func hideBookingData() {
        result = nil
        undoConfirmation = nil
        searchQuery = ""
        searchResults = []
        nextSearchCursor = nil
        searchMessage = nil
        isLoadingSearch = false
        searchFailed = false
        searchRequestID = UUID()
        booking = nil
        queuedScanCodes.removeAll()
        scanGate.reset()
    }

    private func endSession() {
        credentials.clearToken()
        token = nil
        identity = nil
        selectedEvent = nil
        doorVisitID = nil
        events = []
        eventsError = nil
        hideBookingData()
        connection = .online
        phase = .signedOut
    }

    /// Hides Booking data and asks staff to sign in again. An uncertain write stays pending.
    private func sessionExpired() {
        if let selectedEvent { eventToRestore = selectedEvent.id }
        if pending?.isUncertain != true { pending = nil }
        endSession()
        notice = "Your session ended. Sign in again to continue."
    }

    private func accessLost(reloadEvents: Bool = true) async {
        let title = selectedEvent?.title
        pending = nil
        selectedEvent = nil
        doorVisitID = nil
        hideBookingData()
        connection = .online
        phase = .choosingEvent
        notice = title.map { "You no longer have access to \($0). Choose an Event." }
        if reloadEvents { await loadEvents() }
    }

    private func show(_ newResult: DoorResult, fromScan: Bool = false) {
        resultIsFromScan = fromScan
        result = newResult
        if fromScan, let feedback = ScanFeedback(newResult) {
            scanFeedbackRevision += 1
            onScanFeedback(feedback)
        }
    }

    private func interrupt(_ action: UncertainAction) {
        pending?.isUncertain = true
        connection = .interrupted
        show(.uncertain(action))
        if hasUncertainCheckIn { doorStatusRevision += 1 }
    }

    private func interruptRead() {
        connection = .interrupted
        searchMessage = "Bookie can't be reached. Results will load again when it's back."
    }

    private func resumePending() async {
        guard let pending else {
            if case .uncertain = result { result = nil }
            return
        }
        guard pending.isUncertain, pending.staffId == identity?.staffId,
            pending.eventId == selectedEvent?.id
        else {
            self.pending = nil
            if case .uncertain = result { result = nil }
            return
        }
        switch pending.action {
        case .checkIn(let selector, let key, let fromScan):
            await submitCheckIn(selector, key: key, fromScan: fromScan, retrying: true)
        case .undo(let target, let key):
            await submitUndo(target, key: key, retrying: true)
        case .payment(let bookingId, let prompt):
            await submitPayment(bookingId: bookingId, prompt: prompt, retrying: true)
        }
    }

    private func beginWrite(_ action: PendingWrite.Action, retrying: Bool) -> (Client, DoorEvent)? {
        guard let event = selectedEvent, let identity, let client = authorizedClient else {
            return nil
        }
        pending = PendingWrite(
            action: action, staffId: identity.staffId, eventId: event.id, isUncertain: retrying)
        isWorking = true
        return (client, event)
    }

    private func submitCheckIn(
        _ selector: TicketSelector, key: String, fromScan: Bool = false, retrying: Bool = false
    ) async {
        guard
            let (client, event) = beginWrite(
                .checkIn(selector, key: key, fromScan: fromScan), retrying: retrying)
        else { return }
        defer { isWorking = false }

        let output: Operations.checkInTicket.Output
        do {
            output = try await client.checkInTicket(
                path: .init(performanceId: event.id),
                headers: .init(idempotency_hyphen_key: key),
                body: .json(selector.input)
            )
        } catch {
            interrupt(.checkIn)
            return
        }

        switch output {
        case .ok(let ok):
            guard let body = try? ok.body.json else { return interrupt(.checkIn) }
            pending = nil
            show(Self.admission(body), fromScan: fromScan)
            if body.result == .CHECKED_IN { didConfirmCheckIn = true }
            doorStatusRevision += 1
            await refreshOpenBooking(body.bookingId)
        case .conflict(let conflict):
            guard let body = try? conflict.body.json else { return interrupt(.checkIn) }
            pending = nil
            switch body {
            case .PAYMENT_REQUIRED(let unpaid):
                var prompt = PaymentPrompt(
                    bookingId: unpaid.bookingId,
                    payment: unpaid.payment,
                    ticket: unpaid.ticket,
                    selector: selector
                )
                if booking?.id == unpaid.bookingId {
                    booking?.payment = unpaid.payment
                    prompt.reference = booking?.reference
                    prompt.ticketCount = booking?.ticketCount
                } else if let booking = await quietlyReadBooking(unpaid.bookingId, client, event) {
                    prompt.reference = booking.reference
                    prompt.ticketCount = booking.ticketCount
                }
                show(.paymentRequired(prompt), fromScan: fromScan)
            case .WRONG_PERFORMANCE:
                show(.wrongEvent, fromScan: fromScan)
            case .TICKET_VOIDED(let voided):
                show(
                    .failed(
                        "Ticket \(voided.ticket.number) was cancelled or refunded. Don’t admit it."),
                    fromScan: fromScan)
                await refreshOpenBooking(voided.bookingId)
            case .IDEMPOTENCY_CONFLICT:
                show(
                    .failed("Bookie rejected a repeated request. Scan or select the Ticket again."),
                    fromScan: fromScan)
            }
        case .notFound(let missing):
            pending = nil
            if case .TICKET_NOT_FOUND = try? missing.body.json {
                show(.ticketNotFound, fromScan: fromScan)
            } else {
                await accessLost()
            }
        case .badRequest:
            pending = nil
            if case .scanCode = selector {
                show(.ticketNotFound, fromScan: fromScan)
            } else {
                show(.failed("Bookie couldn't check in that Ticket. Refresh the Booking."))
            }
        case .unauthorized:
            sessionExpired()
        case .forbidden:
            await accessLost()
        case .internalServerError, .undocumented:
            interrupt(.checkIn)
        }
    }

    private static func admission(_ body: Components.Schemas.CheckInResult) -> DoorResult {
        guard let active = body.ticket.checkIn else {
            return .noLongerCheckedIn(ticket: body.ticket)
        }
        let matchesOriginal = active.id == body.checkIn.id
        let current = DoorCheckIn(
            id: active.id,
            checkedInAt: active.checkedInAt,
            checkedInByStaffId: active.checkedInByStaffId,
            checkedInByStaffName: active.checkedInByStaffName
                ?? (matchesOriginal ? body.checkIn.checkedInByStaffName : nil)
        )
        if matchesOriginal, body.result == .CHECKED_IN {
            return .checkedIn(ticket: body.ticket, checkIn: current, bookingId: body.bookingId)
        }
        return .alreadyCheckedIn(ticket: body.ticket, checkIn: current, bookingId: body.bookingId)
    }

    private func submitPayment(bookingId: String, prompt: PaymentPrompt?, retrying: Bool = false)
        async
    {
        guard
            let (client, event) = beginWrite(
                .payment(bookingId: bookingId, prompt: prompt), retrying: retrying)
        else { return }
        defer { isWorking = false }

        let output: Operations.recordDoorPayment.Output
        do {
            output = try await client.recordDoorPayment(
                path: .init(performanceId: event.id, bookingId: bookingId))
        } catch {
            interrupt(.payment)
            return
        }

        let payment: DoorPayment
        switch output {
        case .ok(let ok):
            guard let body = try? ok.body.json else { return interrupt(.payment) }
            payment = body.payment
        case .conflict(let conflict):
            guard case .json(let body) = conflict.body else { return interrupt(.payment) }
            payment = body.payment
        case .notFound(let missing):
            pending = nil
            if case .BOOKING_NOT_FOUND = try? missing.body.json {
                show(.failed("That Booking is no longer available."))
            } else {
                await accessLost()
            }
            return
        case .unauthorized:
            sessionExpired()
            return
        case .forbidden:
            await accessLost()
            return
        case .badRequest:
            pending = nil
            show(.failed("Bookie couldn't record the payment. Refresh the Booking."))
            return
        case .internalServerError, .undocumented:
            interrupt(.payment)
            return
        }

        pending = nil
        if booking?.id == bookingId { booking?.payment = payment }
        if var prompt {
            prompt.payment = payment
            show(.paid(prompt))
        } else {
            result = nil
        }
        await refreshOpenBooking(bookingId)
    }

    private func submitUndo(_ target: UndoTarget, key: String, retrying: Bool = false) async {
        guard let (client, event) = beginWrite(.undo(target, key: key), retrying: retrying)
        else { return }
        defer { isWorking = false }

        let output: Operations.undoCheckIn.Output
        do {
            output = try await client.undoCheckIn(
                path: .init(performanceId: event.id, checkInId: target.checkInId),
                headers: .init(idempotency_hyphen_key: key)
            )
        } catch {
            interrupt(.undo)
            return
        }

        switch output {
        case .ok(let ok):
            guard let body = try? ok.body.json else { return interrupt(.undo) }
            pending = nil
            show(.undone(ticket: body.ticket))
            doorStatusRevision += 1
        case .conflict(let conflict):
            guard let body = try? conflict.body.json else { return interrupt(.undo) }
            pending = nil
            switch body {
            case .STALE_CHECK_IN(let stale):
                show(.staleUndo(ticket: stale.ticket))
            case .IDEMPOTENCY_CONFLICT:
                show(.failed("Bookie rejected a repeated request. Refresh the Booking."))
            }
        case .notFound(let missing):
            pending = nil
            if case .CHECK_IN_NOT_FOUND = try? missing.body.json {
                show(.failed("Bookie couldn't find that check-in. Refresh the Booking."))
            } else {
                await accessLost()
            }
            return
        case .badRequest:
            pending = nil
            show(.failed("Bookie couldn't undo that check-in. Refresh the Booking."))
        case .unauthorized:
            sessionExpired()
            return
        case .forbidden:
            await accessLost()
            return
        case .internalServerError, .undocumented:
            interrupt(.undo)
            return
        }
        await refreshOpenBooking(target.bookingId)
    }

    private func loadSearchPage(after cursor: String?) async {
        guard !Task.isCancelled, let event = selectedEvent, let client = authorizedClient else {
            return
        }
        let requestID = searchRequestID
        let query = searchQuery
        isLoadingSearch = true
        searchMessage = nil
        searchFailed = false
        defer {
            if searchRequestID == requestID { isLoadingSearch = false }
        }

        let output: Operations.searchDoorBookings.Output
        do {
            output = try await client.searchDoorBookings(
                path: .init(performanceId: event.id),
                query: .init(query: query.isEmpty ? nil : query, limit: 20, after: cursor)
            )
        } catch {
            if searchRequestID == requestID && !Task.isCancelled { failBookingSearch() }
            return
        }
        guard searchRequestID == requestID, !Task.isCancelled else { return }
        switch output {
        case .ok(let ok):
            guard let page = try? ok.body.json else { return failBookingSearch() }
            searchResults += page.bookings
            nextSearchCursor = page.nextCursor
            if searchResults.isEmpty {
                searchMessage =
                    query.isEmpty
                    ? "No Bookings for this Event yet."
                    : "No Bookings match “\(query)”."
            }
        case .badRequest:
            searchMessage = "Bookie couldn't load Bookings."
            searchFailed = true
        case .unauthorized:
            sessionExpired()
        case .forbidden, .notFound:
            await accessLost()
        case .internalServerError, .undocumented:
            failBookingSearch()
        }
    }

    private func failBookingSearch() {
        interruptRead()
        searchMessage = "Bookie couldn't load Bookings."
        searchFailed = true
    }

    private func refreshOpenBooking(_ bookingId: String) async {
        guard booking?.id == bookingId, let event = selectedEvent, let client = authorizedClient
        else { return }
        if let fresh = await quietlyReadBooking(bookingId, client, event) {
            booking = fresh
        }
    }

    /// Reads Booking detail to support a result. A failure leaves the result as it is.
    private func quietlyReadBooking(_ bookingId: String, _ client: Client, _ event: DoorEvent)
        async -> DoorBooking?
    {
        let output = try? await client.getDoorBooking(
            path: .init(performanceId: event.id, bookingId: bookingId))
        guard case .ok(let ok) = output else { return nil }
        return try? ok.body.json
    }

    private func unreachableMessage(_ error: any Error) -> String {
        if let failure = BookieAPI.networkFailure(in: error) {
            return
                "Can't reach Bookie: \(failure.localizedDescription) Check the connection and try again."
        }
        return "Bookie returned an unexpected response. Try again."
    }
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
        var request = request
        request.headerFields[.authorization] = "Bearer \(token)"
        return try await next(request, body, baseURL)
    }
}
