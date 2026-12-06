import BookieAPI
import BookieDoor
import SwiftUI

private typealias OrganizerEvent = Components.Schemas.OrganizerEvent

struct OrganizerHomeView: View {
    let store: DoorStore
    @State private var events: [OrganizerEvent] = []
    @State private var isLoading = false
    @State private var error: String?
    @State private var path: [OrganizerRoute] = []

    var body: some View {
        NavigationStack(path: $path) {
            List {
                Section {
                    if isLoading && events.isEmpty { ProgressView("Loading Events…") }
                    if let error {
                        Label(error, systemImage: "wifi.exclamationmark")
                        Button("Try again") { Task { await load() } }
                    }
                    ForEach(events, id: \.id) { event in
                        NavigationLink(value: OrganizerRoute.manage(event.id)) {
                            VStack(alignment: .leading, spacing: 5) {
                                Text(event.title.isEmpty ? "Untitled Event" : event.title)
                                    .font(.headline)
                                Text(
                                    "\(event.venue) · \(organizerDate(event.startsAt, zone: event.timeZone))"
                                )
                                .font(.subheadline).foregroundStyle(.secondary)
                                HStack {
                                    Label(
                                        event.status == .published
                                            ? "Published"
                                            : (event.hasBeenPublished ? "Unpublished" : "Draft"),
                                        systemImage: "circle.fill")
                                    Text(
                                        event.bookingsPaused
                                            ? "Bookings paused" : bookingLabel(event))
                                }
                                .font(.caption).foregroundStyle(.secondary)
                            }.padding(.vertical, 4)
                        }
                        .swipeActions(edge: .trailing) {
                            if let doorEvent = store.events.first(where: { $0.id == event.id }) {
                                Button("Door", systemImage: "qrcode.viewfinder") {
                                    store.select(doorEvent)
                                }
                                .tint(.blue)
                            }
                        }
                    }
                } header: {
                    Text("Your Events")
                }

                Section {
                    Button {
                        path.append(.new)
                    } label: {
                        Label("Create Event", systemImage: "plus.circle.fill")
                    }
                    Button {
                        path.append(.doorEvents)
                    } label: {
                        Label("Open Door Events", systemImage: "qrcode.viewfinder")
                    }
                    Button("Sign out", role: .destructive) { Task { await store.signOut() } }
                }
            }
            .navigationTitle("Organizer")
            .navigationDestination(for: OrganizerRoute.self) { route in
                switch route {
                case .new:
                    OrganizerEventForm(store: store) { event in
                        events.insert(event, at: 0)
                        path.removeLast()
                    }
                case .manage(let id):
                    if let event = events.first(where: { $0.id == id }) {
                        OrganizerEventManageView(store: store, event: event) { updated in
                            if let index = events.firstIndex(where: { $0.id == updated.id }) {
                                events[index] = updated
                            }
                        }
                    } else {
                        ContentUnavailableView(
                            "Event not found", systemImage: "calendar.badge.exclamationmark")
                    }
                case .doorEvents:
                    EventPickerView(store: store)
                }
            }
            .task { await load() }
            .refreshable { await load() }
        }
    }

    private func load() async {
        guard !isLoading else { return }
        guard let client = store.managementClient else {
            error = "Your session has ended. Sign in again."
            return
        }
        isLoading = true
        defer { isLoading = false }
        do {
            switch try await client.listOrganizerEvents() {
            case .ok(let response): events = try response.body.json
            case .unauthorized: error = "Your session has ended. Sign in again."
            case .forbidden: error = "Organizer access is required."
            case .badRequest, .internalServerError, .undocumented:
                error = "Couldn’t load Events. Try again."
            }
        } catch {
            self.error = "Couldn’t reach Bookie. Check your connection and try again."
        }
    }
}

private enum OrganizerRoute: Hashable {
    case new
    case manage(String)
    case doorEvents
}

