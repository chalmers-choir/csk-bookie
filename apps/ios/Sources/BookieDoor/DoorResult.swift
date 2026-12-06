import BookieAPI
import Foundation

public typealias DoorEvent = Components.Schemas.DoorPerformance
public typealias DoorBooking = Components.Schemas.DoorBooking
public typealias DoorBookingSummary = Components.Schemas.DoorBookingSummary
public typealias DoorPayment = Components.Schemas.DoorPayment
public typealias DoorTicket = Components.Schemas.DoorTicket
public typealias DoorCheckIn = Components.Schemas.DoorCheckIn

/// How staff picked the Ticket: the scanned QR or a Ticket chosen in Booking detail.
public enum TicketSelector: Hashable, Sendable {
    case scanCode(String)
    case ticketId(String)

    var input: Components.Schemas.CheckInInput {
        switch self {
        case .scanCode(let code): .init(scanCode: code)
        case .ticketId(let id): .init(ticketId: id)
        }
    }
}

/// The tactile cue for a resolved camera scan.
public enum ScanFeedback: Equatable, Sendable {
    case checkedIn
    case alreadyCheckedIn
    case paymentRequired
    case failed

    init?(_ result: DoorResult) {
        switch result {
        case .checkedIn: self = .checkedIn
        case .alreadyCheckedIn: self = .alreadyCheckedIn
        case .paymentRequired: self = .paymentRequired
        case .wrongEvent, .ticketNotFound, .noLongerCheckedIn, .failed: self = .failed
        case .uncertain, .paid, .undone, .staleUndo: return nil
        }
    }
}

/// The Booking behind an unpaid Ticket, shown so staff can collect the whole party's payment.
public struct PaymentPrompt: Hashable, Sendable {
    public let bookingId: String
    public var reference: String?
    public var ticketCount: Int?
    public var payment: DoorPayment
    public let ticket: DoorTicket
    public let selector: TicketSelector
}

/// A check-in staff can undo after confirming it.
public struct UndoTarget: Hashable, Sendable {
    public let checkInId: String
    public let checkedInAt: Date
    public let ticketNumber: Int
    public let bookingId: String
}

/// The outcome shown after a scan, manual admission, payment or undo.
public enum DoorResult: Hashable, Sendable {
    case checkedIn(ticket: DoorTicket, checkIn: DoorCheckIn, bookingId: String)
    case alreadyCheckedIn(ticket: DoorTicket, checkIn: DoorCheckIn, bookingId: String)
    /// A retried check-in that succeeded earlier but was undone since.
    case noLongerCheckedIn(ticket: DoorTicket)
    case paymentRequired(PaymentPrompt)
    case paid(PaymentPrompt)
    case wrongEvent
    case ticketNotFound
    case undone(ticket: DoorTicket)
    case staleUndo(ticket: DoorTicket)
    case uncertain(UncertainAction)
    case failed(String)

    /// Results that need staff attention before another scan can be submitted.
    public var holdsScanning: Bool {
        switch self {
        case .checkedIn, .alreadyCheckedIn, .undone, .paid, .ticketNotFound: false
        default: true
        }
    }

    /// The check-in that Undo would target, when this result has an active one.
    public var undoTarget: UndoTarget? {
        switch self {
        case .checkedIn(let ticket, let checkIn, let bookingId),
            .alreadyCheckedIn(let ticket, let checkIn, let bookingId):
            guard ticket.checkIn?.id == checkIn.id else { return nil }
            return UndoTarget(
                checkInId: checkIn.id,
                checkedInAt: checkIn.checkedInAt,
                ticketNumber: ticket.number,
                bookingId: bookingId
            )
        default:
            return nil
        }
    }

    public var title: String {
        switch self {
        case .checkedIn: "Checked in"
        case .alreadyCheckedIn: "Already checked in"
        case .noLongerCheckedIn: "Not checked in"
        case .paymentRequired: "Payment required"
        case .paid(let prompt):
            prompt.payment.state == .not_required ? "No payment due" : "Payment recorded"
        case .wrongEvent: "Wrong Event"
        case .ticketNotFound: "Ticket not found"
        case .undone: "Check-in undone"
        case .staleUndo: "Not undone"
        case .uncertain: "Not confirmed"
        case .failed: "Something went wrong"
        }
    }

