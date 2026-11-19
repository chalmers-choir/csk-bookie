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
        BookingPage(store: store, palette: palette) {
            Text("Find Booking")
                .font(.largeTitle.weight(.bold))
                .foregroundStyle(palette.ink)
                .accessibilityAddTraits(.isHeader)

            searchForm
            results
        }
        .scrollDismissesKeyboard(.interactively)
        #if os(macOS)
            .navigationTitle("Find Booking")
        #endif
    }

    private var searchForm: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                TextField("Reference or guest name", text: $query)
                    .foregroundStyle(palette.ink)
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
        .bookingCard(palette)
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

    @Environment(\.colorScheme) private var colorScheme
    @State private var confirmingPayment = false

    private var palette: BookiePalette { BookiePalette(isDark: colorScheme == .dark) }

    var body: some View {
        BookingPage(store: store, palette: palette) {
            if let booking = store.booking, booking.id == bookingId {
                bookingHeading(booking)

                if let result = store.result {
                    ResultCard(store: store, result: result)
                }

                paymentSummary(booking)
                tickets(booking)
            } else {
                Text("Booking")
                    .font(.largeTitle.weight(.bold))
                    .foregroundStyle(palette.ink)
                    .accessibilityAddTraits(.isHeader)
                if let result = store.result {
                    ResultCard(store: store, result: result)
                }
                ProgressView("Loading Booking…")
                    .font(.subheadline)
            }
        }
        #if os(macOS)
            .navigationTitle("Booking")
        #endif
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

    private func bookingHeading(_ booking: DoorBooking) -> some View {
        VStack(alignment: .leading, spacing: 5) {
            Text(booking.contactName)
                .font(.largeTitle.weight(.bold))
                .foregroundStyle(palette.ink)
                .accessibilityAddTraits(.isHeader)
            Text(booking.reference)
                .font(.subheadline.monospaced().weight(.medium))
                .foregroundStyle(palette.accent)
                .accessibilityLabel("Booking reference \(booking.reference)")
        }
    }

    private func paymentSummary(_ booking: DoorBooking) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("\(booking.checkedInCount) of \(booking.ticketCount) checked in")
                .font(.headline)
                .foregroundStyle(palette.ink)
            PaymentLine(payment: booking.payment)
                .font(.subheadline)

            if booking.payment.state == .due {
                PaymentConfirmationSlider(
                    title: "Slide to record payment",
                    onConfirm: { Task { await store.recordPaymentForBooking() } },
                    onAccessibleConfirm: { confirmingPayment = true }
                )
                .disabled(!store.canSubmit)
                .padding(.top, 4)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .bookingCard(palette)
    }

    private func tickets(_ booking: DoorBooking) -> some View {
        LazyVStack(alignment: .leading, spacing: 12) {
            Text("Tickets")
                .font(.title3.weight(.semibold))
                .foregroundStyle(palette.ink)
                .accessibilityAddTraits(.isHeader)

            ForEach(booking.tickets, id: \.id) { ticket in
                TicketRow(store: store, ticket: ticket, palette: palette)
            }
        }
    }
}

private struct TicketRow: View {
    let store: DoorStore
    let ticket: DoorTicket
    let palette: BookiePalette

    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        let layout =
            dynamicTypeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 12))
            : AnyLayout(HStackLayout(spacing: 12))

        layout {
            VStack(alignment: .leading, spacing: 5) {
                Text("Ticket \(ticket.number)")
                    .font(.headline)
                    .foregroundStyle(palette.ink)
                if let checkIn = ticket.checkIn {
                    Text(
                        "Checked in at \(DoorFormat.time(checkIn.checkedInAt, timeZone: store.timeZone))"
                    )
                } else {
                    Text("Not checked in")
                }
            }
            .font(.subheadline)
            .foregroundStyle(palette.muted)
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityElement(children: .combine)

            ticketAction
                .controlSize(.large)
                .disabled(!store.canSubmit)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .bookingCard(palette)
    }

    @ViewBuilder
    private var ticketAction: some View {
        if ticket.checkIn != nil {
            Button("Undo") { store.requestUndo(ticket: ticket) }
                .buttonStyle(.bordered)
                .accessibilityLabel("Undo check-in for Ticket \(ticket.number)")
        } else {
            Button {
                Task { await store.checkIn(ticketId: ticket.id) }
            } label: {
                Text("Check in").foregroundStyle(.white)
            }
            .buttonStyle(.borderedProminent)
            .tint(palette.indigo)
            .accessibilityLabel("Check in Ticket \(ticket.number)")
        }
    }
}

private struct BookingPage<Content: View>: View {
    let store: DoorStore
    let palette: BookiePalette
    @ViewBuilder let content: () -> Content

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 24) {
                if let event = store.selectedEvent {
                    StaffPassHeader(
                        palette: palette, title: Text(event.title),
                        subtitle: Text(DoorFormat.eventDate(event)))
                }
                content()
            }
            .frame(maxWidth: 420, alignment: .leading)
            .padding(.horizontal, 24)
            .padding(.top, 16)
            .padding(.bottom, 28)
            .frame(maxWidth: .infinity)
        }
        .safeAreaInset(edge: .bottom, spacing: 0) {
            if store.connection == .interrupted {
                ConnectionBanner(store: store)
                    .bookingCard(palette)
                    .frame(maxWidth: 420)
                    .padding(.horizontal, 24)
                    .padding(.vertical, 8)
                    .frame(maxWidth: .infinity)
                    .background(palette.paper.ignoresSafeArea(edges: .bottom))
            }
        }
        .background(palette.paper.ignoresSafeArea())
        .tint(palette.accent)
    }
}

extension View {
    fileprivate func bookingCard(_ palette: BookiePalette) -> some View {
        self
            .padding(16)
            .background(palette.surface, in: RoundedRectangle(cornerRadius: 12))
            .overlay {
                RoundedRectangle(cornerRadius: 12)
                    .strokeBorder(palette.border.opacity(0.65))
                    .allowsHitTesting(false)
            }
    }
}
