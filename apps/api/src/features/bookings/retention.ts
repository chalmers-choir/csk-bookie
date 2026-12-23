import { and, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";
import type { Database } from "~/db/client";
import { recordAudit } from "~/features/audit/record";
import { performances } from "~/features/events/tables";
import { demoPayments, onlineCheckouts } from "~/features/payments/tables";
import { bookings } from "./tables";

export const removedName = "(removed)";
export const removedEmail = "removed@invalid";

export interface RetentionPolicy {
  /** Days after a failed or expired checkout before its contact details go. */
  checkoutDays: number;
  /** Days after a Performance before its Bookings' names and email addresses go. */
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
 * Remove guest contact details Bookie no longer needs. Amounts, references, Tickets, check-ins and
 * audit events stay for the treasurer. Bookings with an open money review keep their contact until
 * the review is resolved.
 */
export function createRetention(db: Database, policy: RetentionPolicy) {
  async function run() {
    const demos = await db
      .delete(demoPayments)
      .where(lt(demoPayments.createdAt, sql`statement_timestamp() - interval '90 days'`))
      .returning({ id: demoPayments.id });

    const removed = await db
      .update(bookings)
      .set({ bookerName: removedName, bookerEmail: removedEmail })
      .where(
        and(
          sql`${bookings.bookerEmail} <> ${removedEmail}`,
          isNull(bookings.reviewReason),
          inArray(
            bookings.performanceId,
            db
              .select({ id: performances.id })
              .from(performances)
              .where(
                lt(
                  performances.startsAt,
                  sql`statement_timestamp() - make_interval(days => ${policy.bookingDays})`,
                ),
              ),
          ),
        ),
      )
      .returning({ id: bookings.id });

    // After the Bookings, so that a paid checkout loses its copy of the contact in the same run.
    const checkouts = await db
      .update(onlineCheckouts)
      .set({ bookerName: removedName, bookerEmail: removedEmail })
      .where(
        and(
          sql`${onlineCheckouts.bookerEmail} <> ${removedEmail}`,
          or(
            and(
              inArray(onlineCheckouts.status, ["failed", "pending"]),
              lt(
                onlineCheckouts.expiresAt,
                sql`statement_timestamp() - make_interval(days => ${policy.checkoutDays})`,
              ),
            ),
            inArray(
              onlineCheckouts.bookingId,
              db
                .select({ id: bookings.id })
                .from(bookings)
                .where(eq(bookings.bookerEmail, removedEmail)),
            ),
          ),
        ),
      )
      .returning({ id: onlineCheckouts.id });

    const outcome = { checkouts: checkouts.length, demos: demos.length, bookings: removed.length };
    if (outcome.checkouts + outcome.demos + outcome.bookings > 0)
      await recordAudit(db, { kind: "guest_data_removed", details: outcome });
    return outcome;
  }
  return { run };
}
