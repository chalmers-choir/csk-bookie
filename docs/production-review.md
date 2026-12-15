# Bookie production review

This review covers the tracked API, web, iOS, database, dependency and deployment code for Chalmers Sångkör. The tests use local fixtures. Production data, access logs, merchant settings, inbox delivery and device behaviour were outside the review. The findings below describe code risks. They do not establish that anyone exploited them.

## Before taking payments

1. Back up PostgreSQL and rehearse restoring it. Apply the migration before starting the new API. Existing Events default to online payment off. Previously issued test Tickets remain in the database and may still admit guests. Check for them before using any previously tested Performance at the door. This read-only query identifies affected Bookings without listing guest contact details.

   ```sql
   SELECT b.performance_id, b.reference, b.mollie_payment_id
   FROM online_checkouts c JOIN bookings b ON b.id = c.booking_id
   WHERE NOT c.live;
   ```

2. Set the [server payment variables](../apps/api/README.md#mollie-checkout) in the deployment secret store. Keep the live key out of development and preview environments. Verify CSK Hub Organizer access, SMTP delivery and the support address. Ensure the public callback paths reach the API without a login page or deployment protection.
3. In **Staff → Online payments**, run the Spring concert demo with different quantities and outcomes. Confirm both the status and **Webhook received** after each completed simulation. A manual check alone only proves that Bookie can reach Mollie. The demo exercises the provider connection and leaves admission, receipts and inventory alone.
4. After merchant activation, configure the live key and enable online payment on one intended SEK Event. Verify the final guest total, hosted checkout, one Booking, one email, valid QR codes and paid status at the door with an authorized purchase. Reconcile the payment ID against Mollie. Check the same Event with a discount and with door reservations enabled if offered.
5. To stop new online sales, clear the Event setting. Keep the key and callback endpoint available for in-flight payments. Pause bookings to stop both reservation methods. Check **Needs review** and expired attempts before closing the box office.

## Findings addressed in this change

| Risk                                                                                                         | Change                                                                                                                                                              |
| ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A test payment could issue valid Tickets for a public Performance.                                           | Test payments have their own storage, provider and callback. Only live payments can convert a Seat hold. The Event setting is checked on the server.                |
| Delayed callbacks could leave guests uncertain or require avoidable refunds.                                 | The return page can recover payment confirmation. Late confirmations take the same Event, Performance and Discount code locks as competing reservations.            |
| An entry-type edit could race a discount write.                                                              | Discount mutations lock the Event and check for free entry. Booking writes queue behind earlier Organizer changes.                                                  |
| A Node deployment without native Temporal could fail during scheduling.                                      | Shared schedule parsing and formatting use the same Temporal library on Bun and Node.                                                                               |
| Private draft images could remain cached after sign-out.                                                     | Staff image responses use no-store. Public versioned images retain their cache policy.                                                                              |
| Oversized public requests, referrer leakage and embedding of staff pages had few application-level controls. | Added body limits for booking, payment and sign-in routes, a no-referrer policy, frame denial and MIME sniffing protection.                                         |
| Dependency audit reported 17 advisories, including Windows tooling risks.                                    | Updated Vite and pinned patched transitive dependencies. Revisit the overrides when upstream packages update.                                                       |
| Editing one native field could overwrite other organizers’ changes.                                          | Event and Performance patches send changed fields. Explicit nulls still clear optional settings. Conflicting edits to the same field still need version protection. |

## Remaining priorities for one choir

### Before a busy public sale

- **Refunds, cancellations and disputes.** Bookie currently confirms payment and queues exceptions. A refund in Mollie does not invalidate issued Tickets. Define full and partial cancellation, seat release, code quota restoration, chargeback handling, staff attribution and notifications together. Until then, reconcile manually and check affected admissions with the door lead.
- **Payment and delivery monitoring.** Alert an Organizer when a paid checkout needs review or mail needs attention. Record who resolved each case and why. Add scheduled reconciliation for abandoned redirects and missed webhooks. On Vercel, delayed SMTP retries depend on later traffic. The long-running API already polls for mail.
- **Abuse controls.** Limit repeated Seat holds, public reservations and Discount code guesses at the trusted edge. The volunteer limiter is per process and proxies may share a bucket. Check the policy with several volunteers signing in on the same venue Wi-Fi.
- **Guest data and recovery.** Decide how long to retain failed checkout contacts, delivery records and scan history. Automate expiry and document how to correct a mistyped email with identity checks and an audit trail.

### Next concert cycle

- **Door resilience.** Rehearse a Wi-Fi outage. The app retries uncertain writes, but a disconnected device cannot authoritatively admit a guest. Prepare a controlled fallback list and reconcile admissions after recovery.
- **Treasurer closeout.** Export gross sales, refunds, fees, door collections and attendance by Performance and Price class, with separate totals for online and door payment.
- **Sold-out shows and changes.** Add a waitlist with expiring offers, transfers between Performances and a way to notify affected Booking contacts about rescheduling.
- **Organizer safety.** Add change history, stale-edit detection and a publication warning when paid classes have no usable checkout method. Keep a single choir-wide Organizer role and the existing Performance-scoped Door Staff grants.
- **Maintenance.** Split the native organizer views by task, consolidate duplicated authorization middleware, load staff-only browser code on demand, and restore automated build checks for the repository. Verify Dynamic Type, VoiceOver, dark mode and an iPad layout on devices.
