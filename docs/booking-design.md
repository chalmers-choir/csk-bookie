# Booking design

CSK is the single tenant. Guests book using their name and email. Repeat performances are separate events. A shared concert listing can be introduced when several performances need one.

## Booking and admission

- Events owns publication and capacity. Bookings owns booking creation, ticket issuance, confirmation and door payment. Check-in owns scan lookup, admission and undo. Use an explicit workflow for transactions spanning features.
- The booking command will lock the event row, verify publication, window and remaining capacity, and create the booking, tickets, and pending ticket delivery in one transaction. Capacity edits use the same lock and cannot go below reservations. Persist a unique idempotency key so retries return the original booking and ticket set. Send email after commit. A resend uses the original codes. [Ticket delivery and recovery decision](https://github.com/liamcco/csk-bookie/issues/8#issuecomment-7006912260)
- The total due equals the ticket count multiplied by the snapshotted unit price. One manual payment settles the party. A free booking has no payment due. Repeated marks must be safe. Record the time and staff actor. Payment correction is deferred beyond v1. [Door API decision](https://github.com/liamcco/csk-bookie/issues/9#issuecomment-7006339716)
- Validate a scanned ticket against the chosen event, check that its booking is free or paid, and atomically admit that ticket. Return an already-checked-in result for a repeated scan. Staff can undo an accidental check-in. A door screen can present payment and admission together while calling separately authorized operations.
- Guests can arrive separately. A confirmed booking counts against capacity through the performance, including no-shows. [Staff roles and Event access](https://github.com/liamcco/csk-bookie/issues/4#issuecomment-7006041369) defines Organizer and Door Staff permissions.
- V1 workflows exclude online checkout, cancellation, booking edits, guest self-service and release of no-show reservations. Booking submission, QR issuance, email, staff event management, payment recording and scanning are product work after this scaffold.

Add integration tests for bookings racing for the last place, an idempotent retry, and two concurrent scans of the same ticket. Give competing requests independent database connections. For the cross-client rehearsal, book four tickets on the guest web, record one party payment on a physical iPhone, then admit guests individually. Also exercise lookup, payment recording, manual admission, and undo on staff web. Inject staff test identities only in test composition and keep real authorization active. Once CSK Hub is available, add a staging smoke test for real sign-in.

## Online payment later

Keep one shared capacity pool. Snapshot the selected online or door price and currency on each booking. Add quantity, status and hold expiry to bookings. Backfill quantity from ticket counts, then count confirmed bookings and unexpired holds against capacity. Door bookings can still confirm immediately. Issue online tickets only after confirmed settlement, atomically with the booking transition. Keep issued scan codes stable.

Introduce payment attempts at the booking level with amount, currency, method, status, provider reference and staff attribution for manual payments. Apply at most one settlement per booking and handle duplicate confirmations idempotently. Send confirmations that arrive after capacity has been released to refund or reconciliation without issuing tickets. Backfill settled payments from existing door marks and keep the old schema readable during rollout.

## Native app

The [SwiftUI scaffold](../apps/ios/README.md) runs on iOS and macOS. The shared `BookieAPI` package generates its client from the OpenAPI contract during the build. Organizers can sign in with CSK Hub through the system authentication sheet. The app exchanges a single-use handoff for a Bookie staff session and stores it in Keychain.