private struct OrganizerEventManageView: View {
    let store: DoorStore
    let event: OrganizerEvent
    let onChanged: (OrganizerEvent) -> Void
    @State private var current: OrganizerEvent
    @State private var message: String?
    @State private var isWorking = false
    @State private var confirmsPublish = false
    @State private var confirmsUnpublish = false

    init(store: DoorStore, event: OrganizerEvent, onChanged: @escaping (OrganizerEvent) -> Void) {
        self.store = store
        self.event = event
        self.onChanged = onChanged
        _current = State(initialValue: event)
    }

    var body: some View {
        List {
            Section("Status") {
                LabeledContent(
                    "Publication",
                    value: current.status == .published
                        ? "Published" : (current.hasBeenPublished ? "Unpublished draft" : "Draft"))
                LabeledContent(
                    "Bookings", value: current.bookingsPaused ? "Paused" : bookingLabel(current))
                LabeledContent(
                    "Tickets reserved",
                    value: "\(current.reservedTicketCount) of \(current.capacity)")
                if let path = current.publicPath { LabeledContent("Public link", value: path) }
                if current.status == .published, let path = current.publicPath,
                    let url = store.publicEventURL(path: path)
                {
                    ShareLink(item: url) {
                        Label("Share Event link", systemImage: "square.and.arrow.up")
                    }
                }
            }
            Section("Event") {
                LabeledContent(
                    "Title", value: current.title.isEmpty ? "Untitled Event" : current.title)
                LabeledContent("Venue", value: current.venue)
                LabeledContent(
                    "Starts", value: organizerDate(current.startsAt, zone: current.timeZone))
                LabeledContent("Time zone", value: current.timeZone)
                LabeledContent("Capacity", value: "\(current.capacity)")
                LabeledContent(
                    "Price classes", value: current.priceClasses.map(\.name).joined(separator: ", ")
                )
            }
            Section("Manage") {
                NavigationLink("Preview guest Event page") {
                    OrganizerPreviewView(store: store, event: current)
                }
                NavigationLink("Edit all Event settings") {
                    OrganizerEventForm(store: store, event: current) { updated in
                        current = updated
                        onChanged(updated)
                    }
                }
                NavigationLink("Door Staff access") {
                    DoorStaffGrantsView(store: store, event: current)
                }
                if current.status == .published {
                    Button(current.bookingsPaused ? "Resume bookings" : "Pause bookings") {
                        Task { await change(current.bookingsPaused ? .resume : .pause) }
                    }.disabled(isWorking)
                } else {
                    Button(current.hasBeenPublished ? "Republish Event" : "Publish Event") {
                        confirmsPublish = true
                    }
                    .disabled(isWorking)
                }
                if current.status == .published && !current.hasBookings {
                    Button("Unpublish Event", role: .destructive) { confirmsUnpublish = true }
                        .disabled(isWorking)
                }
                if let doorEvent = store.events.first(where: { $0.id == current.id }) {
                    Button {
                        store.select(doorEvent)
                    } label: {
                        Label("Open Door", systemImage: "qrcode.viewfinder")
                    }
                }
            }
            if let message { Section { Text(message).foregroundStyle(.secondary) } }
        }
        .navigationTitle(current.title.isEmpty ? "Event" : current.title)
        .navigationBarTitleDisplayMode(.inline)
        .confirmationDialog("Publish this Event?", isPresented: $confirmsPublish) {
            Button(current.hasBeenPublished ? "Republish" : "Publish") {
                Task { await change(.publish) }
            }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("Guests will be able to open the public Event page.")
        }
        .confirmationDialog("Unpublish this Event?", isPresented: $confirmsUnpublish) {
            Button("Unpublish", role: .destructive) { Task { await change(.unpublish) } }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("Guests opening this Event link will see that it is unavailable.")
        }
    }

