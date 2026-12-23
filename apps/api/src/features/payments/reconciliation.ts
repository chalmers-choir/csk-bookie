import { and, asc, eq, gt, isNotNull, isNull, lt, or, sql } from "drizzle-orm";
import type { Database } from "~/db/client";
import { bookings } from "~/features/bookings/tables";
import { performances } from "~/features/events/tables";
import { log } from "~/log";
import type { BookingFinance } from "./booking-finance";
import type { createOnlineCheckout } from "./online-checkout";
import { onlineCheckouts } from "./tables";

const batch = 50;

/**
 * Compare Bookie with Mollie without waiting for webhooks. Each step is safe to repeat: checkouts
 * go through the same locked confirmation as a webhook, refunds reuse their idempotency key, and a
 * payment sync only records what changed. Failures are logged and retried on the next pass.
 */
export function createPaymentReconciliation(
  db: Database,
  {
    checkout,
    finance,
  }: { checkout?: ReturnType<typeof createOnlineCheckout>; finance: BookingFinance },
) {
  async function attempt(event: string, ids: Record<string, string>, run: () => Promise<unknown>) {
    try {
      await run();
      return true;
    } catch (error) {
      log.error(event, { ...ids, err: error });
      return false;
    }
  }

  async function run() {
    const outcome = { checkouts: 0, refunds: 0, payments: 0, failures: 0 };
    const count = (ok: boolean) => (ok ? outcome : outcome.failures++);

    // 1. Checkouts whose webhook and return visit never arrived.
    if (checkout) {
      const c = onlineCheckouts;
      const stale = await db
        .update(c)
        .set({ lastCheckedAt: sql`statement_timestamp()` })
        .where(
          sql`${c.id} in (select id from ${c} where ${c.live} and ${c.status} = 'pending'
            and ${c.molliePaymentId} is not null
            and ${c.createdAt} < statement_timestamp() - interval '5 minutes'
            and ${c.createdAt} > statement_timestamp() - interval '2 days'
            and (${c.lastCheckedAt} is null or ${c.lastCheckedAt} < statement_timestamp() - interval '10 minutes')
            order by ${c.createdAt} limit ${batch})`,
        )
        .returning({ id: c.id, paymentId: c.molliePaymentId });
      for (const row of stale) {
        outcome.checkouts++;
        count(
          await attempt("reconcile_checkout_failed", { checkoutId: row.id }, () =>
            checkout.receive(row.id, row.paymentId!),
          ),
        );
      }
    }

    // 2. Refunds Mollie has not confirmed, or is still paying out.
    for (const refund of await finance.openRefunds(batch)) {
      outcome.refunds++;
      count(
        await attempt("reconcile_refund_failed", { refundId: refund.id }, () =>
          refund.status === "requested"
            ? finance.submitRefund(refund.id)
            : finance.syncPayment(refund.bookingId),
        ),
      );
    }

    // 3. Paid online Bookings for current Performances, oldest check first, to catch refunds and
    // chargebacks whose webhook was missed.
    const due = await db
      .select({ id: bookings.id })
      .from(bookings)
      .innerJoin(performances, eq(performances.id, bookings.performanceId))
      .where(
        and(
          isNotNull(bookings.molliePaymentId),
          gt(performances.startsAt, sql`statement_timestamp() - interval '60 days'`),
          or(
            isNull(bookings.paymentCheckedAt),
            lt(bookings.paymentCheckedAt, sql`statement_timestamp() - interval '6 hours'`),
          ),
        ),
      )
      .orderBy(sql`${bookings.paymentCheckedAt} nulls first`, asc(bookings.id))
      .limit(batch);
    for (const booking of due) {
      outcome.payments++;
      count(
        await attempt("reconcile_payment_failed", { bookingId: booking.id }, () =>
          finance.syncPayment(booking.id),
        ),
      );
    }

    const [open] = await db.execute<{ reviews: number; checkouts: number }>(sql`select
      (select count(*)::int from ${bookings} where ${bookings.reviewReason} is not null) as reviews,
      (select count(*)::int from ${onlineCheckouts}
        where ${onlineCheckouts.status} = 'needs_review' and ${onlineCheckouts.live}
          and ${onlineCheckouts.reviewResolvedAt} is null) as checkouts`);
    // An alert while money waits for an Organizer. Logged every pass until resolved.
    if (open && (open.reviews > 0 || open.checkouts > 0))
      log.warn("payment_exceptions_open", { bookings: open.reviews, checkouts: open.checkouts });
    if (outcome.failures > 0) log.error("payment_reconciliation_incomplete", outcome);
    else log.info("payment_reconciliation_done", outcome);
    return outcome;
  }

  return { run };
}
