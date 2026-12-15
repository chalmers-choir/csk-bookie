import BookieAPI
import BookieDoor
import SwiftUI

#if os(iOS)
    import PhotosUI
    import UIKit
#endif

struct WallTimePicker: View {
    let label: String
    @Binding var value: String
    let zone: String

    static func formatter(_ zone: String) -> DateFormatter {
        let format = DateFormatter()
        format.locale = Locale(identifier: "en_US_POSIX")
        format.timeZone = TimeZone(identifier: zone) ?? .current
        format.dateFormat = "yyyy-MM-dd'T'HH:mm"
        return format
    }
    static func string(_ date: Date, zone: String) -> String { formatter(zone).string(from: date) }
    var body: some View {
        DatePicker(
            label,
            selection: Binding(
                get: { Self.formatter(zone).date(from: value) ?? Date() },
                set: { value = Self.string($0, zone: zone) }
            ), displayedComponents: [.date, .hourAndMinute]
        )
        .environment(\.timeZone, TimeZone(identifier: zone) ?? .current)
    }
}

struct OptionalWallTime: View {
    let label: String
    @Binding var value: String
    let zone: String
    let suggested: String
    var body: some View {
        Toggle(label, isOn: Binding(get: { !value.isEmpty }, set: { value = $0 ? suggested : "" }))
        if !value.isEmpty { WallTimePicker(label: "When", value: $value, zone: zone) }
    }
}

struct OrganizerPayments: View {
    let store: DoorStore
    @State private var overview: Components.Schemas.PaymentOverview?
    @State private var price = "135"
    @State private var quantity = 2
    @State private var offset = 0
    @State private var review = false
    @State private var busy = false
    @State private var error: String?
    @Environment(\.openURL) private var openURL
    @Environment(\.scenePhase) private var phase
    private var unit: Int { minor(price, currency: "SEK") ?? 0 }

    var body: some View {
        List {
            if let error { Text(error).foregroundStyle(.red) }
            if let overview {
                Section {
                    LabeledContent("Live key", value: overview.liveEnabled ? "Configured" : "Off")
                    Toggle("Needs review only", isOn: $review)
                        .onChange(of: review) { _, _ in
                            offset = 0
                            Task { await load() }
                        }
                } footer: {
                    Text("Enable online payment separately in each event’s ticket settings.")
                }
                Section("Guest payments") {
                    if overview.payments.isEmpty {
                        Text("No matching payments").foregroundStyle(.secondary)
                    }
                    ForEach(overview.payments, id: \.id) { row in
                        VStack(alignment: .leading, spacing: 5) {
                            Text(row.title).font(.headline)
                            Text(row.startsAt, style: .date).font(.caption)
                            LabeledContent(
                                row.status.replacingOccurrences(of: "_", with: " ").capitalized,
                                value: money(row.totalMinor, currency: "SEK"))
                            if let reference = row.reference {
                                Text(reference).font(.subheadline.monospaced())
                            }
                            if let payment = row.paymentId {
                                Text(payment).font(.caption.monospaced()).textSelection(.enabled)
                            }
                            if row.status == "needs_review" {
                                Text("Paid without tickets. Check the payment in Mollie.")
                                    .foregroundStyle(.orange)
                            }
                            if ["pending", "expired"].contains(row.status), row.paymentId != nil {
                                check("live", row.id)
                            }
                        }.padding(.vertical, 4)
                    }
                    if offset > 0 {
                        Button("Newer payments") {
                            offset -= 25
                            Task { await load() }
                        }
                    }
                    if overview.hasMore {
                        Button("Older payments") {
                            offset += 25
                            Task { await load() }
                        }
                    }
                }
                Section {
                    if overview.demoEnabled {
                        LabeledContent("Price (SEK)") {
                            TextField("135", text: $price).keyboardType(.decimalPad)
                                .multilineTextAlignment(.trailing)
                        }
                        Stepper("Tickets · \(quantity)", value: $quantity, in: 1...10)
                        Button("Test payment · \(money(unit*quantity,currency:"SEK"))") {
                            Task { await demo() }
                        }
                        .disabled(!(1...1_000_000).contains(unit))
                    } else {
                        Text("Configure the Mollie test key to run a simulation.")
                    }
                    ForEach(overview.demos, id: \.id) { row in
                        VStack(alignment: .leading, spacing: 4) {
                            Text(
                                "\(money(row.unitMinor*row.quantity,currency:"SEK")) · \(row.status)"
                            ).bold()
                            Text(row.createdAt, style: .relative).font(.caption)
                            Text(row.webhookAt == nil ? "No webhook yet" : "Webhook received").font(
                                .caption)
                            if row.paymentId != nil && overview.demoEnabled {
                                check("demo", row.id)
                            }
                        }
                    }
                } header: {
                    Text("Spring concert · Demo")
                } footer: {
                    Text(
                        "Simulated payments only. No money moves and no tickets are issued. Return here after checkout and pull to refresh."
                    )
                }
            } else if error == nil {
                ProgressView("Loading payments…")
            }
        }.disabled(busy).navigationTitle("Payments")
            .task { await load() }.refreshable { await load() }
            .onChange(of: phase) { _, next in if next == .active { Task { await load() } } }
    }

