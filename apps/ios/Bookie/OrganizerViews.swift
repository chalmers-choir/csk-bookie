import BookieAPI
import BookieDoor
import SwiftUI

private typealias OrganizerEvent = Components.Schemas.OrganizerEvent
private typealias Performance = Components.Schemas.OrganizerPerformance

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
                } header: {
                    Text("Your Events")
                }
                ForEach(events, id: \.id) { event in
                    Section(event.title.isEmpty ? "Untitled Event" : event.title) {
                        ForEach(event.performances, id: \.id) { performance in
                            NavigationLink(value: OrganizerRoute.manage(performance.id)) {
                                VStack(alignment: .leading, spacing: 5) {
                                    Text(
                                        organizerDate(
                                            performance.startsAt, zone: performance.timeZone)
                                    )
                                    .font(.headline)
                                    Text(performance.venue).font(.subheadline)
                                    Text(reservationSummary(performance))
                                        .font(.caption).foregroundStyle(.secondary)
                                }
                            }
                            .swipeActions(edge: .trailing) {
                                if let doorEvent = store.events.first(where: {
                                    $0.id == performance.id
                                }) {
                                    Button("Door", systemImage: "qrcode.viewfinder") {
                                        store.select(doorEvent)
                                    }.tint(.blue)
                                }
                            }
                        }
                        NavigationLink(value: OrganizerRoute.addPerformance(event.id)) {
                            Label("Add Performance", systemImage: "calendar.badge.plus")
                        }
                        NavigationLink(value: OrganizerRoute.editEvent(event.id)) {
                            Label("Event settings", systemImage: "slider.horizontal.3")
                        }
                    }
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
                        Label("Open Door Performances", systemImage: "qrcode.viewfinder")
                    }
                    Button("Sign out", role: .destructive) { Task { await store.signOut() } }
                }
            }
            .navigationTitle("Organizer")
            .navigationDestination(for: OrganizerRoute.self) { route in
                switch route {
                case .new:
                    OrganizerEventForm(store: store, mode: .newEvent) { _ in
                        path.removeLast()
                        Task { await load() }
                    }
                case .editEvent(let id):
                    if let event = events.first(where: { $0.id == id }) {
                        OrganizerEventForm(store: store, mode: .editEvent(event)) { _ in
                            Task { await load() }
                        }
                    }
                case .addPerformance(let id):
                    if let event = events.first(where: { $0.id == id }) {
                        OrganizerEventForm(
                            store: store,
                            mode: .addPerformance(event, source: event.performances.last)
                        ) { _ in
                            Task { await load() }
                        }
                    }
                case .manage(let id):
                    if let event = events.first(where: {
                        $0.performances.contains { $0.id == id }
                    }), let performance = event.performances.first(where: { $0.id == id }) {
                        OrganizerEventManageView(
                            store: store,
                            event: event,
                            performance: performance,
                            onChanged: { Task { await load() } }
                        )
                    } else {
                        ContentUnavailableView(
                            "Performance not found", systemImage: "calendar.badge.exclamationmark")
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
            case .ok(let response):
                events = try response.body.json
                error = nil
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
    case editEvent(String)
    case addPerformance(String)
    case manage(String)
    case doorEvents
}

private struct OrganizerEventManageView: View {
    let store: DoorStore
    let event: OrganizerEvent
    let performance: Performance
    let onChanged: () -> Void
    @State private var current: Performance
    @State private var message: String?
    @State private var isWorking = false
    @State private var confirmsPublish = false
    @State private var confirmsUnpublish = false

    init(
        store: DoorStore, event: OrganizerEvent, performance: Performance,
        onChanged: @escaping () -> Void
    ) {
        self.store = store
        self.event = event
        self.performance = performance
        self.onChanged = onChanged
        _current = State(initialValue: performance)
    }

    var body: some View {
        List {
            Section("Status") {
                LabeledContent(
                    "Publication",
                    value: current.status == .published
                        ? "Published" : (current.hasBeenPublished ? "Unpublished" : "Draft"))
                LabeledContent("Bookings", value: bookingLabel(current))
                if let capacity = current.capacity {
                    LabeledContent(
                        "Tickets reserved",
                        value: "\(current.reservedTicketCount) of \(capacity)")
                }
                if let path = event.publicPath, let url = store.publicEventURL(path: path) {
                    ShareLink(item: url) {
                        Label("Share Event link", systemImage: "square.and.arrow.up")
                    }
                }
                if current.status == .published,
                    let url = store.publicEventURL(
                        path: "/events/\(event.slug)?performance=\(current.id)")
                {
                    ShareLink(item: url) {
                        Label("Share Performance link", systemImage: "square.and.arrow.up")
                    }
                }
            }
            Section("Performance") {
                LabeledContent(
                    "Event", value: event.title.isEmpty ? "Untitled Event" : event.title)
                LabeledContent("Venue", value: current.venue)
                LabeledContent("Address", value: current.address)
                LabeledContent(
                    "Starts", value: organizerDate(current.startsAt, zone: current.timeZone))
                LabeledContent("Time zone", value: current.timeZone)
                if event.freeEntry {
                    LabeledContent("Entry", value: "Free entry")
                } else {
                    LabeledContent("Capacity", value: current.capacity.map(String.init) ?? "")
                    LabeledContent(
                        "Price classes",
                        value: event.priceClasses.map(\.name).joined(separator: ", "))
                }
            }
            Section("Other Performances") {
                ForEach(event.performances.filter { $0.id != current.id }, id: \.id) { show in
                    NavigationLink(value: OrganizerRoute.manage(show.id)) {
                        Text("\(organizerDate(show.startsAt, zone: show.timeZone)) · \(show.venue)")
                    }
                }
                NavigationLink("Duplicate Performance") {
                    OrganizerEventForm(
                        store: store, mode: .addPerformance(event, source: current)
                    ) { _ in onChanged() }
                }
            }
            Section("Manage") {
                NavigationLink("Preview guest Event page") {
                    OrganizerPreviewView(store: store, event: event, onPublished: onChanged)
                }
                NavigationLink("Edit Performance") {
                    OrganizerEventForm(store: store, mode: .editPerformance(event, current)) {
                        _ in onChanged()
                    }
                }
                NavigationLink("Edit Event settings") {
                    OrganizerEventForm(store: store, mode: .editEvent(event)) { _ in onChanged() }
                }
                NavigationLink("Door Staff access") {
                    DoorStaffGrantsView(store: store, event: event)
                }
                if current.status == .published {
                    Button(current.bookingsPaused ? "Resume bookings" : "Pause bookings") {
                        Task { await change(current.bookingsPaused ? .resume : .pause) }
                    }.disabled(isWorking)
                } else if !current.started {
                    Button(
                        current.hasBeenPublished ? "Republish Performance" : "Publish Performance"
                    ) {
                        confirmsPublish = true
                    }
                    .disabled(isWorking)
                }
                if current.status == .published && !current.hasBookings {
                    Button("Unpublish Performance", role: .destructive) { confirmsUnpublish = true }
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
        .navigationTitle(event.title.isEmpty ? "Performance" : event.title)
        .navigationBarTitleDisplayMode(.inline)
        .onChange(of: performance) { _, updated in current = updated }
        .confirmationDialog("Publish this Performance?", isPresented: $confirmsPublish) {
            Button(current.hasBeenPublished ? "Republish" : "Publish") {
                Task { await change(.publish) }
            }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text(
                event.hasBeenPublished
                    ? "Guests will see it at /events/\(event.slug)."
                    : "Guests will see it at /events/\(event.slug). The link and currency are fixed from now on."
            )
        }
        .confirmationDialog("Unpublish this Performance?", isPresented: $confirmsUnpublish) {
            Button("Unpublish", role: .destructive) { Task { await change(.unpublish) } }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("Guests can still see any other published Performances.")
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
        let path = Operations.publishPerformance.Input.Path(performanceId: current.id)
        do {
            let updated: Performance?
            switch action {
            case .publish:
                if case .ok(let response) = try await client.publishPerformance(path: path) {
                    updated = try response.body.json
                } else {
                    updated = nil
                }
            case .unpublish:
                if case .ok(let response) = try await client.unpublishPerformance(
                    path: .init(performanceId: current.id))
                {
                    updated = try response.body.json
                } else {
                    updated = nil
                }
            case .pause:
                if case .ok(let response) = try await client.pausePerformanceBookings(
                    path: .init(performanceId: current.id))
                {
                    updated = try response.body.json
                } else {
                    updated = nil
                }
            case .resume:
                if case .ok(let response) = try await client.resumePerformanceBookings(
                    path: .init(performanceId: current.id))
                {
                    updated = try response.body.json
                } else {
                    updated = nil
                }
            }
            if let updated {
                current = updated
                onChanged()
                message = "Performance updated."
            } else {
                message = "Bookie couldn’t change the Performance. Refresh and try again."
            }
        } catch {
            message = "Bookie couldn’t change the Performance. Check your connection and try again."
        }
    }
}

private struct OrganizerPreviewView: View {
    let store: DoorStore
    let event: OrganizerEvent
    let onPublished: () -> Void
    @State private var selection: String?
    @State private var ready = Set<String>()
    @State private var published = Set<String>()
    @State private var isPublishing = false
    @State private var publishMessage: String?
    @State private var preview: Components.Schemas.PublicEvent?
    @State private var message: String?

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                Label("Private preview", systemImage: "eye")
                    .font(.headline).foregroundStyle(.secondary)
                if event.performances.count > 1 {
                    Picker("Preview Performance", selection: $selection) {
                        ForEach(event.performances, id: \.id) { show in
                            Text(organizerDate(show.startsAt, zone: show.timeZone)).tag(
                                Optional(show.id))
                        }
                    }
                    .onAppear { if selection == nil { selection = event.performances.first?.id } }
                }
                let drafts = event.performances.filter {
                    $0.status == .draft && !$0.started && !published.contains($0.id)
                }
                if !drafts.isEmpty {
                    ForEach(drafts, id: \.id) { show in
                        Toggle(
                            "Publish \(organizerDate(show.startsAt, zone: show.timeZone))",
                            isOn: Binding(
                                get: { ready.contains(show.id) },
                                set: {
                                    if $0 { ready.insert(show.id) } else { ready.remove(show.id) }
                                }
                            ))
                    }
                    Button("Publish selected Performances") { Task { await publish() } }
                        .disabled(ready.isEmpty || isPublishing)
                }
                if let publishMessage { Text(publishMessage).foregroundStyle(.secondary) }
                if let preview {
                    let show =
                        preview.performances.first(where: { $0.id == selection })
                        ?? preview.performances.first
                    Text(preview.title.isEmpty ? "Untitled Event" : preview.title).font(
                        .largeTitle.bold())
                    if let show {
                        Text(organizerDate(show.startsAt, zone: show.timeZone)).font(.headline)
                        Text(show.venue).font(.title3)
                    }
                    Text(preview.summary).font(.headline)
                    Text(preview.body)
                    if let paymentNote = preview.paymentNote {
                        Text(paymentNote).foregroundStyle(.secondary)
                    }
                    Divider()
                    Text("Tickets").font(.title2.bold())
                    if let currency = preview.currency {
                        ForEach(preview.priceClasses, id: \.id) { price in
                            HStack {
                                Text(price.name)
                                Spacer()
                                Text(money(price.onlinePriceMinor, currency: currency))
                            }.padding(.vertical, 5)
                        }
                    } else {
                        Text("Free entry")
                    }
                    if let show {
                        Label(bookingLabel(show.bookingState), systemImage: "ticket")
                            .font(.subheadline.weight(.semibold))
                            .padding(.top, 8)
                    }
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
        .task { await loadPreview() }
    }

    private func loadPreview() async {
        guard let client = store.managementClient else {
            message = "Your session has ended."
            return
        }
        do {
            switch try await client.previewOrganizerEvent(path: .init(eventId: event.id)) {
            case .ok(let response):
                preview = try response.body.json
                message = nil
            default:
                preview = nil
                message = "Couldn’t load the Event preview."
            }
        } catch {
            preview = nil
            message = "Couldn’t reach Bookie. Check your connection and try again."
        }
    }

    private func publish() async {
        guard let client = store.managementClient else { return }
        isPublishing = true
        defer { isPublishing = false }
        do {
            let response = try await client.publishPerformances(
                path: .init(eventId: event.id),
                body: .json(.init(performanceIds: Array(ready))))
            if case .ok = response {
                published.formUnion(ready)
                ready.removeAll()
                publishMessage = "Selected Performances published."
                onPublished()
                await loadPreview()
            } else {
                publishMessage =
                    "Couldn’t publish. Check the Event title, summary and body, and that no selected Performance has started."
            }
        } catch {
            publishMessage = "Couldn’t publish the selected Performances. Try again."
        }
    }
}

private struct DoorStaffGrantsView: View {
    let store: DoorStore
    let event: OrganizerEvent
    private var performances: [Performance] { event.performances }
    @State private var assignments = Set<String>()
    @State private var editingGrantID: String?
    @State private var editedAssignments = Set<String>()
    @State private var grants: [Components.Schemas.DoorStaffGrant] = []
    @State private var name = ""
    @State private var revealedCode: String?
    @State private var message: String?
    @State private var isWorking = false

    var body: some View {
        List {
            Section("Issue access") {
                Text(
                    "One code covers the selected Performances. Access to each ends six hours after its start."
                )
                .font(.footnote).foregroundStyle(.secondary)
                TextField("Volunteer name", text: $name).textContentType(.name)
                assignmentToggles($assignments)
                Button("Issue sign-in code") { Task { await issue() } }
                    .disabled(isWorking || assignments.isEmpty)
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
                            "\(grant.status.rawValue.capitalized) · until \(organizerDate(grant.expiresAt, zone: performances.first?.timeZone ?? "Europe/Stockholm"))"
                        )
                        .font(.caption).foregroundStyle(.secondary)
                        ForEach(
                            performances.filter { grant.performanceIds.contains($0.id) }, id: \.id
                        ) { show in
                            Text(organizerDate(show.startsAt, zone: show.timeZone)).font(.caption)
                        }
                        if grant.status != .revoked {
                            if editingGrantID == grant.id {
                                assignmentToggles($editedAssignments)
                                Button("Save assignments") {
                                    Task { await updateAssignments(grant) }
                                }
                                .disabled(isWorking || editedAssignments.isEmpty)
                                Button("Cancel") { editingGrantID = nil }
                            } else {
                                Button("Edit Performances") {
                                    editedAssignments = Set(grant.performanceIds)
                                    editingGrantID = grant.id
                                }
                                if grant.status == .active {
                                    Button("Rotate code") { Task { await rotate(grant) } }
                                }
                                Button("Revoke", role: .destructive) {
                                    Task { await revoke(grant) }
                                }
                            }
                        }
                    }.padding(.vertical, 3)
                }
            }
            if let message { Section { Text(message).foregroundStyle(.secondary) } }
        }
        .navigationTitle("Door Staff access")
        .navigationBarTitleDisplayMode(.inline)
        .task {
            if assignments.isEmpty {
                assignments = Set(performances.filter { !$0.started }.map(\.id))
            }
            await load()
        }
        .refreshable { await load() }
    }

    private func assignmentToggles(_ selection: Binding<Set<String>>) -> some View {
        ForEach(performances, id: \.id) { show in
            Toggle(
                "\(organizerDate(show.startsAt, zone: show.timeZone)) · \(show.venue)",
                isOn: Binding(
                    get: { selection.wrappedValue.contains(show.id) },
                    set: { enabled in
                        if enabled {
                            selection.wrappedValue.insert(show.id)
                        } else {
                            selection.wrappedValue.remove(show.id)
                        }
                    }))
        }
    }

    private func updateAssignments(_ grant: Components.Schemas.DoorStaffGrant) async {
        guard let client = store.managementClient else { return }
        isWorking = true
        defer { isWorking = false }
        do {
            if case .ok = try await client.updateDoorStaffAssignments(
                path: .init(grantId: grant.id),
                body: .json(.init(performanceIds: Array(editedAssignments))))
            {
                editingGrantID = nil
                await load()
                return
            }
            message = "Couldn’t update the Performance assignments."
        } catch { message = "Couldn’t update the Performance assignments." }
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
                    performanceIds: Array(assignments),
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

private enum OrganizerFormMode {
    case newEvent
    case editEvent(OrganizerEvent)
    case addPerformance(OrganizerEvent, source: Performance?)
    case editPerformance(OrganizerEvent, Performance)
}

/// One form for the Event's shared settings or for one Performance, depending on `mode`.
private struct OrganizerEventForm: View {
    let store: DoorStore
    let mode: OrganizerFormMode
    let onSaved: (String) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var slug = ""
    @State private var title = ""
    @State private var summary = ""
    @State private var eventBody = ""
    @State private var paymentNote = ""
    @State private var eventVenue = ""
    @State private var eventAddress = ""
    @State private var differentLocation = false
    @State private var venue = ""
    @State private var address = ""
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

    private var event: OrganizerEvent? {
        switch mode {
        case .newEvent: nil
        case .editEvent(let event), .addPerformance(let event, _), .editPerformance(let event, _):
            event
        }
    }
    private var editsEvent: Bool {
        switch mode {
        case .newEvent, .editEvent: true
        case .addPerformance, .editPerformance: false
        }
    }
    private var performance: Performance? {
        if case .editPerformance(_, let show) = mode { return show }
        return nil
    }
    private var fieldsLocked: Bool { event?.hasBeenPublished == true }
    /// A Free-entry Event has no ticket settings, capacity or booking window to edit here.
    private var freeEntry: Bool { event?.freeEntry == true }
    private var scheduleLocked: Bool { performance?.hasBookings == true }
    private var started: Bool { performance.map { $0.status == .published && $0.started } ?? false }

    var body: some View {
        Form {
            if editsEvent {
                Section("Shared Event details") {
                    TextField("Event link (slug)", text: $slug).textInputAutocapitalization(.never)
                        .disabled(fieldsLocked)
                    TextField("Title", text: $title)
                    TextField("Summary", text: $summary, axis: .vertical).lineLimit(2...4)
                    TextField("Body", text: $eventBody, axis: .vertical).lineLimit(3...12)
                    TextField("Payment note (optional)", text: $paymentNote, axis: .vertical)
                }
                Section("Location") {
                    TextField("Venue", text: $eventVenue)
                    TextField("Address", text: $eventAddress)
                }
                if !freeEntry {
                    Section("Shared ticket settings") {
                        TextField("Currency", text: $currency).textInputAutocapitalization(
                            .characters
                        )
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
                                TextField("Online price", text: $price.online).keyboardType(
                                    .decimalPad)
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
                }
            } else {
                Section("Performance schedule") {
                    Toggle("Different location", isOn: $differentLocation).disabled(scheduleLocked)
                    if differentLocation {
                        TextField("Venue", text: $venue).disabled(scheduleLocked)
                        TextField("Address", text: $address).disabled(scheduleLocked)
                    }
                    if !freeEntry {
                        TextField("Capacity", text: $capacity).keyboardType(.numberPad).disabled(
                            started)
                    }
                    TextField("Time zone", text: $timeZone).disabled(scheduleLocked)
                    TextField("Starts at · YYYY-MM-DDTHH:mm", text: $startsAt)
                        .textInputAutocapitalization(.never).disabled(scheduleLocked)
                    if !freeEntry {
                        TextField("Bookings open · optional", text: $opensAt)
                            .textInputAutocapitalization(.never).disabled(started)
                        TextField("Bookings close · optional", text: $closesAt)
                            .textInputAutocapitalization(.never).disabled(started)
                    }
                    Text(
                        "Times use the Performance time zone. Leave booking times blank to use the defaults."
                    ).font(.caption).foregroundStyle(.secondary)
                }
            }
            if let message { Section { Text(message).foregroundStyle(.red) } }
            Section {
                Button {
                    Task { await save() }
                } label: {
                    if isSaving { ProgressView() } else { Text(saveLabel) }
                }.disabled(isSaving)
            }
        }
        .navigationTitle(formTitle)
        .navigationBarTitleDisplayMode(.inline)
        .onAppear(perform: populate)
    }

    private var formTitle: String {
        switch mode {
        case .newEvent: "New Event"
        case .editEvent: "Event settings"
        case .addPerformance: "Add Performance"
        case .editPerformance: "Edit Performance"
        }
    }

    private var saveLabel: String {
        switch mode {
        case .newEvent: "Create Event"
        case .editEvent: "Save Event settings"
        case .addPerformance: "Add Performance"
        case .editPerformance: "Save Performance"
        }
    }

    private func populate() {
        if let event {
            slug = event.slug
            title = event.title
            summary = event.summary
            eventBody = event.body
            paymentNote = event.paymentNote ?? ""
            eventVenue = event.venue
            eventAddress = event.address
            allowReservations = event.allowReservations
            if let eventCurrency = event.currency {
                currency = eventCurrency
                priceClasses = event.priceClasses.map { price in
                    PriceClassDraft(
                        id: price.id, name: price.name,
                        online: major(price.onlinePriceMinor, currency: eventCurrency),
                        door: price.doorPriceMinor.map { major($0, currency: eventCurrency) } ?? "")
                }
            }
        }
        let show: Performance?
        switch mode {
        case .editPerformance(_, let performance): show = performance
        case .addPerformance(_, let source): show = source
        default: show = nil
        }
        if let show {
            differentLocation = show.locationOverride != nil
            venue = show.locationOverride?.venue ?? ""
            address = show.locationOverride?.address ?? ""
            timeZone = show.schedule.timeZone
            capacity = show.capacity.map(String.init) ?? ""
            if performance != nil {
                startsAt = show.schedule.startsAtLocal
                opensAt = show.schedule.bookingOpensAtLocal ?? ""
                closesAt = show.schedule.bookingClosesAtLocal ?? ""
            }
        }
    }

    private func eventPayload() -> [String: Any]? {
        let copy: [String: Any] = [
            "slug": slug,
            "title": title.trimmingCharacters(in: .whitespacesAndNewlines),
            "summary": summary.trimmingCharacters(in: .whitespacesAndNewlines),
            "body": eventBody.trimmingCharacters(in: .whitespacesAndNewlines),
            "paymentNote": paymentNote.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                ? NSNull() : paymentNote.trimmingCharacters(in: .whitespacesAndNewlines) as Any,
            "venue": eventVenue.trimmingCharacters(in: .whitespacesAndNewlines),
            "address": eventAddress.trimmingCharacters(in: .whitespacesAndNewlines),
        ]
        if freeEntry {
            guard !slug.isEmpty else {
                message = "Enter the Event link."
                return nil
            }
            return copy
        }
        guard !slug.isEmpty, !priceClasses.isEmpty else {
            message = "Enter the Event link and at least one price class."
            return nil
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
            return nil
        }
        return copy.merging([
            "priceClasses": prices.map { price in
                [
                    "id": price.id,
                    "name": price.name,
                    "onlinePriceMinor": price.onlinePriceMinor,
                    "doorPriceMinor": price.doorPriceMinor.map { $0 as Any } ?? NSNull(),
                ] as [String: Any]
            },
            "allowReservations": allowReservations,
            "currency": currency,
        ]) { _, ticketed in ticketed }
    }

    private func performancePayload() -> [String: Any]? {
        let places = Int(capacity)
        guard freeEntry || (places.map { $0 >= (performance?.reservedTicketCount ?? 0) } ?? false),
            !differentLocation
                || (!venue.trimmingCharacters(in: .whitespaces).isEmpty
                    && !address.trimmingCharacters(in: .whitespaces).isEmpty),
            validLocal(startsAt), opensAt.isEmpty || validLocal(opensAt),
            closesAt.isEmpty || validLocal(closesAt),
            TimeZone(identifier: timeZone) != nil
        else {
            message = "Check the location, dates and capacity."
            return nil
        }
        var payload: [String: Any] = [
            "locationOverride": differentLocation
                ? [
                    "venue": venue.trimmingCharacters(in: .whitespacesAndNewlines),
                    "address": address.trimmingCharacters(in: .whitespacesAndNewlines),
                ] as Any : NSNull(),
            "schedule": [
                "timeZone": timeZone,
                "startsAtLocal": startsAt,
                "bookingOpensAtLocal": opensAt.isEmpty || freeEntry ? NSNull() : opensAt as Any,
                "bookingClosesAtLocal": closesAt.isEmpty || freeEntry ? NSNull() : closesAt as Any,
            ] as [String: Any],
        ]
        if !freeEntry, let places { payload["capacity"] = places }
        return payload
    }

    private func save() async {
        let request: (payload: [String: Any], path: String, method: String)?
        switch mode {
        case .newEvent:
            request = eventPayload().map { ($0, "api/staff/events", "POST") }
        case .editEvent(let event):
            request = eventPayload().map { ($0, "api/staff/events/\(event.id)", "PATCH") }
        case .addPerformance(let event, _):
            request = performancePayload().map {
                ($0, "api/staff/events/\(event.id)/performances", "POST")
            }
        case .editPerformance(_, let show):
            request = performancePayload().map {
                ($0, "api/staff/performances/\(show.id)", "PATCH")
            }
        }
        guard let request else { return }
        isSaving = true
        defer { isSaving = false }
        do {
            let data = try JSONSerialization.data(withJSONObject: request.payload)
            let id = try await store.sendOrganizerJSON(
                data, path: request.path, method: request.method)
            onSaved(id)
            if case .newEvent = mode {} else { dismiss() }
        } catch DoorStore.OrganizerRequestError.sessionEnded {
            message = "Your session has ended. Sign in again."
        } catch DoorStore.OrganizerRequestError.rejected(let code) {
            switch code {
            case "EVENT_SLUG_IN_USE": message = "Another Event already uses this link."
            case "EVENT_COPY_REQUIRED":
                message = "A published Event needs a title, summary and body."
            case "EVENT_SLUG_OR_CURRENCY_LOCKED":
                message =
                    "The link and currency were fixed when the first Performance was published."
            case "PERFORMANCE_LOCKED":
                message =
                    "The date, time, time zone and location were fixed when the first Booking was made."
            case "PERFORMANCE_ALREADY_STARTED":
                message = "Capacity and booking times are fixed after the performance starts."
            case "PERFORMANCE_CAPACITY_BELOW_RESERVED":
                message = "Capacity can’t be lower than the number of Tickets already reserved."
            case "INVALID_REQUEST":
                message =
                    "The schedule or settings are invalid. Check the booking window and required fields."
            default: message = "Bookie rejected these settings. Check the values and try again."
            }
        } catch {
            message = "Bookie couldn’t save. Check your connection and try again."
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

private func reservationSummary(_ show: Performance) -> String {
    guard let capacity = show.capacity else { return bookingLabel(show) }
    return "\(bookingLabel(show)) · \(show.reservedTicketCount) of \(capacity) reserved"
}

private func bookingLabel(_ show: Performance) -> String {
    if show.status == .draft { return "Draft" }
    if show.bookingsPaused { return "Paused" }
    switch show.bookingState {
    case nil, ._empty: return "Free entry"
    case .open: return "Booking open"
    case .not_yet_open: return "Not yet open"
    case .closed: return "Booking closed"
    case .sold_out: return "Sold out"
    }
}

private func bookingLabel(_ state: Components.Schemas.PublicPerformance.bookingStatePayload?)
    -> String
{
    switch state {
    case nil, ._empty: "Free entry"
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