    /// Text shown on screen and announced to VoiceOver.
    public func message(timeZone: TimeZone, locale: Locale = .current) -> String {
        let time = { (date: Date) in DoorFormat.time(date, timeZone: timeZone, locale: locale) }
        switch self {
        case .checkedIn(let ticket, _, _):
            return "Ticket \(ticket.number) is checked in."
        case .alreadyCheckedIn(let ticket, let checkIn, _):
            var style = Date.FormatStyle(date: .abbreviated, time: .shortened)
            style.timeZone = timeZone
            style.locale = locale
            let originalTime = checkIn.checkedInAt.formatted(style)
            let staff = checkIn.checkedInByStaffName ?? "staff ID \(checkIn.checkedInByStaffId)"
            return "Ticket \(ticket.number) was checked in on \(originalTime) by \(staff)."
        case .noLongerCheckedIn(let ticket):
            return
                "Ticket \(ticket.number) was checked in earlier, but that check-in was undone. It is not checked in now."
        case .paymentRequired(let prompt):
            let amount = DoorFormat.amount(
                prompt.payment.amountDueMinor, currency: prompt.payment.currency, locale: locale)
            let party =
                prompt.ticketCount.map { " for \($0) \($0 == 1 ? "Ticket" : "Tickets")" } ?? ""
            let reference = prompt.reference.map { "Booking \($0): " } ?? ""
            return
                "\(reference)collect \(amount)\(party) before checking in Ticket \(prompt.ticket.number)."
        case .paid(let prompt):
            let lead =
                prompt.payment.state == .not_required
                ? "This Booking has no payment due." : "The Booking is paid."
            return "\(lead) Go ahead and scan Ticket \(prompt.ticket.number)."
        case .wrongEvent:
            return "This Ticket is for a different Event. Don't admit it here."
        case .ticketNotFound:
            return "Bookie doesn't recognise this code. Scan again or find the Booking."
        case .undone(let ticket):
            return "Check-in undone. Ticket \(ticket.number) is not checked in."
        case .staleUndo(let ticket):
            let since = ticket.checkIn.map { " at \(time($0.checkedInAt))" } ?? ""
            return
                "Ticket \(ticket.number) was checked in again\(since), so the earlier check-in was not undone."
        case .uncertain(let action):
            return
                "Bookie couldn't confirm \(action.description). Don't treat it as done. Bookie retries when the connection returns."
        case .failed(let message):
            return message
        }
    }
}

/// An action whose outcome is unknown because the response was lost.
public enum UncertainAction: Hashable, Sendable {
    case checkIn
    case undo
    case payment

    var description: String {
        switch self {
        case .checkIn: "the check-in"
        case .undo: "the undo"
        case .payment: "the payment"
        }
    }
}

public enum DoorFormat {
    public static func amount(_ minor: Int, currency: String, locale: Locale = .current) -> String {
        let formatter = NumberFormatter()
        formatter.numberStyle = .currency
        formatter.currencyCode = currency
        formatter.locale = locale
        let digits = formatter.maximumFractionDigits
        let value = Decimal(minor) / pow(10, digits)
        return formatter.string(from: value as NSDecimalNumber) ?? "\(value) \(currency)"
    }

    public static func eventDate(_ event: DoorEvent, locale: Locale = .current) -> String {
        var style = Date.FormatStyle(date: .abbreviated, time: .shortened)
        style.timeZone = TimeZone(identifier: event.timeZone) ?? .current
        style.locale = locale
        return event.startsAt.formatted(style)
    }

    public static func time(_ date: Date, timeZone: TimeZone, locale: Locale = .current) -> String {
        var style = Date.FormatStyle(date: .omitted, time: .shortened)
        style.timeZone = timeZone
        style.locale = locale
        return date.formatted(style)
    }
}