    private func check(_ kind: String, _ id: String) -> some View {
        Button("Check Mollie") {
            Task {
                busy = true
                defer { busy = false }
                do {
                    _ = try await store.organizerData(
                        path: "api/staff/payments/\(kind)/\(id)/refresh", method: "POST")
                    await load()
                } catch { self.error = "Couldn’t verify the payment." }
            }
        }.buttonStyle(.bordered)
    }
    private func load() async {
        do {
            guard let client = store.managementClient,
                case .ok(let response) = try await client.listPayments(
                    query: .init(offset: offset, review: review ? .yes : .no))
            else { throw DoorStore.OrganizerRequestError.invalidResponse }
            overview = try response.body.json
            error = nil
        } catch { self.error = "Couldn’t load payments. Pull to retry." }
    }
    private func demo() async {
        guard !busy else { return }
        busy = true
        defer { busy = false }
        do {
            let data = try await store.organizerData(
                path: "api/staff/payments/demo", method: "POST",
                body: JSONSerialization.data(withJSONObject: [
                    "unitMinor": unit, "quantity": quantity,
                ]), contentType: "application/json")
            guard let object = try JSONSerialization.jsonObject(with: data) as? [String: String],
                let link = object["checkoutUrl"], let url = URL(string: link), url.scheme == "https"
            else { throw DoorStore.OrganizerRequestError.invalidResponse }
            openURL(url)
        } catch { self.error = "Couldn’t start the test payment." }
    }
}

struct OrganizerDiscountsView: View {
    let store: DoorStore
    let event: Components.Schemas.OrganizerEvent
    @State private var data: Components.Schemas.OrganizerDiscounts?
    @State private var error: String?
    @State private var editor: DiscountEditorMode?

    var body: some View {
        List {
            if let error { Text(error).foregroundStyle(.red) }
            if let data {
                Section("Code-only prices") {
                    ForEach(data.priceClasses, id: \.id) { price in
                        Button {
                            editor = .price(price)
                        } label: {
                            LabeledContent(
                                price.name, value: money(price.priceMinor, currency: data.currency))
                        }
                    }
                    Button("Add price class", systemImage: "plus") { editor = .price(nil) }
                }
                Section("Discount codes") {
                    ForEach(data.codes, id: \.id) { code in
                        Button {
                            editor = .code(code)
                        } label: {
                            VStack(alignment: .leading, spacing: 5) {
                                LabeledContent(code.code, value: code.state.rawValue.capitalized)
                                    .font(.headline)
                                Text(
                                    "\(code.confirmed) confirmed · \(code.held) held · \(code.remaining.map(String.init) ?? "Unlimited") remaining"
                                ).font(.caption).foregroundStyle(.secondary)
                            }
                        }
                    }
                    Button("New code", systemImage: "tag") { editor = .code(nil) }.disabled(
                        data.priceClasses.isEmpty)
                }
            } else if error == nil {
                ProgressView("Loading discounts…")
            }
        }.navigationTitle("Discount codes").task { await load() }.refreshable { await load() }
            .sheet(item: $editor) { mode in
                if let data {
                    DiscountEditor(
                        store: store, eventID: event.id, data: data, mode: mode,
                        onSaved: { Task { await load() } })
                }
            }
    }
    private func load() async {
        do {
            guard let client = store.managementClient,
                case .ok(let response) = try await client.listOrganizerDiscounts(
                    path: .init(eventId: event.id))
            else { throw DoorStore.OrganizerRequestError.invalidResponse }
            data = try response.body.json
            error = nil
        } catch { self.error = "Couldn’t load discounts. Pull to retry." }
    }
}

private enum DiscountEditorMode: Identifiable {
    case price(Components.Schemas.DiscountPriceClass?)
    case code(Components.Schemas.OrganizerDiscountCode?)
    var id: String {
        switch self {
        case .price(let p): p?.id ?? "new-price"
        case .code(let c): c?.id ?? "new-code"
        }
    }
}