    private enum Action { case publish, unpublish, pause, resume }
    private func change(_ action: Action) async {
        guard let client = store.managementClient else {
            message = "Your session has ended."
            return
        }
        isWorking = true
        defer { isWorking = false }
        do {
            let updated: OrganizerEvent?
            switch action {
            case .publish:
                let output = try await client.publishOrganizerEvent(
                    path: .init(eventId: current.id))
                if case .ok(let response) = output {
                    updated = try response.body.json
                } else {
                    updated = nil
                }
            case .unpublish:
                let output = try await client.unpublishOrganizerEvent(
                    path: .init(eventId: current.id))
                if case .ok(let response) = output {
                    updated = try response.body.json
                } else {
                    updated = nil
                }
            case .pause:
                let output = try await client.pauseOrganizerEventBookings(
                    path: .init(eventId: current.id))
                if case .ok(let response) = output {
                    updated = try response.body.json
                } else {
                    updated = nil
                }
            case .resume:
                let output = try await client.resumeOrganizerEventBookings(
                    path: .init(eventId: current.id))
                if case .ok(let response) = output {
                    updated = try response.body.json
                } else {
                    updated = nil
                }
            }
            if let updated {
                current = updated
                onChanged(current)
                message = "Event updated."
            } else {
                message = "Bookie couldn’t change the Event. Refresh and try again."
            }
        } catch {
            message = "Bookie couldn’t change the Event. Check your connection and try again."
        }
    }
}

private struct OrganizerPreviewView: View {
    let store: DoorStore
    let event: OrganizerEvent
    @State private var preview: Operations.previewOrganizerEvent.Output.Ok.Body.jsonPayload?
    @State private var message: String?

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                Label("Private preview", systemImage: "eye")
                    .font(.headline).foregroundStyle(.secondary)
                if let preview {
                    Text(preview.title.isEmpty ? "Untitled Event" : preview.title).font(
                        .largeTitle.bold())
                    Text(organizerDate(preview.startsAt, zone: preview.timeZone)).font(.headline)
                    Text(preview.venue).font(.title3)
                    Text(preview.description)
                    Divider()
                    Text("Tickets").font(.title2.bold())
                    ForEach(preview.priceClasses, id: \.id) { price in
                        HStack {
                            Text(price.name)
                            Spacer()
                            Text(money(price.onlinePriceMinor, currency: preview.currency))
                        }.padding(.vertical, 5)
                    }
                    Label(bookingLabel(preview.bookingState), systemImage: "ticket")
                        .font(.subheadline.weight(.semibold))
                        .padding(.top, 8)
                    Text("Booking is disabled in private preview.").font(.caption).foregroundStyle(
                        .secondary)
                } else if let message {
                    ContentUnavailableView(
                        "Preview unavailable", systemImage: "exclamationmark.triangle",
                        description: Text(message))
                } else {
                    ProgressView("Loading preview…")
                }
            }
            .frame(maxWidth: 620, alignment: .leading)
            .padding(24)
            .frame(maxWidth: .infinity, alignment: .center)
        }
        .navigationTitle("Event preview")
        .navigationBarTitleDisplayMode(.inline)
        .task {
            guard let client = store.managementClient else {
                message = "Your session has ended."
                return
            }
            do {
                switch try await client.previewOrganizerEvent(path: .init(eventId: event.id)) {
                case .ok(let response): preview = try response.body.json
                default: message = "Couldn’t load the Event preview."
                }
            } catch { message = "Couldn’t reach Bookie. Check your connection and try again." }
        }
    }
}

private struct DoorStaffGrantsView: View {
    let store: DoorStore
    let event: OrganizerEvent
    @State private var grants: [Components.Schemas.DoorStaffGrant] = []
    @State private var name = ""
    @State private var revealedCode: String?
    @State private var message: String?
    @State private var isWorking = false

