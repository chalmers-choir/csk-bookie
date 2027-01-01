# Domain rules

This is the authoritative description of how Bookie behaves. The [glossary](../GLOSSARY.md) defines the terms; [decisions](adr/) record why. CSK is the only tenant. Guests book with a name and an email and have no account.

## Events and Performances

An Event is a concert: title, texts, image, poster, Location, Subchoirs, Price classes and one public link. A Performance is one showing of it, with its own time, capacity, booking window, publication, Booking pause and admission. Guests open the Event link and pick a Performance. A Free-entry Event has Performances but no Price classes, capacity or Bookings. Bookie is the only place concerts are written; the Choir website reads them from Bookie's feed ([ADR 0001](adr/0001-bookie-owns-choir-website-concerts.md)).

Organizers keep a shared list of Venues and can fill in a Location from it. The values are copied: changing or deleting a Venue never changes an Event. Directions belong to the Location they were written for, so a Performance with its own Location doesn't show the Event's directions.

Organizers can publish past Performances for the concert history. Publication does not reopen booking: every Performance closes at its start, and recording a past Event issues no Tickets or email. Historical details can be corrected under the same rules as other Events.

After a Performance's first Booking, its time and Location are fixed and it cannot be unpublished. Its directions can still change. Capacity can never go below what is reserved.

## Reserving places

A Booking reserves Tickets for one Performance. Its lines snapshot each Price class's name, unit price and quantity, and Tickets are numbered in line order. Every write that reserves places locks the Performance and checks publication, the booking window, the pause and remaining capacity, so two guests cannot take the last place. Booking requests carry an idempotency key, so a retry returns the original Booking and Tickets.

The reserved count of a Performance is its confirmed Tickets plus active Seat holds. A Void Ticket stops counting, unless it was checked in before it was voided.

- **Door reservation.** The guest reserves and pays at the door. Door reservations follow their own Event setting.
- **Online checkout.** An Organizer opts a ticketed SEK Event into Mollie, and a live key must be set in the production deployment. A positive total takes a Seat hold for up to 15 minutes, never past the Performance start, and redirects to Mollie. A zero total confirms directly. One email address may hold at most three unpaid checkouts per Performance at a time.
- **Discount codes** unlock one Code-only Price class. A code's limit is shared across the Event's Performances and counts confirmed Tickets and active holds, minus places released by cancellations and refunds.

## Payment confirmation

Mollie's webhook and the guest's return page both read the payment from Mollie and check its ID, mode, metadata, amount and currency. Concurrent confirmations produce one Booking, its Tickets and one queued email in one transaction. A late payment after the hold expired still confirms if capacity and the code's limit allow. Otherwise, or if the Performance changed time or Location, was unpublished or has started, or the amount does not match, the checkout goes to **needs review** without Tickets and an Organizer refunds it in Mollie or books the guest by hand, then resolves it with a note.

A door Booking's amount due is the sum of its valid Tickets' door or online prices. A Door payment settles it once and records the staff member; a repeat returns the original mark. Test-mode payments from the Organizer demo use separate tables and never issue Tickets.

## Refunds, cancellations and disputes

Only an Organizer cancels or refunds. Every change is recorded in the audit trail with the Organizer, or with Bookie when it came from Mollie.

- **Cancellation** voids chosen Tickets, or all of them, that have not been admitted. It takes the Performance and Booking locks, so it cannot race a scan: a voided Ticket is refused at the door with `TICKET_VOIDED`, and an admitted Ticket cannot be cancelled. Voiding releases the places and any Discount code use. A Booking with no valid Tickets left is cancelled.
- **Refund choice.** A cancellation of a paid Booking either refunds the voided Tickets' prices through Mollie, records a manual refund (cash or transfer the treasurer made), or refunds nothing. A refund can never exceed what was paid minus earlier refunds. Cancellation requests take an `Idempotency-Key`; a retry returns the same result.
- **Mollie refunds.** Bookie sends the refund with its own refund ID as Mollie's idempotency key and metadata, so a lost response is adopted on the next attempt rather than sent twice. A refund Mollie rejects is marked failed and opens a review. Refund status follows Mollie: queued, pending, processing, refunded, failed or canceled.
- **Refunds made in Mollie.** Bookie notices refunds and chargebacks that did not start in Bookie, from the webhook or from reconciliation. A full refund or chargeback voids the unused Tickets. A chargeback, a partial outside refund, or a full refund after guests were admitted opens a review, because someone must decide what happens to the remaining Tickets.
- **Review.** A Booking under review shows its reason (outside refund, chargeback, failed refund or amount mismatch) on the staff payments page until an Organizer resolves it with a note.

## Reconciliation

Every ten minutes, when the live key is set, Bookie re-reads from Mollie the checkouts still pending after five minutes, the refunds still open, and the paid Bookings of Performances from the last 60 days that have not been checked in six hours. A missed webhook therefore delays a confirmation or refund by minutes, not forever. A Mollie outage leaves the run incomplete, and the next run retries.

## Ticket delivery