private struct DiscountEditor: View {
    let store: DoorStore
    let eventID: String
    let data: Components.Schemas.OrganizerDiscounts
    let mode: DiscountEditorMode
    let onSaved: () -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var name = ""
    @State private var price = ""
    @State private var selected = ""
    @State private var limit = ""
    @State private var note = ""
    @State private var expiry = ""
    @State private var disabled = false
    @State private var busy = false
    @State private var error: String?
    let zone = "Europe/Stockholm"
    var body: some View {
        NavigationStack {
            Form {
                switch mode {
                case .price:
                    TextField("Price class name", text: $name)
                    LabeledContent(data.currency) {
                        TextField("Price", text: $price).keyboardType(.decimalPad)
                            .multilineTextAlignment(.trailing)
                    }
                case .code(let code):
                    TextField("Code", text: $name).autocorrectionDisabled()
                        .textInputAutocapitalization(.characters).disabled(code != nil)
                    Picker("Price class", selection: $selected) {
                        ForEach(data.priceClasses, id: \.id) { p in Text(p.name).tag(p.id) }
                    }.disabled(code != nil)
                    LabeledContent("Ticket limit") {
                        TextField("Unlimited", text: $limit).multilineTextAlignment(.trailing)
                            .keyboardType(.numberPad)
                    }
                    TextField("Internal note", text: $note, axis: .vertical)
                    OptionalWallTime(
                        label: "Expires in Stockholm", value: $expiry, zone: zone,
                        suggested: WallTimePicker.string(
                            Date().addingTimeInterval(86400), zone: zone))
                    if let code {
                        Toggle("Disabled", isOn: $disabled)
                        ForEach(code.performances, id: \.performanceId) { show in
                            Section(show.startsAt.formatted()) {
                                Text("\(show.confirmed) confirmed · \(show.held) held")
                                ForEach(show.bookings, id: \.id) { booking in
                                    LabeledContent(
                                        booking.reference, value: String(booking.quantity))
                                }
                            }
                        }
                    }
                }
                if let error { Text(error).foregroundStyle(.red) }
            }.disabled(busy)
                .navigationTitle("Discount settings").navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button("Cancel") { dismiss() }.disabled(busy)
                    }
                    ToolbarItem(placement: .confirmationAction) {
                        Button("Save") { Task { await save() } }.disabled(busy || name.isEmpty)
                    }
                }
                .onAppear {
                    switch mode {
                    case .price(let p):
                        name = p?.name ?? ""
                        price = p.map { major($0.priceMinor, currency: data.currency) } ?? ""
                    case .code(let c):
                        name = c?.code ?? ""
                        selected = c?.priceClassId ?? data.priceClasses.first?.id ?? ""
                        note = c?.note ?? ""
                        expiry = c?.expiresAtLocal ?? ""
                        limit = c?.ticketLimit.map(String.init) ?? ""
                        disabled = c?.state.rawValue == "disabled"
                    }
                }
        }
    }
    private func save() async {
        guard !busy else { return }
        let path = "api/staff/events/\(eventID)/discounts/"
        let suffix: String
        var payload: [String: Any] = [:]
        let id: String?
        switch mode {
        case .price(let existing):
            guard let amount = minor(price, currency: data.currency) else {
                error = "Check the price."
                return
            }
            suffix = "price-classes"
            payload = ["name": name, "priceMinor": amount]
            id = existing?.id
        case .code(let existing):
            suffix = "codes"
            id = existing?.id
            guard limit.isEmpty || (Int(limit) ?? 0) > 0 else {
                error = "Enter a positive limit or leave it blank."
                return
            }
            payload = [
                "note": note.isEmpty ? NSNull() : note as Any,
                "ticketLimit": Int(limit).map { $0 as Any } ?? NSNull(),
                "expiresAtLocal": expiry.isEmpty ? NSNull() : expiry as Any,
            ]
            if existing == nil {
                payload["priceClassId"] = selected
                payload["code"] = name
            } else {
                payload["disabled"] = disabled
            }
        }
        busy = true
        defer { busy = false }
        do {
            _ = try await store.sendOrganizerJSON(
                JSONSerialization.data(withJSONObject: payload),
                path: path + suffix + (id.map { "/" + $0 } ?? ""),
                method: id == nil ? "POST" : "PATCH")
            onSaved()
            dismiss()
        } catch DoorStore.OrganizerRequestError.rejected(let code) {
            switch code {
            case "DISCOUNT_CODE_IN_USE": error = "This event already uses that code."
            case "DISCOUNT_PRICE_CLASS_IN_USE":
                error = "A code uses this price. Create a new price class."
            case "DISCOUNT_LIMIT_BELOW_USED":
                error = "The limit must cover reserved and held tickets."
            default: error = "Check the values and expiry time."
            }
        } catch { self.error = "Couldn’t save the discount. Try again." }
    }
}