    var body: some View {
        List {
            Section("Issue access") {
                Text(
                    "Each volunteer gets an Event-specific sign-in code. Access ends six hours after the scheduled start."
                )
                .font(.footnote).foregroundStyle(.secondary)
                TextField("Volunteer name", text: $name).textContentType(.name)
                Button("Issue sign-in code") { Task { await issue() } }.disabled(isWorking)
                if let revealedCode {
                    VStack(alignment: .leading, spacing: 6) {
                        Text("Show this code to the volunteer. It is only displayed now.").font(
                            .caption)
                        Text(revealedCode).font(.title3.monospaced().weight(.bold)).textSelection(
                            .enabled)
                    }
                }
            }
            Section("Issued access") {
                if grants.isEmpty { Text("No Door Staff grants yet.").foregroundStyle(.secondary) }
                ForEach(grants, id: \.id) { grant in
                    VStack(alignment: .leading, spacing: 5) {
                        Text(grant.displayName).font(.headline)
                        Text(
                            "\(grant.status.rawValue.capitalized) · until \(organizerDate(grant.expiresAt, zone: event.timeZone))"
                        )
                        .font(.caption).foregroundStyle(.secondary)
                        if grant.status == .active {
                            HStack {
                                Button("Rotate code") { Task { await rotate(grant) } }
                                Button("Revoke", role: .destructive) {
                                    Task { await revoke(grant) }
                                }
                            }.font(.subheadline)
                        }
                    }.padding(.vertical, 3)
                }
            }
            if let message { Section { Text(message).foregroundStyle(.secondary) } }
        }
        .navigationTitle("Door Staff access")
        .navigationBarTitleDisplayMode(.inline)
        .task { await load() }
        .refreshable { await load() }
    }

    private func load() async {
        guard let client = store.managementClient else {
            message = "Your session has ended."
            return
        }
        do {
            switch try await client.listDoorStaffGrants(query: .init(eventId: event.id)) {
            case .ok(let response): grants = try response.body.json
            default: message = "Couldn’t load Door Staff access. Try again."
            }
        } catch { message = "Couldn’t reach Bookie. Check your connection and try again." }
    }

    private func issue() async {
        guard !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
            let client = store.managementClient
        else {
            message = "Enter a volunteer name."
            return
        }
        isWorking = true
        defer { isWorking = false }
        do {
            let body = Operations.issueDoorStaffGrant.Input.Body.json(
                .init(
                    eventId: event.id,
                    displayName: name.trimmingCharacters(in: .whitespacesAndNewlines)))
            if case .created(let response) = try await client.issueDoorStaffGrant(body: body) {
                let issued = try response.body.json
                revealedCode = issued.code
                name = ""
                await load()
            } else {
                message = "Couldn’t issue access. Check the Event and try again."
            }
        } catch { message = "Couldn’t issue access. Check your connection and try again." }
    }

    private func rotate(_ grant: Components.Schemas.DoorStaffGrant) async {
        guard let client = store.managementClient else { return }
        isWorking = true
        defer { isWorking = false }
        do {
            if case .ok(let response) = try await client.rotateDoorStaffGrantCode(
                path: .init(grantId: grant.id))
            {
                let issued = try response.body.json
                revealedCode = issued.code
                await load()
            } else {
                message = "That grant is no longer active."
            }
        } catch { message = "Couldn’t rotate the sign-in code." }
    }

    private func revoke(_ grant: Components.Schemas.DoorStaffGrant) async {
        guard let client = store.managementClient else { return }
        isWorking = true
        defer { isWorking = false }
        do {
            if case .ok = try await client.revokeDoorStaffGrant(path: .init(grantId: grant.id)) {
                if revealedCode != nil { revealedCode = nil }
                await load()
            } else {
                message = "Couldn’t revoke this grant."
            }
        } catch { message = "Couldn’t revoke this grant." }
    }
}