A Booking commits with a queued delivery. A worker in the API process claims it with `FOR UPDATE SKIP LOCKED` and a two-minute lease, then sends one email in the Booking's language to the Booking contact with a PDF per Ticket. Each PDF shows the Ticket number, the stored Event details and the reference, and its QR code holds only the Ticket's scan code.

- **Retries.** Network faults, timeouts and SMTP 4xx replies are retried after 30 seconds, 1, 2, 4 and 8 minutes. Authentication failures, SMTP 5xx and rendering failures are final. A final failure, or a sixth failed attempt, marks the delivery **needs attention**. Only a sanitized error category is stored.
- **Accepted** means the mail server took the message, not that it reached the inbox. A worker that dies mid-send lets the lease expire, so a guest may get the same Tickets twice.
- **Resend and correction.** An Organizer can resend the original Tickets, or correct a mistyped address and send the Tickets to it. A correction gives every valid Ticket a new scan code, so a code from an earlier email is refused at the door as unknown. An email already being sent to the earlier address carries only the old codes, and the Tickets are still sent to the new one. A correction is audited with one of three reasons (mistyped, not receiving, new recipient) and without either address. A cancelled Booking cannot be resent. A failed delivery never changes the Booking.

## Admission

Door routes check the Staff Actor and the Performance on every request: Organizers reach every published Performance, Door Staff only the Performances of their grant. Responses never include the Booking contact's email or a scan code.

- **Lookup** by exact reference or part of the contact name, 50 per page.
- **Check-in** admits one Ticket of a free or paid Booking. A repeat scan reports the existing check-in. Staff can undo a check-in once. A partial unique index allows one active check-in per Ticket.
- **Receipts.** Check-in and undo require an `Idempotency-Key`. The outcome is stored per Event, Staff Actor and key in the same transaction, so a retry replays it with `replayed: true`. Reusing a key for different input returns `IDEMPOTENCY_CONFLICT`.
- **Outage list.** An Organizer can download a CSV of every valid Ticket for a Performance before the doors open, to admit guests on paper if the network fails. Each download is audited. See the [runbook](operations.md#the-door-loses-its-connection).

## Staff access

An Organizer signs in with CSK Hub when Hub releases the `organizer` Bookie role, and the session lasts four hours. Door Staff sign in with a Volunteer sign-in code an Organizer issued for selected Performances of one Event. The code is shown once and stored as a digest. One session per grant: a new sign-in ends the previous one. The shared authentication store keeps the credential digest, expiry, and Actor/Grant IDs; authorization still checks Bookie’s current roles and assigned Performances. Expired sessions and login/logout markers are reclaimed on API startup or manual cleanup, but expiry is enforced even before their rows are removed. Rotating replaces the code and ends the session, and revoking ends both. Access to each Performance stops six hours after it starts, and the code and session stop working after the last one. Ten failed sign-ins per client address in ten minutes return 429. Calls between CSK apps use Hub client credentials ([ADR 0002](adr/0002-service-calls-use-hub-client-credentials.md)).

## Abuse limits

Each client address may make 30 booking or checkout requests and 20 failed Discount code guesses in ten minutes, across all Performances, before getting `429 TOO_MANY_ATTEMPTS`. The counters live in memory and assume one API process. The per-email hold limit above applies on top.

## Guest data retention

A daily job removes guest data Bookie no longer needs, and running it again changes nothing. A Booking counts from its own Performance, not the Event's last one. The periods are `GUEST_DATA_RETENTION_DAYS` and `CHECKOUT_CONTACT_RETENTION_DAYS`, both 30 days by default.

| Data                                                                | Removed                                                      |
| ------------------------------------------------------------------- | ------------------------------------------------------------ |
| Booking contact, and the copy on the checkout that paid for it      | 30 days after the Performance starts                         |
| Request fingerprints, which are derived from the contact            | With the contact                                             |
| Ticket scan codes                                                   | With the contact                                             |
| Check-in times and undone check-ins                                 | With the contact; that a Ticket was used stays               |
| Stored door command outcomes                                        | 30 days after the Performance starts                         |
| Contact on a failed or expired checkout                             | 30 days after it expired                                     |
| Contact on a paid checkout that got no Booking                      | 30 days after it expired, once an Organizer has resolved it  |
| Demo payments                                                       | After 90 days                                                |
| References, amounts, payment and refund IDs and dates, Void Tickets | Seven years after the accounting year, as accounting records |
| Email delivery times and error categories, audit trail              | Kept; they hold no contact details                           |

A Booking under review keeps its data until the review is resolved. Each run that removes something is audited with counts only. Logs and exported admission lists live outside Bookie and are not covered. No job removes the accounting records yet, because none is old enough before 2034.

## Audit trail

`audit_events` records cancellations, refunds, detected outside refunds and chargebacks, opened and resolved reviews, checkouts sent to review, email corrections, outage list downloads and data removal. Each row has the time, the kind, the Organizer (or none when Bookie or Mollie acted), the Booking or Performance, and details without guest contact data. Each entry is also logged as an `audit` line.
