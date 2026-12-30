# Operations

Runbooks for the people running a sale or a concert night. The [domain guide](domain.md) explains the rules behind each step, and [deploy](../deploy/README.md) covers configuration. Open problems belong in [GitHub Issues](https://github.com/chalmers-choir/csk-bookie/issues).

## Check the system

- `GET /api/health` returns 200 `{"status":"ok","version":…,"environment":…}` when the API and its database answer, and 503 `unavailable` when the database does not. It is the readiness check csk-infra uses after a deploy.
- [CSK Ops](https://github.com/chalmers-choir/csk-ops) queries Bookie's database, image storage, public address, Hub sign-in, mail server, Mollie and website feature checks directly. Bookie does not run periodic feature probes itself, and these observations never affect `/api/health`.
- CSK Ops reads managed image storage diagnostics. Register Bookie's public origin as a Hub API resource and grant the separate Ops Service Client `api:csk-bookie.diagnostics.read` in that environment. No Bookie credential is needed; local and test runtimes do not expose these endpoints. Inventory is bounded, may be partial, and is not proof that each database reference has an object.
- The same diagnostics scope permits remote maintenance discovery. To execute the bounded managed-file cleanup, explicitly grant `api:csk-bookie.maintenance.storage-cleanup.run` on that resource and confirm the operation in Ops. The receiver verifies the environment and exact scope and audits the actual service ID separately from the operator ID asserted by Ops. No other CLI commands are exposed. Never automatically retry a timed-out operation.
- Only an observed production website HTTP 4xx is classified as a domain wait; other errors remain failures.
- In Portainer, open a console in `api` and run `bun cli.ts` for a menu, or `bun cli.ts health` and `bun cli.ts db check` (exit 1 on failure). `bun cli.ts db migration-help` explains the separate migration job. The banner shows `APP_ORIGIN`; check that it is the stack you mean.
- The API logs each feature that is off and which settings it is missing at start-up.
- Expired authentication records are cleaned once after API startup. Expired credentials are rejected regardless of whether cleanup has run. If `auth.cleanup_failed` appears, run `bun cli.ts auth cleanup --yes` in the correct API container.

## Alerts

The API writes one JSON object per line, with the event in `msg`. Route these events to an Organizer; they all mean a person has to act:

| Event                               | Meaning                                                    | Runbook                                                 |
| ----------------------------------- | ---------------------------------------------------------- | ------------------------------------------------------- |
| `checkout.needs_review`             | A guest paid but got no Tickets                            | [Payment exceptions](#handle-payment-exceptions)        |
| `payment.review_opened`             | A refund, chargeback or mismatch needs a decision          | [Payment exceptions](#handle-payment-exceptions)        |
| `payment.exceptions_open`           | Reviews are still open after a reconciliation run          | [Payment exceptions](#handle-payment-exceptions)        |
| `payment_reconciliation.incomplete` | Bookie could not reach Mollie for some payments            | Check Mollie's status page; the next run retries        |
| `ticket_delivery.needs_attention`   | An email failed for good                                   | [Ticket delivery](#fix-ticket-delivery)                 |
| `ticket_delivery.backlog`           | Deliveries queued for over 15 minutes                      | [Ticket delivery](#fix-ticket-delivery)                 |
| `website.revalidation_failed`       | The Choir website did not refresh; it catches up on expiry | [Deploy](../deploy/README.md#connect-the-choir-website) |
| `image.cleanup_failed`              | Expired image cleanup did not complete                     | [Event images](#event-images)                           |
| `app.crashed`                       | The API stopped on an unexpected error                     | Read the error; Docker starts the API again             |
| `request.failed`                    | An unexpected 500                                          | Read the error in the log line                          |

Every audited action is also logged as `audit` with its kind and `"audit": true`. So are sign-ins, as `auth.signed_in`. A sign-in that fails is `auth.sign_in_failed`, with a `reason`.

Bookings, ticket emails, finished jobs and changes to Events and volunteer access are logged as `info`, with IDs and never guest details.

Each request is logged as `request.completed`. Its `requestId` is on every line logged while handling it and in the response's `X-Request-ID`. `LOG_LEVEL` sets how much is logged; see the [logging package](https://github.com/chalmers-choir/csk-shared/tree/main/packages/logging#configuration).

## Event images

Each deployed environment has its own private Bookie bucket and key, following the
[storage runbook](https://github.com/chalmers-choir/csk-infra/blob/main/docs/storage.md).
After a rollout, upload, replace and remove an image and a poster on a test Event and check its
Organizer preview and published URLs. A storage feature check detects failed access and missing
sampled live objects. Expired pending and retired files are cleaned once after API startup; a
cleanup failure does not stop the API. Check `image.cleanup_failed` in the logs, and in the
correct API container rerun `bun cli.ts storage cleanup --yes` after the retry delay when needed.

Back up Bookie's PostgreSQL database (including `storage_file` and the Event references) and the
Garage bucket at a matching recovery point; never restore one independently. Retention is 90
days for retired files. Confirm the restore window fits that period. After an incompatible
database migration, recover forward or restore a tested matching backup rather than running
an incompatible earlier API image.

## Before taking payments

1. Back up PostgreSQL and rehearse a restore. Apply migrations before starting a new API.
2. Tickets issued during earlier tests stay valid. Before reusing a tested Performance, list them without guest details:

   ```sql
   SELECT b.performance_id, b.reference, b.mollie_payment_id
   FROM online_checkouts c JOIN bookings b ON b.id = c.booking_id
   WHERE NOT c.live;
   ```

3. Set the live Mollie key only in the production secret store (see [deploy](../deploy/README.md#enable-online-payments)). The test key may also be configured for demos in non-production environments. Verify Hub Organizer access, SMTP and the support address, and that `/api/mollie/webhook/` and `/api/mollie/demo/` reach the API without a login page.
4. In **Staff → Online payments**, run the demo with several quantities and outcomes. Each should show its status and **Webhook received**; a manual check alone only proves Bookie can reach Mollie.
5. After merchant activation, turn on online payment for one SEK Event and make a real purchase. Check the guest total, one Booking, one email, valid QR codes, paid status at the door and the payment ID in Mollie. Repeat with a Discount code and with door reservations if offered. Then make a refund from the Booking page and check it in Mollie.

## Stop online sales

Clear **Accept online payments with Mollie** on the Event. Keep the key and the webhook reachable so payments already in progress still confirm and refunds still sync. To stop door reservations too, pause bookings on the Performance. Before closing the box office, clear the exceptions below.

## Handle payment exceptions

**Staff → Online payments** lists everything that needs an Organizer: checkouts in review, deliveries needing attention and Bookings under review. Open each from there.

- **Checkout in review** (paid, no Tickets). Check the payment ID and amount in Mollie. Either refund it in Mollie, or contact the guest, whose name and email are shown there, and book them manually. Then **Mark as resolved** with a note, without guest details. Until then the alert repeats and the guest's contact details are kept.
- **Outside refund or chargeback.** Bookie already voided unused Tickets on a full refund or chargeback. Decide what happens to any Tickets left, cancel them from the Booking page if needed, then **Mark as resolved** with a note saying what you did.
- **Failed refund.** Read the reason in Mollie (often an insufficient balance). Retry by cancelling again with the same choice, or refund manually and record it as manual.
- **Amount mismatch.** Compare Mollie with the Booking and decide on a refund. Resolve with a note.
- **Check now.** **Check with Mollie** on the Booking page reads it from Mollie at once instead of waiting for the next reconciliation.

## Cancel or refund a Booking

Open the Booking from Find Booking as an Organizer. Under **Payment and cancellation**, pick the Tickets to cancel, or all, and choose how to refund: through Mollie (online Bookings), as a manual refund you already paid out, or no refund. Admitted Tickets cannot be cancelled. Cancelled Tickets are refused at the door and their places go back on sale. Tell the guest yourself; Bookie does not email them about cancellations.

## Fix ticket delivery

On the Booking page under **Ticket delivery**:

- **Needs attention** with an address category: the address is probably wrong. Confirm the right address with the guest, using the reference and name, then use **Correct the address** and choose the reason. Bookie sends the Tickets to it with new QR codes, so the ones already sent stop working, and audits the change.
- **Needs attention** with a server category: check the SMTP settings and the relay credentials, then **Resend**.
- **Accepted but the guest has nothing:** ask them to check spam, then resend. Accepted only means the mail server took it.
- **Backlog alert:** Check the relay, `TICKET_SUPPORT_EMAIL` and `EMAIL_MODE`. Disabled delivery leaves tickets queued. After repeated failures check for deliveries needing attention.

Locally, every message lands in Mailpit.

## The door loses its connection

Before the doors open, an Organizer downloads **the outage admission list** from Find Booking for each Performance. Keep it on a laptop or printed, and treat it as confidential. If the network fails:

1. Admit guests from the list by reference and name, and mark them on the list. Collect door payments for the amount due.
2. Phones keep their pending writes and retry them with their original keys, but a phone without a connection cannot admit anyone authoritatively.
3. When the connection returns, check in the marked Tickets and record the payments in Bookie, so the counts are right. Then delete the list.

## Bookie is down before a concert

1. Check `GET /api/health`. A 503 means the database does not answer: check the shared PostgreSQL in csk-infra. No answer at all means the API or Caddy is down: check the stack in Portainer and roll back to the previous image digest if a deploy caused it.
2. If it will not be back by the doors, use the most recent admission list and the procedure above. Without one, admit guests by the Tickets in their email and settle later.

## Guest data

Retention runs daily (see [domain](domain.md#guest-data-retention)); the periods are environment variables. Exported admission lists and logs live outside Bookie, so delete lists after the concert. For a guest's request to see or delete their data, look the Booking up by reference and contact an Organizer with database access; Bookie has no self-service.

## Hub sign-in during the Hono 5 upgrade

An in-flight Hub sign-in started under Hono 4 may fail its callback after the upgrade because Hono 5 signs the cookie name as well as its value. Restart sign-in; the short-lived transaction cookie is cleared on failure. Existing staff sessions use opaque database-backed session tokens, not Hono signed cookies, and are unaffected by this signature-format change.
