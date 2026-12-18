# Booking design

CSK is the single tenant. Guests book using their name and email. Repeat performances are separate events. A shared concert listing can be introduced when several performances need one.

## Booking and admission

- Events owns publication and capacity. Bookings owns booking creation, ticket issuance, confirmation and door payment. Check-in owns scan lookup, admission and undo. Use an explicit workflow for transactions spanning features.
- The booking command will lock the event row, verify publication, window and remaining capacity, and create the booking, tickets, and pending ticket delivery in one transaction. Capacity edits use the same lock and cannot go below reservations. Persist a unique idempotency key so retries return the original booking and ticket set. Send email after commit. A resend uses the original codes. [Ticket delivery and recovery decision](https://github.com/chalmers-choir/csk-bookie/issues/8#issuecomment-7006912260)
- The total due equals the ticket count multiplied by the snapshotted unit price. One manual payment settles the party. A free booking has no payment due. Repeated marks must be safe. Record the time and staff actor. Payment correction is deferred beyond v1. [Door API decision](https://github.com/chalmers-choir/csk-bookie/issues/9#issuecomment-7006339716)
- Validate a scanned ticket against the chosen event, check that its booking is free or paid, and atomically admit that ticket. Return an already-checked-in result for a repeated scan. Staff can undo an accidental check-in. A door screen can present payment and admission together while calling separately authorized operations.
- Guests can arrive separately. A confirmed booking counts against capacity through the performance, including no-shows. [Staff roles and Event access](https://github.com/chalmers-choir/csk-bookie/issues/4#issuecomment-7006041369) defines Organizer and Door Staff permissions.
- The door workflow supports immediate reservations, payment recording, and scanning. Cancellation, booking edits, guest self-service, and release of no-show reservations remain outside that workflow.

Add integration tests for bookings racing for the last place, an idempotent retry, and two concurrent scans of the same ticket. Give competing requests independent database connections. For the cross-client rehearsal, book four tickets on the guest web, record one party payment on a physical iPhone, then admit guests individually. Also exercise lookup, payment recording, manual admission, and undo on staff web. Inject staff test identities only in test composition and keep real authorization active. Once CSK Hub is available, add a staging smoke test for real sign-in.

## Mollie checkout

An Organizer opts each ticketed SEK Event into online payments. A live key is also required. Positive totals go to hosted checkout, zero totals confirm directly and door reservations follow a separate setting. The Organizer demo has no Performance or inventory.

A Seat hold protects the selected prices and places for up to 15 minutes, ending no later than the Performance start. The webhook and the return page both verify the payment with Mollie using its ID, mode, metadata, amount and currency. The browser can trigger one provider read per checkout every 30 seconds for the first day. Concurrent confirmations create one Booking, its Tickets and one queued email in the same transaction.

After expiry, the guest keeps the agreed prices if there is still room. Bookie checks capacity and the Discount code limit across confirmed Bookings and other active holds under lock. A changed time or Location, unpublished or started Performance, mismatched amount or insufficient availability sends the paid checkout to Organizer review without issuing Tickets.

## Native app

The [SwiftUI scaffold](../apps/ios/README.md) runs on iOS and macOS. The shared `BookieAPI` package generates its client from the OpenAPI contract during the build. Organizers can sign in with CSK Hub through the system authentication sheet. The app exchanges a single-use handoff for a Bookie staff session and stores it in Keychain.
