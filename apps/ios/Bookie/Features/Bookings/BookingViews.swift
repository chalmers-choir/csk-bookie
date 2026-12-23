import BookieAPI
import BookieDoor
import SwiftUI

/// Searches the selected Event's Bookings by reference or contact name.
struct FindBookingView: View {
    let store: DoorStore
    let open: (String) -> Void

    @Environment(\.colorScheme) private var colorScheme
    @FocusState private var queryFocused: Bool
    @State private var query: String

    private var palette: BookiePalette { BookiePalette(isDark: colorScheme == .dark) }
    private var searchTerm: String {
        String(decoding: query.utf16.prefix(100), as: UTF16.self)
            .trimmingCharacters(in: .whitespacesAndNewlines)
    }

    init(store: DoorStore, open: @escaping (String) -> Void) {
        self.store = store
        self.open = open
        _query = State(initialValue: store.searchQuery)
    }

    var body: some View {
        let term = searchTerm
        BookingPage(store: store, palette: palette) {
            Text("Find Booking")
                .font(.largeTitle.weight(.bold))
                .foregroundStyle(palette.ink)
                .accessibilityAddTraits(.isHeader)

            searchForm
            results(for: term)
        }
        .task(id: term) {
            if !term.isEmpty {
                do {
                    try await Task.sleep(for: .milliseconds(300))
                } catch {
                    return
                }
            }
            await store.search(term)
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
                    .onSubmit { queryFocused = false }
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

                if !query.isEmpty {
                    Button {
                        query = ""
                    } label: {
                        Image(systemName: "xmark.circle.fill")
                            .font(.body.weight(.semibold))
                            .foregroundStyle(palette.muted)
                            .frame(minWidth: 44, minHeight: 44)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Clear search")
                }
            }
            Text("Verify the guest in person before checking in a Ticket.")
                .font(.footnote)
                .foregroundStyle(palette.muted)
        }
    }

    @ViewBuilder
    private func results(for term: String) -> some View {
        if term != store.searchQuery || (store.isLoadingSearch && store.searchResults.isEmpty) {
            ProgressView(term.isEmpty ? "Loading Bookings…" : "Searching…")
                .font(.subheadline)
        } else {
            LazyVStack(alignment: .leading, spacing: 12) {
                ForEach(store.searchResults, id: \.id) { booking in
                    Button {
                        open(booking.id)
                    } label: {
                        BookingSummaryRow(booking: booking, palette: palette)
                    }
                    .buttonStyle(.plain)
                    .accessibilityHint("Opens the Booking and its Tickets")
                }

                if let message = store.searchMessage {
                    Text(message)
                        .font(.subheadline)
                        .foregroundStyle(palette.muted)
                }
                if store.searchFailed {
                    Button("Try again") {
                        Task {
                            if store.nextSearchCursor == nil {
                                await store.search(term)
                            } else {
                                await store.loadMoreSearchResults()
                            }
                        }
                    }
                    .frame(minHeight: 44)
                } else if let cursor = store.nextSearchCursor {
                    Color.clear
                        .frame(height: 1)
                        .accessibilityHidden(true)
                        .task(id: cursor) { await store.loadMoreSearchResults() }
                    if store.isLoadingSearch {
                        ProgressView("Loading more Bookings…")
                            .font(.subheadline)
                    }
                }
            }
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
    @AccessibilityFocusState private var paymentFocused: Bool

    private var palette: BookiePalette { BookiePalette(isDark: colorScheme == .dark) }

    private var paymentRequired: Bool {
        guard case .paymentRequired(let prompt) = store.result,
            prompt.bookingId == bookingId, store.booking?.id == bookingId
        else { return false }
        return store.booking?.payment.state == .due
    }

    private var detailResult: DoorResult? {
        switch store.result {
        case .paymentRequired, .paid: nil
        default: store.result
        }
    }

    var body: some View {
        ScrollViewReader { scroll in
            BookingPage(store: store, palette: palette) {
                if let booking = store.booking, booking.id == bookingId {
                    bookingHeading(booking)

                    if let result = detailResult {
                        ResultCard(store: store, result: result)
                    }

                    paymentSummary(booking)
                        .id("payment")
                    tickets(booking)
                    if store.identity?.role == .organizer {
                        OrganizerTicketDeliveryView(store: store, bookingId: booking.id)
                    }
                } else {
                    Text("Booking")
                        .font(.largeTitle.weight(.bold))
                        .foregroundStyle(palette.ink)
                        .accessibilityAddTraits(.isHeader)
                    if let result = detailResult {
                        ResultCard(store: store, result: result)
                    }
                    ProgressView("Loading Booking…")
                        .font(.subheadline)
                }
            }
            .onChange(of: paymentRequired && !store.isWorking, initial: true) { _, required in
                paymentFocused = required
                guard required else { return }
                scroll.scrollTo("payment", anchor: .top)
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
                if paymentRequired {
                    Text("Record payment before checking in.")
                        .font(.subheadline)
                        .foregroundStyle(palette.ink)
                        .accessibilityFocused($paymentFocused)
                }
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

private struct OrganizerTicketDeliveryView: View {
    let store: DoorStore
    let bookingId: String
    @State private var delivery: Components.Schemas.TicketDeliverySummary?
    @State private var message: String?
    @State private var isWorking = false

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text("Ticket delivery").font(.headline)
            if let delivery {
                Text(
                    "\(delivery.recipientEmail) · \(delivery.deliveryLocale.rawValue.uppercased())"
                )
                .font(.subheadline)
                Text(statusText(delivery.status)).font(.caption).foregroundStyle(.secondary)
            }
            if let message { Text(message).font(.caption).foregroundStyle(.secondary) }
            Button("Resend Tickets") { Task { await resend() } }
                .disabled(isWorking || delivery?.status == .queued)
        }
        .padding()
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(.thinMaterial, in: RoundedRectangle(cornerRadius: 12))
        .task {
            await load()
            while !Task.isCancelled && delivery?.status == .queued {
                try? await Task.sleep(for: .seconds(2))
                await load()
            }
        }
    }

    private func load() async {
        guard let client = store.managementClient else { return }
        do {
            if case .ok(let response) = try await client.getTicketDelivery(
                path: .init(bookingId: bookingId))
            {
                delivery = try response.body.json
            }
        } catch { message = "Couldn’t load Ticket delivery status." }
    }

    private func resend() async {
        guard let client = store.managementClient else { return }
        isWorking = true
        defer { isWorking = false }
        do {
            switch try await client.resendTickets(path: .init(bookingId: bookingId)) {
            case .ok(let response):
                delivery = try response.body.json
                message = "Tickets queued for delivery."
            default: message = "Couldn’t resend Tickets. Try again."
            }
        } catch { message = "Couldn’t resend Tickets. Check your connection and try again." }
    }

    private func statusText(_ status: Components.Schemas.TicketDeliverySummary.statusPayload)
        -> String
    {
        switch status {
        case .queued: "Delivery queued"
        case .accepted: "Mail service accepted the delivery"
        case .needs_attention: "Delivery needs attention"
        }
    }
}

private struct BookingPage<Content: View>: View {
    let store: DoorStore
    let palette: BookiePalette
    @ViewBuilder let content: () -> Content

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 24) {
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
