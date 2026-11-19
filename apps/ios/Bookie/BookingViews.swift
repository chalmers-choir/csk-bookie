import BookieDoor
import SwiftUI

/// Searches the selected Event's Bookings by reference or contact name.
struct FindBookingView: View {
    let store: DoorStore
    let open: (String) -> Void

    @Environment(\.colorScheme) private var colorScheme
    @FocusState private var queryFocused: Bool
    @State private var query: String
    @State private var isLoadingResults = false

    private var palette: BookiePalette { BookiePalette(isDark: colorScheme == .dark) }
    private var canSearch: Bool {
        !isLoadingResults && !query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    init(store: DoorStore, open: @escaping (String) -> Void) {
        self.store = store
        self.open = open
        _query = State(initialValue: store.searchQuery)
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 24) {
                if let event = store.selectedEvent {
                    StaffPassHeader(
                        palette: palette, title: Text(event.title),
                        subtitle: Text(DoorFormat.eventDate(event)))
                }

                Text("Find Booking")
                    .font(.largeTitle.weight(.bold))
                    .accessibilityAddTraits(.isHeader)

                searchForm
                results
            }
            .frame(maxWidth: 420, alignment: .leading)
            .padding(.horizontal, 24)
            .padding(.top, 16)
            .padding(.bottom, 28)
            .frame(maxWidth: .infinity)
        }
        .scrollDismissesKeyboard(.interactively)
        .safeAreaInset(edge: .bottom) { ConnectionBanner(store: store) }
        .foregroundStyle(palette.ink)
        .background(palette.paper.ignoresSafeArea())
        .tint(palette.accent)
        #if os(macOS)
            .navigationTitle("Find Booking")
        #endif
    }

    private var searchForm: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                TextField("Reference or guest name", text: $query)
                    .autocorrectionDisabled()
                    .focused($queryFocused)
                    .submitLabel(.search)
                    .onSubmit(search)
                    .padding(.horizontal, 14)
                    .padding(.vertical, 12)
                    .frame(minHeight: 52)
                    .background(palette.surface, in: RoundedRectangle(cornerRadius: 12))
                    .overlay {
                        RoundedRectangle(cornerRadius: 12)
                            .strokeBorder(
                                queryFocused ? palette.accent : palette.border,
                                lineWidth: queryFocused ? 2 : 1
                            )
                            .allowsHitTesting(false)
                    }

                Button(action: search) {
                    Image(systemName: "magnifyingglass")
                        .font(.body.weight(.semibold))
                        .foregroundStyle(canSearch ? .white : palette.muted)
                        .frame(minWidth: 52, minHeight: 52)
                        .background(
                            canSearch ? palette.indigo : palette.accent.opacity(0.12),
                            in: RoundedRectangle(cornerRadius: 12)
                        )
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Search")
                .disabled(!canSearch)
            }
            Text("Verify the guest in person before checking in a Ticket.")
                .font(.footnote)
                .foregroundStyle(palette.muted)
        }
    }

    @ViewBuilder
    private var results: some View {
        if isLoadingResults && store.searchResults.isEmpty {
            ProgressView("Searching…")
                .font(.subheadline)
        } else {
            if let message = store.searchMessage {
                Text(message)
                    .font(.subheadline)
                    .foregroundStyle(palette.muted)
            }

            if !store.searchResults.isEmpty {
                LazyVStack(spacing: 12) {
                    ForEach(store.searchResults, id: \.id) { booking in
                        Button {
                            open(booking.id)
                        } label: {
                            BookingSummaryRow(booking: booking, palette: palette)
                        }
                        .buttonStyle(.plain)
                        .accessibilityHint("Opens the Booking and its Tickets")
                    }

                    if store.nextSearchOffset != nil {
                        Button("Show more") {
                            loadResults { await store.loadMoreSearchResults() }
                        }
                        .frame(minHeight: 44)
                        .disabled(isLoadingResults)
                    }
                }
            }
        }
    }

    private func search() {
        guard canSearch else { return }
        queryFocused = false
        let submittedQuery = query
        loadResults { await store.search(submittedQuery) }
    }

    private func loadResults(_ load: @escaping () async -> Void) {
        guard !isLoadingResults else { return }
        isLoadingResults = true
        Task {
            defer { isLoadingResults = false }
            await load()
        }
    }
}

private struct BookingSummaryRow: View {
    let booking: DoorBookingSummary
    let palette: BookiePalette

    var body: some View {
        HStack(spacing: 16) {
            VStack(alignment: .leading, spacing: 5) {
                Text(booking.contactName)
                    .font(.title3.weight(.semibold))
                    .foregroundStyle(palette.ink)
                Text(booking.reference)
                    .font(.subheadline.monospaced().weight(.medium))
                    .foregroundStyle(palette.accent)
                Text("\(booking.checkedInCount) of \(booking.ticketCount) checked in")
                    .font(.subheadline)
                    .foregroundStyle(palette.muted)
                PaymentLine(payment: booking.payment)
                    .font(.subheadline)
            }
            .frame(maxWidth: .infinity, alignment: .leading)

            Image(systemName: "chevron.forward")
                .font(.footnote.weight(.semibold))
                .foregroundStyle(palette.accent)
                .accessibilityHidden(true)
        }
        .padding(16)
        .background(palette.surface, in: RoundedRectangle(cornerRadius: 12))
        .overlay {
            RoundedRectangle(cornerRadius: 12)
                .strokeBorder(palette.border.opacity(0.65))
                .allowsHitTesting(false)
        }
        .contentShape(RoundedRectangle(cornerRadius: 12))
        .accessibilityElement(children: .combine)
    }
}

private struct PaymentLine: View {
    let payment: DoorPayment
    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        switch payment.state {
        case .not_required:
            Text("No payment due").foregroundStyle(.secondary)
        case .paid:
            Label("Paid", systemImage: "checkmark.circle").foregroundStyle(
                colorScheme == .dark ? .green : Color(red: 0.13, green: 0.41, blue: 0.28))
        case .due:
            Label(
                "\(DoorFormat.amount(payment.amountDueMinor, currency: payment.currency)) due",
                systemImage: "creditcard"
            )
            .foregroundStyle(
                colorScheme == .dark ? .orange : Color(red: 0.55, green: 0.29, blue: 0.05))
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