private struct OrganizerEventForm: View {
    let store: DoorStore
    var event: OrganizerEvent? = nil
    let onSaved: (OrganizerEvent) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var slug = ""
    @State private var title = ""
    @State private var description = ""
    @State private var venue = ""
    @State private var timeZone = "Europe/Stockholm"
    @State private var startsAt = ""
    @State private var opensAt = ""
    @State private var closesAt = ""
    @State private var capacity = ""
    @State private var currency = "SEK"
    @State private var priceClasses: [PriceClassDraft] = [
        .init(id: UUID().uuidString, name: "Ordinary", online: "0", door: "")
    ]
    @State private var allowReservations = false
    @State private var isSaving = false
    @State private var message: String?

    private var fieldsLocked: Bool { event?.hasBeenPublished == true }
    private var performanceLocked: Bool { event?.hasBookings == true }
    private var scheduleLocked: Bool { performanceLocked && event != nil }

    var body: some View {
        Form {
            Section("Event details") {
                TextField("Event link (slug)", text: $slug).textInputAutocapitalization(.never)
                    .disabled(fieldsLocked)
                TextField("Title", text: $title)
                TextField("Description", text: $description, axis: .vertical).lineLimit(3...8)
                TextField("Venue", text: $venue).disabled(scheduleLocked)
            }
            Section("Performance schedule") {
                TextField("Time zone", text: $timeZone).disabled(scheduleLocked)
                TextField("Starts at · YYYY-MM-DDTHH:mm", text: $startsAt)
                    .textInputAutocapitalization(.never).disabled(scheduleLocked)
                TextField("Bookings open · optional", text: $opensAt).textInputAutocapitalization(
                    .never
                ).disabled(started)
                TextField("Bookings close · optional", text: $closesAt).textInputAutocapitalization(
                    .never
                ).disabled(started)
                Text(
                    "Times use the Event time zone. Leave booking times blank to use the defaults."
                ).font(.caption).foregroundStyle(.secondary)
            }
            Section("Tickets and prices") {
                TextField("Capacity", text: $capacity).keyboardType(.numberPad).disabled(started)
                TextField("Currency", text: $currency).textInputAutocapitalization(.characters)
                    .disabled(fieldsLocked)
                ForEach($priceClasses) { $price in
                    VStack(alignment: .leading) {
                        HStack {
                            TextField("Price class name", text: $price.name)
                            Button(role: .destructive) {
                                priceClasses.removeAll { $0.id == price.id }
                            } label: {
                                Image(systemName: "minus.circle")
                            }
                            .accessibilityLabel("Remove \(price.name)")
                        }
                        TextField("Online price", text: $price.online).keyboardType(.decimalPad)
                        TextField("Door price · optional", text: $price.door).keyboardType(
                            .decimalPad)
                    }
                }
                Button {
                    priceClasses.append(
                        .init(id: UUID().uuidString, name: "", online: "", door: ""))
                } label: {
                    Label("Add price class", systemImage: "plus")
                }
                Toggle("Allow reservations", isOn: $allowReservations)
            }
            if let message { Section { Text(message).foregroundStyle(.red) } }
            Section {
                Button {
                    Task { await save() }
                } label: {
                    if isSaving {
                        ProgressView()
                    } else {
                        Text(event == nil ? "Create draft" : "Save Event settings")
                    }
                }.disabled(isSaving)
            }
        }
        .navigationTitle(event == nil ? "New Event" : "Event settings")
        .navigationBarTitleDisplayMode(.inline)
        .onAppear(perform: populate)
    }

    private var started: Bool {
        guard let event, event.status == .published else { return false }
        return event.startsAt <= Date()
    }

    private func populate() {
        guard let event else { return }
        slug = event.slug
        title = event.title
        description = event.description
        venue = event.venue
        timeZone = event.schedule.timeZone
        startsAt = event.schedule.startsAtLocal
        opensAt = event.schedule.bookingOpensAtLocal ?? ""
        closesAt = event.schedule.bookingClosesAtLocal ?? ""
        capacity = String(event.capacity)
        currency = event.currency
        allowReservations = event.allowReservations
        priceClasses = event.priceClasses.map { price in
            PriceClassDraft(
                id: price.id, name: price.name,
                online: major(price.onlinePriceMinor, currency: event.currency),
                door: price.doorPriceMinor.map { major($0, currency: event.currency) } ?? "")
        }
    }

