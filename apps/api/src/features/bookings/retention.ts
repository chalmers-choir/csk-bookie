import { and, eq, inArray, isNotNull, isNull, lt, ne, notLike, or, sql } from "drizzle-orm";
import type { Database } from "~/db/client";
import { recordAudit } from "~/features/audit/record";
import { doorCommandReceipts, ticketCheckIns } from "~/features/door/tables";
import { performances } from "~/features/events/tables";
import { demoPayments, onlineCheckouts } from "~/features/payments/tables";
import { bookings, tickets } from "./tables";

export const removedName = "(removed)";
export const removedEmail = "removed@invalid";
/** Followed by the Ticket ID, because scan codes are unique. */
const removedScanCodePrefix = "removed-";

export interface RetentionPolicy {
  /** Days after a failed or expired checkout before its contact details go. */
  checkoutDays: number;
  /** Days after a Performance before its Bookings' guest data goes. */
  bookingDays: number;
}

export function readRetentionPolicy(env: NodeJS.ProcessEnv): RetentionPolicy {
  const days = (name: string, fallback: number) => {
    const value = env[name]?.trim();
    if (!value) return fallback;
    const parsed = Number(value);
    if (!Number.isInteger(parsed) || parsed < 1)
      throw new Error(`${name} must be a whole number of days`);
    return parsed;
  };
  return {
    checkoutDays: days("CHECKOUT_CONTACT_RETENTION_DAYS", 30),
    bookingDays: days("GUEST_DATA_RETENTION_DAYS", 30),
  };
}

/**
 * Remove what can identify a guest once Bookie no longer needs it: contact details, the request
 * fingerprints derived from them, Ticket scan codes and the history of each check-in. Amounts,
 * references, payment IDs, Tickets and whether each was used stay, so totals and later refunds
 * still add up. A Booking or checkout with an open money review is left alone until it is resolved.
 */
export function createRetention(db: Database, policy: RetentionPolicy) {
  const daysAgo = (days: number) => sql`statement_timestamp() - make_interval(days => ${days})`;

  async function run() {
    return db.transaction(async (tx) => {
      const demos = await tx
        .delete(demoPayments)
        .where(lt(demoPayments.createdAt, daysAgo(90)))
        .returning({ id: demoPayments.id });

      const pastPerformances = tx
        .select({ id: performances.id })
        .from(performances)
        .where(lt(performances.startsAt, daysAgo(policy.bookingDays)));
      const removedBookings = await tx
        .update(bookings)
        .set({
          bookerName: removedName,
          bookerEmail: removedEmail,
          idempotencyKey: null,
          requestFingerprint: null,
        })
        .where(
          and(
            or(ne(bookings.bookerEmail, removedEmail), isNotNull(bookings.requestFingerprint)),
            isNull(bookings.reviewReason),
            inArray(bookings.performanceId, pastPerformances),
          ),
        )
        .returning({ id: bookings.id });

      // Everything below follows the Bookings, so it is removed in the same run as their contact.
      const anonymousBookings = tx
        .select({ id: bookings.id })
        .from(bookings)
        .where(eq(bookings.bookerEmail, removedEmail));

      const checkouts = await tx
        .update(onlineCheckouts)
        .set({
          bookerName: removedName,
          bookerEmail: removedEmail,
          requestFingerprint: "",
          checkoutUrl: null,
        })
        .where(
          and(
            or(
              ne(onlineCheckouts.bookerEmail, removedEmail),
              ne(onlineCheckouts.requestFingerprint, ""),
            ),
            or(
              and(
                or(
                  inArray(onlineCheckouts.status, ["failed", "pending"]),
                  // Only live checkouts are reviewed, so a test one has nothing to wait for.
                  and(
                    eq(onlineCheckouts.status, "needs_review"),
                    or(
                      isNotNull(onlineCheckouts.reviewResolvedAt),
                      eq(onlineCheckouts.live, false),
                    ),
                  ),
                ),
                lt(onlineCheckouts.expiresAt, daysAgo(policy.checkoutDays)),
              ),
              inArray(onlineCheckouts.bookingId, anonymousBookings),
            ),
          ),
        )
        .returning({ id: onlineCheckouts.id });

      const scanCodes = await tx
        .update(tickets)
        .set({ scanCode: sql`${removedScanCodePrefix} || ${tickets.id}::text` })
        .where(
          and(
            notLike(tickets.scanCode, `${removedScanCodePrefix}%`),
            inArray(tickets.bookingId, anonymousBookings),
          ),
        )
        .returning({ id: tickets.id });

      const undone = await tx
        .delete(ticketCheckIns)
        .where(
          and(
            isNotNull(ticketCheckIns.undoneAt),
            inArray(ticketCheckIns.bookingId, anonymousBookings),
          ),
        )
        .returning({ id: ticketCheckIns.id });
      // The row stays because it marks the Ticket as used, which refunds and totals depend on.
      const timed = await tx
        .update(ticketCheckIns)
        .set({ checkedInAt: performances.startsAt })
        .from(performances)
        .where(
          and(
            eq(performances.id, ticketCheckIns.performanceId),
            ne(ticketCheckIns.checkedInAt, performances.startsAt),
            inArray(ticketCheckIns.bookingId, anonymousBookings),
          ),
        )
        .returning({ id: ticketCheckIns.id });
      const doorReceipts = await tx
        .delete(doorCommandReceipts)
        .where(inArray(doorCommandReceipts.performanceId, pastPerformances))
        .returning({ kind: doorCommandReceipts.kind });

      const outcome = {
        checkouts: checkouts.length,
        demos: demos.length,
        bookings: removedBookings.length,
        scanCodes: scanCodes.length,
        checkIns: undone.length + timed.length,
        doorReceipts: doorReceipts.length,
      };
      if (Object.values(outcome).some((count) => count > 0))
        await recordAudit(tx, { kind: "guest_data_removed", details: outcome });
      return outcome;
    });
  }
  return { run };
}
