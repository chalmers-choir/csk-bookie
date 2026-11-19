import BookieDoor
import SwiftUI

/// Shows a door result in text, with the actions staff can take next.
struct ResultCard: View {
    let store: DoorStore
    let result: DoorResult
    var overCamera = false
    var findBooking: (() -> Void)?
    @State private var confirmingPayment = false

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            VStack(alignment: .leading, spacing: 4) {
                Label(result.title, systemImage: symbol)
                    .font(.title2.bold())
                    .foregroundStyle(tint)
                if case .paymentRequired(let prompt) = result {
                    Text(paymentAmount(prompt))
                        .font(.largeTitle.bold().monospacedDigit())
                    if let count = prompt.ticketCount {
                        Text(
                            "Collect once for the Booking’s \(count) \(count == 1 ? "Ticket" : "Tickets")."
                        )
                        .foregroundStyle(.secondary)
                    } else {
                        Text("Collect this amount for the Booking.")
                            .foregroundStyle(.secondary)
                    }
                } else {
                    Text(result.message(timeZone: store.timeZone))
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            .accessibilityElement(children: .combine)

            actions
                .disabled(!store.canSubmit && !isRecovery)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding()
        .background {
            if overCamera {
                RoundedRectangle(cornerRadius: 24).fill(.thickMaterial)
                    .overlay { RoundedRectangle(cornerRadius: 24).strokeBorder(tint.opacity(0.35)) }
            } else {
                RoundedRectangle(cornerRadius: 12).fill(tint.opacity(0.12))
            }
        }
        .alert("Record payment?", isPresented: $confirmingPayment) {
            Button("Record payment") { Task { await store.recordPayment() } }
            Button("Cancel", role: .cancel) {}
        } message: {
            if case .paymentRequired(let prompt) = result {
                Text("Confirm that you collected \(paymentAmount(prompt)) for this Booking.")
            }
        }
    }

    @ViewBuilder
    private var actions: some View {
        if case .paymentRequired = result {
            PaymentConfirmationSlider(
                onConfirm: { Task { await store.recordPayment() } },
                onAccessibleConfirm: { confirmingPayment = true }
            )
            dismissButton
        } else {
            ViewThatFits(in: .horizontal) {
                HStack { buttons }
                VStack(alignment: .leading) { buttons }
            }
        }
    }

    @ViewBuilder private var buttons: some View {
        switch result {
        case .checkedIn:
            undoButton
        case .alreadyCheckedIn:
            undoButton
            dismissButton
        case .paymentRequired:
            EmptyView()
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

    private func paymentAmount(_ prompt: PaymentPrompt) -> String {
        DoorFormat.amount(prompt.payment.amountDueMinor, currency: prompt.payment.currency)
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

struct PaymentConfirmationSlider: View {
    @Environment(\.isEnabled) private var isEnabled
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.layoutDirection) private var layoutDirection
    @GestureState(resetTransaction: Transaction(animation: .snappy)) private var drag: CGFloat =
        0
    @ScaledMetric(relativeTo: .body) private var height = 62.0

    let title: LocalizedStringKey

    let onConfirm: () -> Void
    let onAccessibleConfirm: () -> Void

    init(
        title: LocalizedStringKey = "Slide to confirm", onConfirm: @escaping () -> Void,
        onAccessibleConfirm: @escaping () -> Void
    ) {
        self.title = title
        self.onConfirm = onConfirm
        self.onAccessibleConfirm = onAccessibleConfirm
    }

    private let inset: CGFloat = 5
    private let glow = Color(red: 0.73, green: 0.66, blue: 1)

    var body: some View {
        GeometryReader { geometry in
            let thumb = min(height - 2 * inset, 60)
            let travel = max(0, geometry.size.width - thumb - 2 * inset)
            let direction: CGFloat = layoutDirection == .rightToLeft ? -1 : 1
            let distance = min(max(0, drag * direction), travel)
            let progress = travel > 0 ? distance / travel : 0

            ZStack(alignment: .leading) {
                Capsule()
                    .fill(Color(red: 0.14, green: 0.11, blue: 0.27))
                    .overlay { Capsule().strokeBorder(glow.opacity(0.5)) }

                Text(title)
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(.white)
                    .minimumScaleFactor(0.65)
                    .lineLimit(1)
                    .frame(maxWidth: .infinity)
                    .padding(.leading, thumb + 10)
                    .padding(.trailing, 12)
                    .opacity(1 - progress)

                Image(systemName: "chevron.forward")
                    .font(.system(size: 19, weight: .bold))
                    .frame(width: thumb, height: thumb)
                    .foregroundStyle(Color(red: 0.12, green: 0.08, blue: 0.27))
                    .background {
                        if reduceMotion {
                            Circle().fill(glow)
                        } else {
                            Circle().fill(glow)
                                .phaseAnimator([false, true]) { content, bright in
                                    content.shadow(
                                        color: glow.opacity(bright ? 0.75 : 0.25),
                                        radius: bright ? 12 : 4
                                    )
                                } animation: { _ in
                                    .easeInOut(duration: 1.15)
                                }
                        }
                    }
                    .contentShape(Circle())
                    .gesture(
                        DragGesture(minimumDistance: 4, coordinateSpace: .global)
                            .updating($drag) { value, drag, _ in drag = value.translation.width
                            }
                            .onEnded { value in
                                if isEnabled, travel > 0,
                                    value.translation.width * direction >= travel * 0.90
                                {
                                    onConfirm()
                                }
                            }
                    )
                    .padding(inset)
                    .offset(x: distance * direction)
            }
        }
        .frame(height: height)
        .accessibilityRepresentation {
            Button("Confirm payment", action: onAccessibleConfirm)
                .accessibilityHint("Opens a confirmation before recording payment")
        }
        .focusable()
        .onKeyPress(.return) {
            guard isEnabled else { return .ignored }
            onAccessibleConfirm()
            return .handled
        }
    }
}