    private func save() async {
        guard let client = store.managementClient else {
            message = "Your session has ended."
            return
        }
        guard let places = Int(capacity), places >= (event?.reservedTicketCount ?? 0),
            !priceClasses.isEmpty,
            !slug.isEmpty, !venue.trimmingCharacters(in: .whitespaces).isEmpty,
            validLocal(startsAt), opensAt.isEmpty || validLocal(opensAt),
            closesAt.isEmpty || validLocal(closesAt),
            TimeZone(identifier: timeZone) != nil
        else {
            message = "Check the required fields, dates, capacity, and prices."
            return
        }
        let prices = priceClasses.compactMap { price -> Components.Schemas.PriceClass? in
            guard let online = minor(price.online, currency: currency),
                !price.name.trimmingCharacters(in: .whitespaces).isEmpty
            else { return nil }
            let door = price.door.isEmpty ? nil : minor(price.door, currency: currency)
            guard price.door.isEmpty || (door.map { $0 > online } ?? false) else { return nil }
            return .init(
                id: price.id, name: price.name.trimmingCharacters(in: .whitespaces),
                onlinePriceMinor: online, doorPriceMinor: door)
        }
        guard prices.count == priceClasses.count else {
            message =
                "Each price class needs a name and valid prices. Door prices must be higher than online prices."
            return
        }
        let schedule: [String: Any] = [
            "timeZone": timeZone,
            "startsAtLocal": startsAt,
            "bookingOpensAtLocal": opensAt.isEmpty ? NSNull() : opensAt as Any,
            "bookingClosesAtLocal": closesAt.isEmpty ? NSNull() : closesAt as Any,
        ]
        let pricePayload: [[String: Any]] = priceClasses.enumerated().map { index, price in
            [
                "id": price.id,
                "name": price.name.trimmingCharacters(in: .whitespaces),
                "onlinePriceMinor": prices[index].onlinePriceMinor,
                "doorPriceMinor": prices[index].doorPriceMinor.map { $0 as Any } ?? NSNull(),
            ]
        }
        let payload: [String: Any] = [
            "slug": slug,
            "title": title.trimmingCharacters(in: .whitespacesAndNewlines),
            "description": description.trimmingCharacters(in: .whitespacesAndNewlines),
            "venue": venue.trimmingCharacters(in: .whitespacesAndNewlines),
            "schedule": schedule,
            "capacity": places,
            "priceClasses": pricePayload,
            "allowReservations": allowReservations,
            "currency": currency,
        ]
        isSaving = true
        defer { isSaving = false }
        do {
            let data = try JSONSerialization.data(withJSONObject: payload)
            let savedID = try await store.saveOrganizerEvent(json: data, eventID: event?.id)
            switch try await client.getOrganizerEvent(path: .init(eventId: savedID)) {
            case .ok(let response):
                onSaved(try response.body.json)
                if event != nil { dismiss() }
            case .unauthorized:
                message = "Your session has ended. Sign in again."
            default:
                message = "The Event was saved, but Bookie couldn’t reload it. Return and refresh."
            }
        } catch DoorStore.OrganizerRequestError.sessionEnded {
            message = "Your session has ended. Sign in again."
        } catch DoorStore.OrganizerRequestError.rejected(let code) {
            switch code {
            case "EVENT_SLUG_IN_USE": message = "Another Event already uses this link."
            case "EVENT_COPY_REQUIRED": message = "A published Event needs a title and description."
            case "EVENT_HAS_BOOKINGS": message = "This Event already has Bookings."
            case "EVENT_SLUG_OR_CURRENCY_LOCKED":
                message = "The link and currency were fixed when the Event was first published."
            case "EVENT_PERFORMANCE_LOCKED":
                message =
                    "The date, time, time zone and venue were fixed when the first Booking was made."
            case "EVENT_ALREADY_STARTED":
                message = "Capacity and booking times are fixed after the performance starts."
            case "EVENT_CAPACITY_BELOW_RESERVED":
                message = "Capacity can’t be lower than the number of Tickets already reserved."
            case "INVALID_REQUEST":
                message =
                    "The Event schedule or settings are invalid. Check the booking window and required fields."
            default: message = "Bookie rejected these settings. Check the values and try again."
            }
        } catch {
            message = "Bookie couldn’t save the Event. Check your connection and try again."
        }
    }
}

