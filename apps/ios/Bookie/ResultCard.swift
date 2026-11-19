import BookieDoor
import SwiftUI

/// Shows a door result in text, with the actions staff can take next.
struct ResultCard: View {
    let store: DoorStore
    let result: DoorResult
    var findBooking: (() -> Void)?

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            VStack(alignment: .leading, spacing: 4) {
                Label(result.title, systemImage: symbol)
                    .font(.title2.bold())
                    .foregroundStyle(tint)
                Text(result.message(timeZone: store.timeZone))
                    .fixedSize(horizontal: false, vertical: true)
            }
            .accessibilityElement(children: .combine)

            actions
                .disabled(!store.canSubmit && !isRecovery)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding()
        .background(tint.opacity(0.12), in: .rect(cornerRadius: 12))
    }

    @ViewBuilder
    private var actions: some View {
        HStack {
            switch result {
            case .checkedIn:
                undoButton
            case .alreadyCheckedIn:
                undoButton
                dismissButton
            case .paymentRequired:
                Button("Record payment") { Task { await store.recordPayment() } }
                    .buttonStyle(.borderedProminent)
                dismissButton
            case .paid(let prompt):
                Button("Check in Ticket \(prompt.ticket.number)") {
                    Task { await store.checkInPaidTicket() }
                }
                .buttonStyle(.borderedProminent)
                dismissButton
            case .ticketNotFound:
                Button("Scan again") { store.scanAgain() }
                    .buttonStyle(.borderedProminent)
                if let findBooking {
                    Button("Find Booking", action: findBooking)
                }
            case .uncertain:
                Button("Try now") { Task { await store.reconnect() } }
                    .buttonStyle(.borderedProminent)
            case .noLongerCheckedIn, .wrongEvent, .staleUndo, .failed:
                dismissButton
            case .undone:
                EmptyView()
            }
        }
    }

    @ViewBuilder
    private var undoButton: some View {
        if let target = result.undoTarget {
            Button("Undo check-in") { store.requestUndo(target) }
        }
    }

    private var dismissButton: some View {
        Button("Dismiss") { store.dismissResult() }
    }

    private var isRecovery: Bool {
        if case .uncertain = result { true } else { false }
    }

    private var symbol: String {
        switch result {
        case .checkedIn: "checkmark.circle.fill"
        case .paid, .undone: "checkmark.circle"
        case .paymentRequired: "creditcard"
        case .alreadyCheckedIn, .staleUndo, .noLongerCheckedIn: "exclamationmark.circle.fill"
        case .wrongEvent, .ticketNotFound, .failed: "xmark.octagon.fill"
        case .uncertain: "questionmark.circle.fill"
        }
    }

    private var tint: Color {
        switch result {
        case .checkedIn, .paid, .undone: .green
        case .paymentRequired, .alreadyCheckedIn, .staleUndo, .noLongerCheckedIn, .uncertain:
            .orange
        case .wrongEvent, .ticketNotFound, .failed: .red
        }
    }
}
