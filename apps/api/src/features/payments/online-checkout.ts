import { recordAudit } from "~/features/audit/record";
import { log } from "~/log";
import { and, eq, isNull, or, sql } from "drizzle-orm";
import type { Database } from "~/db/client";
import { discountCodes } from "~/features/discounts/tables";
import { performances } from "~/features/events/tables";
import { discountUsage, lockDiscountCode } from "~/features/discounts/redemption";
import { asBookable, performanceLocation, type Performance } from "~/features/events/performance";
import {
  lockPerformance,
  performanceCommittedAndHeldTicketCount,
} from "~/features/events/reservations";
import type { CheckoutPayment, CheckoutProvider } from "./mollie";
import { bookingTicketCount, bookingTotalDue } from "~/features/bookings/price";
import type {
  PublicBookingConflict,
  PublicBookingInput,
} from "~/features/bookings/public-contracts";
import {
  bookingFingerprint,
  issueBooking,
  prepareBooking,
} from "~/features/bookings/public-service";
import { bookings } from "~/features/bookings/tables";
import { onlineCheckouts } from "~/features/payments/tables";

const holdDurationMs = 15 * 60_000;
export const molliePaymentIdPattern = /^tr_[A-Za-z0-9]{1,100}$/;
type Checkout = typeof onlineCheckouts.$inferSelect;
type Connection = Pick<Database, "select" | "execute">;

interface CheckoutOptions {
  returnOrigin: string;
  webhookOrigin: string;
  provider: CheckoutProvider;
  onConfirmed?: () => void;
  /** Mollie calls the same webhook when a confirmed payment is refunded or charged back. */
  onPaymentChanged?: (bookingId: string) => Promise<unknown>;
}

export const checkoutStatuses = [
  "pending",
  "confirmed",
  "failed",
  "expired",
  "needs_review",
] as const;
type CheckoutStatus = (typeof checkoutStatuses)[number];
type StartFailure =
  | { status: 404 }
  | { status: 409; conflict: PublicBookingConflict }
  | { status: 429 };
/** Unpaid seat holds one email address may keep on a Performance at once. */
const holdsPerEmail = 3;

type StartResult = { status: 200; checkoutId: string; checkoutUrl: string | null } | StartFailure;

function showSnapshot(show: Performance) {
  return JSON.stringify([show.startsAt, performanceLocation(show, show.event)]);
}

// The expired hold is no longer included in either count. Both rows are locked
// before reading usage so another booking cannot claim the same last place.
async function fitsAfterExpiry(tx: Connection, show: Performance, checkout: Checkout) {
  if (
    show.capacity === null ||
    show.status !== "published" ||
    show.event.currency !== checkout.currency ||
    showSnapshot(show) !== checkout.showSnapshot
  )
    return false;
  const [inventory] = await tx
    .select({ used: performanceCommittedAndHeldTicketCount })
    .from(performances)
    .where(eq(performances.id, show.id));
  if (!inventory || inventory.used + checkout.quantity > show.capacity) return false;
  if (!checkout.discountCodeId) return true;
  const [code] = await tx
    .select()
    .from(discountCodes)
    .where(eq(discountCodes.id, checkout.discountCodeId));
  if (!code || !checkout.discountedQuantity) return false;
  const { confirmed, held } = await discountUsage(tx, code.id);
  return (
    code.ticketLimit === null || confirmed + held + checkout.discountedQuantity <= code.ticketLimit
  );
}

function amountFor(checkout: Checkout) {
  const total = bookingTotalDue(checkout.lines);
  return { value: (total / 100).toFixed(2), currency: checkout.currency };
}

function matchesCheckout(payment: CheckoutPayment, checkout: Checkout) {
  return (
    checkout.live &&
    payment.mode === "live" &&
    payment.metadata === checkout.id &&
    (!checkout.molliePaymentId || payment.id === checkout.molliePaymentId)
  );
}

async function databaseTime(db: Connection) {
  const [row] = await db.execute<{ now: string }>(sql`select statement_timestamp() as now`);
  if (!row) throw new Error("PostgreSQL returned no time");
  return new Date(row.now);
}