private struct PriceClassDraft: Identifiable {
    var id: String
    var name: String
    var online: String
    var door: String
}

private func validLocal(_ value: String) -> Bool {
    let formatter = DateFormatter()
    formatter.locale = Locale(identifier: "en_US_POSIX")
    formatter.dateFormat = "yyyy-MM-dd'T'HH:mm"
    formatter.isLenient = false
    return formatter.date(from: value) != nil
}

private func minor(_ value: String, currency: String) -> Int? {
    let digits = (NumberFormatter().maximumFractionDigits(for: currency) ?? 2)
    let parts = value.trimmingCharacters(in: .whitespaces).replacingOccurrences(of: ",", with: ".")
        .split(separator: ".", omittingEmptySubsequences: false)
    guard parts.count <= 2, let whole = Int(parts[0]), whole >= 0 else { return nil }
    let fraction = parts.count == 2 ? String(parts[1]) : ""
    guard fraction.count <= digits, fraction.allSatisfy(\.isNumber) else { return nil }
    return whole * Int(pow(10.0, Double(digits)))
        + (Int(fraction.padding(toLength: digits, withPad: "0", startingAt: 0)) ?? 0)
}

private func major(_ amount: Int, currency: String) -> String {
    let digits = NumberFormatter().maximumFractionDigits(for: currency) ?? 2
    let scale = Int(pow(10.0, Double(digits)))
    return digits == 0
        ? String(amount) : String(format: "%d.%0*d", amount / scale, digits, amount % scale)
}

extension NumberFormatter {
    fileprivate func maximumFractionDigits(for currency: String) -> Int? {
        self.numberStyle = .currency
        self.currencyCode = currency
        return self.maximumFractionDigits
    }
}

private func organizerDate(_ date: Date, zone: String) -> String {
    let style = Date.FormatStyle(
        date: .abbreviated,
        time: .shortened,
        timeZone: TimeZone(identifier: zone) ?? .current)
    return date.formatted(style)
}

private func bookingLabel(_ event: OrganizerEvent) -> String {
    switch event.bookingState {
    case .open: "Booking open"
    case .not_yet_open: "Not yet open"
    case .closed: "Booking closed"
    case .sold_out: "Sold out"
    }
}

private func bookingLabel(
    _ state: Operations.previewOrganizerEvent.Output.Ok.Body.jsonPayload.bookingStatePayload
) -> String {
    switch state {
    case .open: "Bookings open"
    case .not_yet_open: "Bookings not yet open"
    case .closed: "Bookings closed"
    case .sold_out: "Sold out"
    }
}

private func money(_ minorUnits: Int, currency: String) -> String {
    let formatter = NumberFormatter()
    formatter.numberStyle = .currency
    formatter.currencyCode = currency
    return formatter.string(
        from: NSNumber(value: minorUnits) as NSNumber, scale: currencyScale(currency))
        ?? "\(minorUnits) \(currency)"
}

private func currencyScale(_ currency: String) -> Decimal {
    Decimal(pow(10.0, Double(NumberFormatter().maximumFractionDigits(for: currency) ?? 2)))
}

extension NumberFormatter {
    fileprivate func string(from number: NSNumber, scale: Decimal) -> String? {
        let value = NSDecimalNumber(decimal: Decimal(number.intValue) / scale)
        return string(from: value)
    }
}