#if os(iOS)
    struct EventArtwork: View {
        let store: DoorStore
        let event: Components.Schemas.OrganizerEvent
        let onChanged: () -> Void
        @Environment(\.dismiss) private var dismiss
        @State private var selection: PhotosPickerItem?
        @State private var preview: UIImage?
        @State private var upload: Data?
        @State private var alt = ""
        @State private var credit = ""
        @State private var x = 50.0
        @State private var y = 50.0
        @State private var busy = false
        @State private var removing = false
        @State private var error: String?
        private var path: String { "api/staff/events/\(event.id)/image" }

        var body: some View {
            Form {
                Section {
                    if let preview {
                        Image(uiImage: preview).resizable().scaledToFit().overlay {
                            GeometryReader { proxy in
                                Circle().stroke(.white, lineWidth: 3).shadow(radius: 3).frame(
                                    width: 24, height: 24
                                )
                                .position(
                                    x: proxy.size.width * x / 100, y: proxy.size.height * y / 100)
                            }
                        }.accessibilityLabel(alt)
                    }
                    let photoLabel = preview == nil ? "Choose photo" : "Replace photo"
                    PhotosPicker(selection: $selection, matching: .images) {
                        Label(photoLabel, systemImage: "photo.on.rectangle")
                    }
                }
                if preview != nil || event.image != nil {
                    Section("On the website") {
                        TextField("Describe the image", text: $alt, axis: .vertical)
                        TextField("Photo credit", text: $credit)
                    }
                    Section {
                        Slider(value: $x, in: 0...100) { Text("Horizontal position") }
                        Slider(value: $y, in: 0...100) { Text("Vertical position") }
                    } header: {
                        Text("Crop focus")
                    } footer: {
                        Text("Move the ring to the part of the image that should stay visible.")
                    }
                }
                if let error { Text(error).foregroundStyle(.red) }
                if event.image != nil {
                    Button("Remove image", role: .destructive) { removing = true }
                }
            }
            .disabled(busy)
            .navigationTitle("Event image").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") { Task { await save(remove: false) } }.disabled(
                        busy || preview == nil
                            || alt.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
            }
            .confirmationDialog("Remove this event image?", isPresented: $removing) {
                Button("Remove", role: .destructive) { Task { await save(remove: true) } }
            }
            .task {
                guard let image = event.image else { return }
                alt = image.alt
                credit = image.credit ?? ""
                x = image.focalPoint.x
                y = image.focalPoint.y
                do {
                    let data = try await store.organizerData(path: String(image.url.dropFirst()))
                    if selection == nil { preview = UIImage(data: data) }
                } catch { self.error = "Couldn’t load the current photo." }
            }
            .task(id: selection) {
                guard let selection else { return }
                busy = true
                defer { busy = false }
                do {
                    guard let bytes = try await selection.loadTransferable(type: Data.self),
                        let source = UIImage(data: bytes),
                        let reduced = await source.byPreparingThumbnail(
                            ofSize: CGSize(width: 2000, height: 2000)),
                        let jpeg = reduced.jpegData(compressionQuality: 0.76),
                        jpeg.count <= 1536 * 1024
                    else { throw DoorStore.OrganizerRequestError.invalidResponse }
                    guard !Task.isCancelled else { return }
                    upload = jpeg
                    preview = reduced
                    error = nil
                } catch {
                    self.error = "Choose a smaller photo. The processed image must fit in 1.5 MB."
                }
            }
        }

        private func save(remove: Bool) async {
            guard !busy else { return }
            busy = true
            defer { busy = false }
            do {
                if remove {
                    _ = try await store.organizerData(path: path, method: "DELETE")
                } else {
                    if let upload {
                        let boundary = UUID().uuidString
                        var body = Data()
                        for (key, value) in [("alt", alt), ("credit", credit)] {
                            body.append(
                                Data(
                                    "--\(boundary)\r\nContent-Disposition: form-data; name=\"\(key)\"\r\n\r\n\(value)\r\n"
                                        .utf8))
                        }
                        body.append(
                            Data(
                                "--\(boundary)\r\nContent-Disposition: form-data; name=\"file\"; filename=\"concert.jpg\"\r\nContent-Type: image/jpeg\r\n\r\n"
                                    .utf8))
                        body.append(upload)
                        body.append(Data("\r\n--\(boundary)--\r\n".utf8))
                        _ = try await store.organizerData(
                            path: path, method: "PUT", body: body,
                            contentType: "multipart/form-data; boundary=\(boundary)")
                        self.upload = nil
                        onChanged()
                    }
                    let payload: [String: Any] = [
                        "alt": alt, "credit": credit, "focalPoint": ["x": x, "y": y],
                    ]
                    _ = try await store.sendOrganizerJSON(
                        JSONSerialization.data(withJSONObject: payload), path: path, method: "PATCH"
                    )
                }
                onChanged()
                dismiss()
            } catch {
                self.error = "Couldn’t save all image changes. Check your connection and try again."
            }
        }
    }
#endif