export function createOnlineCheckout(db: Database, options: CheckoutOptions) {
  async function find(db: Connection, id: string) {
    const [checkout] = await db.select().from(onlineCheckouts).where(eq(onlineCheckouts.id, id));
    return checkout;
  }

  async function start(
    performanceId: string,
    idempotencyKey: string,
    input: PublicBookingInput,
  ): Promise<StartResult> {
    const requestFingerprint = bookingFingerprint(input);
    const prepared = await db.transaction<StartFailure | { checkout: Checkout; eventSlug: string }>(
      async (tx) => {
        const performance = await lockPerformance(tx, performanceId);
        if (!performance) return { status: 404 };

        const [previous] = await tx
          .select()
          .from(onlineCheckouts)
          .where(
            and(
              eq(onlineCheckouts.performanceId, performance.id),
              eq(onlineCheckouts.idempotencyKey, idempotencyKey),
            ),
          );
        if (previous) {
          return previous.live && previous.requestFingerprint === requestFingerprint
            ? { checkout: previous, eventSlug: performance.event.slug }
            : { status: 409, conflict: { code: "IDEMPOTENCY_CONFLICT" } };
        }

        if (performance.status !== "published") return { status: 404 };
        const bookable = asBookable(performance);
        if (!bookable) return { status: 409, conflict: { code: "FREE_ENTRY_EVENT" } };
        if (!bookable.event.allowOnline || bookable.event.currency !== "SEK")
          return { status: 404 };

        if (input.payment !== "online") {
          return { status: 409, conflict: { code: "PAYMENT_UNAVAILABLE" } };
        }
        const [{ holds } = { holds: 0 }] = await tx
          .select({ holds: sql<number>`count(*)`.mapWith(Number) })
          .from(onlineCheckouts)
          .where(
            and(
              eq(onlineCheckouts.performanceId, performance.id),
              eq(onlineCheckouts.status, "pending"),
              sql`${onlineCheckouts.expiresAt} > statement_timestamp()`,
              sql`lower(${onlineCheckouts.bookerEmail}) = lower(${input.email})`,
            ),
          );
        if (holds >= holdsPerEmail) return { status: 429 };
        const quote = await prepareBooking(tx, bookable, input, () => databaseTime(tx));
        if ("code" in quote) return { status: 409, conflict: quote };
        if (bookingTotalDue(quote.lines) === 0) {
          return { status: 409, conflict: { code: "PAYMENT_UNAVAILABLE" } };
        }
        const [checkout] = await tx
          .insert(onlineCheckouts)
          .values({
            performanceId: performance.id,
            showSnapshot: showSnapshot(performance),
            live: true,
            idempotencyKey,
            requestFingerprint,
            bookerName: input.name,
            bookerEmail: input.email,
            quantity: bookingTicketCount(quote.lines),
            lines: quote.lines,
            ...quote.discount,
            currency: bookable.event.currency,
            deliveryLocale: input.deliveryLocale,
            expiresAt: new Date(
              Math.min(quote.checkedAt.getTime() + holdDurationMs, performance.startsAt.getTime()),
            ),
          })
          .returning();
        if (!checkout) throw new Error("Could not create checkout");
        return { checkout, eventSlug: performance.event.slug };
      },
    );

    if ("status" in prepared) return prepared;
    const { checkout, eventSlug } = prepared;
    const result = { status: 200 as const, checkoutId: checkout.id, checkoutUrl: null };
    if (checkout.status !== "pending" || checkout.expiresAt <= (await databaseTime(db)))
      return result;
    if (checkout.checkoutUrl) return { ...result, checkoutUrl: checkout.checkoutUrl };

    // The hold ID makes retries use the same Mollie payment even if the first response was lost.
    const returnUrl = new URL(
      `/events/${eventSlug}/checkout/${checkout.id}?performance=${performanceId}`,
      options.returnOrigin,
    );
    if (checkout.deliveryLocale === "en") returnUrl.searchParams.set("lang", "en");
    const payment = await options.provider.create({
      checkoutId: checkout.id,
      amount: amountFor(checkout),
      locale: checkout.deliveryLocale === "sv" ? "sv_SE" : "en_US",
      redirectUrl: returnUrl.href,
      webhookUrl: new URL(`/api/mollie/webhook/${checkout.id}`, options.webhookOrigin).href,
    });
    if (
      !matchesCheckout(payment, checkout) ||
      payment.amount.value !== amountFor(checkout).value ||
      payment.amount.currency !== checkout.currency ||
      !molliePaymentIdPattern.test(payment.id) ||
      !payment.checkoutUrl ||
      URL.parse(payment.checkoutUrl)?.protocol !== "https:"
    ) {
      throw new Error("Mollie did not return a valid checkout");
    }

    const [saved] = await db
      .update(onlineCheckouts)
      .set({ molliePaymentId: payment.id, checkoutUrl: payment.checkoutUrl })
      .where(
        and(
          eq(onlineCheckouts.id, checkout.id),
          or(
            isNull(onlineCheckouts.molliePaymentId),
            eq(onlineCheckouts.molliePaymentId, payment.id),
          ),
        ),
      )
      .returning();
    if (!saved) throw new Error("Unexpected Mollie payment for checkout");
    return saved.status === "pending" && saved.expiresAt > (await databaseTime(db))
      ? { ...result, checkoutUrl: payment.checkoutUrl }
      : result;
  }

  async function status(performanceId: string, id: string) {
    // A browser may arrive before the webhook. Claim one provider read per
    // checkout per 30 seconds across all tabs and server instances.
    const c = onlineCheckouts;
    const [claim] = await db
      .update(c)
      .set({ lastCheckedAt: sql`statement_timestamp()` })
      .where(
        and(
          eq(c.id, id),
          eq(c.performanceId, performanceId),
          eq(c.live, true),
          eq(c.status, "pending"),
          sql`${c.molliePaymentId} is not null and ${c.createdAt} > statement_timestamp() - interval '1 day'`,
          or(
            isNull(c.lastCheckedAt),
            sql`${c.lastCheckedAt} < statement_timestamp() - interval '30 seconds'`,
          ),
        ),
      )
      .returning({ paymentId: c.molliePaymentId });
    if (claim?.paymentId) {
      try {
        await receive(id, claim.paymentId);
      } catch (error) {
        log.warn("checkout.return_check_failed", {
          checkoutId: id,
          paymentId: claim.paymentId,
          err: error,
        });
      }
    }
    const [row] = await db
      .select({
        status: onlineCheckouts.status,
        bookingReference: bookings.reference,
        lines: bookings.lines,
        currency: bookings.currency,
        expired: sql<boolean>`${onlineCheckouts.expiresAt} <= statement_timestamp()`,
      })
      .from(onlineCheckouts)
      .leftJoin(bookings, eq(bookings.id, onlineCheckouts.bookingId))
      .where(
        and(
          eq(onlineCheckouts.id, id),
          eq(onlineCheckouts.performanceId, performanceId),
          eq(onlineCheckouts.live, true),
        ),
      );
    if (!row) return null;
    const checkoutStatus: CheckoutStatus =
      row.status === "pending" && row.expired ? "expired" : row.status;
    return {
      status: checkoutStatus,
      bookingReference: row.bookingReference,
      ...(row.lines &&
        row.currency && {
          payment: {
            lines: row.lines,
            currency: row.currency,
            totalDueMinor: bookingTotalDue(row.lines),
          },
        }),
    };
  }

  async function receive(id: string, paymentId: string) {
    const checkout = await find(db, id);
    if (
      checkout?.live &&
      checkout.status === "confirmed" &&
      checkout.bookingId &&
      checkout.molliePaymentId === paymentId
    ) {
      await options.onPaymentChanged?.(checkout.bookingId);
      return;
    }
    if (
      !checkout ||
      !checkout.live ||
      (checkout.molliePaymentId && checkout.molliePaymentId !== paymentId)
    ) {
      // Anyone can call the webhook, so this alone doesn't mean that money is missing.
      log.warn("payment.unmatched", { checkoutId: id, paymentId, knownCheckout: !!checkout });
      return;
    }
    if (checkout.status === "confirmed" || checkout.status === "needs_review") return;

    // The callback supplies only an identifier. Read the payment from Mollie before changing state.
    const payment = await options.provider.get(paymentId);
    if (payment.id !== paymentId || !matchesCheckout(payment, checkout)) {
      log.error("payment.mismatched", {
        checkoutId: id,
        paymentId,
        status: payment.status,
        mode: payment.mode,
      });
      return;
    }
    const paid = payment.status === "paid";
    if (!paid && !["canceled", "expired", "failed"].includes(payment.status)) return;

    const confirmed = await db.transaction(async (tx) => {
      const performance = await lockPerformance(tx, checkout.performanceId);
      const current = await find(tx, id);
      if (
        !performance ||
        !current ||
        !matchesCheckout(payment, current) ||
        current.status === "confirmed" ||
        current.status === "needs_review"
      )
        return false;

      if (current.discountCodeId) await lockDiscountCode(tx, current.discountCodeId);
      const now = await databaseTime(tx);
      const expected = amountFor(current);
      const canIssue =
        paid &&
        current.status === "pending" &&
        (current.expiresAt > now || (await fitsAfterExpiry(tx, performance, current))) &&
        performance.startsAt > now &&
        payment.amount.value === expected.value &&
        payment.amount.currency === expected.currency;
      if (!canIssue) {
        await tx
          .update(onlineCheckouts)
          .set({
            molliePaymentId: payment.id,
            status: paid ? "needs_review" : "failed",
          })
          .where(eq(onlineCheckouts.id, id));
        if (paid) {
          await recordAudit(tx, {
            kind: "checkout_needs_review",
            performanceId: current.performanceId,
            details: { checkoutId: id, paymentId: payment.id },
          });
          // An alert: money arrived but no Booking was issued.
          log.error("checkout.needs_review", { checkoutId: id, paymentId: payment.id });
        }
        return false;
      }

      const booking = await issueBooking(tx, {
        performanceId: current.performanceId,
        bookerName: current.bookerName,
        bookerEmail: current.bookerEmail,
        lines: current.lines,
        discountCodeId: current.discountCodeId,
        discountedQuantity: current.discountedQuantity,
        currency: current.currency,
        deliveryLocale: current.deliveryLocale,
        paidAt: now,
        molliePaymentId: payment.id,
      });
      await tx
        .update(onlineCheckouts)
        .set({
          molliePaymentId: payment.id,
          status: "confirmed",
          bookingId: booking.id,
        })
        .where(eq(onlineCheckouts.id, id));
      return true;
    });
    if (confirmed) options.onConfirmed?.();
  }

  return { start, status, receive };
}
