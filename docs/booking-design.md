# Booking design

CSK is the single tenant. Guests book using their name and email. Staff authenticate through CSK Hub. Repeat performances are separate events. A shared concert listing can be introduced when several performances need one.

## Booking and admission

- Events owns publication and capacity. Bookings owns booking creation, ticket issuance, confirmation and door payment. Check-in owns scan lookup, admission and undo. Use an explicit workflow for transactions spanning features.
- The booking command will lock the event row, verify publication, window and remaining capacity, and create the booking and all tickets in one transaction. Capacity edits use the same lock and cannot go below reservations. Persist a unique idempotency key so retries return the original booking and ticket set. Send email after commit. A resend uses the original codes.
- The total due equals the ticket count multiplied by the snapshotted unit price. One manual payment settles the party. A free booking has no payment due. Repeated marks must be safe. Record the time and staff actor. An organizer can correct a mistaken mark for the whole booking.
- Validate a scanned ticket against the chosen event, check that its booking is free or paid, and atomically admit that ticket. Return an already-checked-in result for a repeated scan. Staff can undo an accidental check-in. A door screen can present payment and admission together while calling separately authorized operations.
- Organizers manage events and bookings. Door staff can look up bookings, record payment and operate check-in. Roles apply across events. Guests can arrive separately. A confirmed booking counts against capacity through the performance, including no-shows.
- V1 workflows exclude online checkout, cancellation, booking edits, guest self-service and release of no-show reservations. Booking submission, QR issuance, email, staff event management, payment recording and scanning are product work after this scaffold.

Add integration tests for bookings racing for the last place, an idempotent retry, and two concurrent scans of the same ticket. Give competing requests independent database connections. The staff browser journey should book four tickets, record one party payment, then admit guests individually. Inject staff test identities only in test composition and keep real authorization active. Once CSK Hub is available, add a staging smoke test for real sign-in.

## Online payment later

Keep one shared capacity pool. Snapshot the selected online or door price and currency on each booking. Add quantity, status and hold expiry to bookings. Backfill quantity from ticket counts, then count confirmed bookings and unexpired holds against capacity. Door bookings can still confirm immediately. Issue online tickets only after confirmed settlement, atomically with the booking transition. Keep issued scan codes stable.

Introduce payment attempts at the booking level with amount, currency, method, status, provider reference and staff attribution for manual payments. Apply at most one settlement per booking and handle duplicate confirmations idempotently. Send confirmations that arrive after capacity has been released to refund or reconciliation without issuing tickets. Backfill settled payments from existing door marks and keep the old schema readable during rollout.

## Native app later

Create an independently buildable SwiftUI project under `apps/ios`. Generate its client from the shared OpenAPI contract using Swift OpenAPI Generator. Keep native generation and `.swift-format` in that project and use the selected Xcode toolchain's formatter. Add macOS format, build and test checks for changes under `apps/ios` or to the contract. Design native CSK Hub sign-in and session transport when the client is planned.
