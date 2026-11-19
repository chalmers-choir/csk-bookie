import BookieDoor
import SwiftUI

/// Searches the selected Event's Bookings by reference or contact name.
struct FindBookingView: View {
    let store: DoorStore
    let open: (String) -> Void
    @State private var query = ""

    var body: some View {
        List {
            Section {
                TextField("Reference or name", text: $query)
                    .autocorrectionDisabled()
                    .submitLabel(.search)
                    .onSubmit { Task { await store.search(query) } }
            } footer: {
                Text("Verify the guest in person before checking in a Ticket.")
            }

            if let message = store.searchMessage {
                Text(message).foregroundStyle(.secondary)
            }

            ForEach(store.searchResults, id: \.id) { booking in
                Button {
                    open(booking.id)
                } label: {
                    BookingSummaryRow(booking: booking)
                }
            }

            if store.nextSearchOffset != nil {
                Button("Show more") { Task { await store.loadMoreSearchResults() } }
            }
        }
        .safeAreaInset(edge: .top) { EventHeader(store: store) }
        .safeAreaInset(edge: .bottom) { ConnectionBanner(store: store) }
        .navigationTitle("Find Booking")
    }
}

private struct BookingSummaryRow: View {
    let booking: DoorBookingSummary

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(booking.contactName).font(.headline)
            Text(
                "\(booking.reference) · \(booking.checkedInCount) of \(booking.ticketCount) checked in"
            )
            PaymentLine(payment: booking.payment)
        }
        .accessibilityElement(children: .combine)
    }
}

private struct PaymentLine: View {
    let payment: DoorPayment

    var body: some View {
        switch payment.state {
        case .not_required:
            Text("No payment due").foregroundStyle(.secondary)
        case .paid:
            Label("Paid", systemImage: "checkmark.circle").foregroundStyle(.green)
        case .due:
            Label(
                "\(DoorFormat.amount(payment.amountDueMinor, currency: payment.currency)) due",
                systemImage: "creditcard"
            )
            .foregroundStyle(.orange)
        }
    }
}

/// One Booking's payment and Tickets, for manual admission and undo.
struct BookingDetailView: View {
    let store: DoorStore
    let bookingId: String
    @State private var confirmingPayment = false

    var body: some View {
        List {
            if let result = store.result {
                ResultCard(store: store, result: result)
                    .listRowInsets(EdgeInsets())
            }

            if let booking = store.booking, booking.id == bookingId {
                Section {
                    LabeledContent("Reference", value: booking.reference)
                    LabeledContent("Contact", value: booking.contactName)
                    LabeledContent(
                        "Checked in", value: "\(booking.checkedInCount) of \(booking.ticketCount)")
                    PaymentLine(payment: booking.payment)
                    if booking.payment.state == .due {
                        Button("Record payment") { confirmingPayment = true }
                            .disabled(!store.canSubmit)
                    }
                }

                Section("Tickets") {
                    ForEach(booking.tickets, id: \.id) { ticket in
                        TicketRow(store: store, ticket: ticket, payment: booking.payment)
                    }
                }
            } else {
                ProgressView()
            }
        }
        .safeAreaInset(edge: .top) { EventHeader(store: store) }
        .safeAreaInset(edge: .bottom) { ConnectionBanner(store: store) }
        .navigationTitle("Booking")
        .task(id: bookingId) {
            store.dismissResult()
            await store.openBooking(bookingId)
        }
        .onDisappear { store.closeBooking() }
        .confirmationDialog(
            "Record payment?", isPresented: $confirmingPayment, titleVisibility: .visible
        ) {
            Button("Payment collected") { Task { await store.recordPaymentForBooking() } }
        } message: {
            if let payment = store.booking?.payment {
                Text(
                    "Record \(DoorFormat.amount(payment.amountDueMinor, currency: payment.currency)) for the whole Booking."
                )
            }
        }
    }
}

private struct TicketRow: View {
    let store: DoorStore
    let ticket: DoorTicket
    let payment: DoorPayment

    var body: some View {
        HStack {
            VStack(alignment: .leading) {
                Text("Ticket \(ticket.number)").font(.headline)
                if let checkIn = ticket.checkIn {
                    Text(
                        "Checked in at \(DoorFormat.time(checkIn.checkedInAt, timeZone: store.timeZone))"
                    )
                    .foregroundStyle(.secondary)
                } else {
                    Text("Not checked in").foregroundStyle(.secondary)
                }
            }
            Spacer()
            if ticket.checkIn != nil {
                Button("Undo") { store.requestUndo(ticket: ticket) }
                    .accessibilityLabel("Undo check-in for Ticket \(ticket.number)")
            } else {
                Button("Check in") { Task { await store.checkIn(ticketId: ticket.id) } }
                    .buttonStyle(.borderedProminent)
                    .accessibilityLabel("Check in Ticket \(ticket.number)")
            }
        }
        .buttonStyle(.bordered)
        .disabled(!store.canSubmit)
    }
}
