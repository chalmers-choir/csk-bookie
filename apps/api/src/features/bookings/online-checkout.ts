import { and, eq, isNull, or, sql } from "drizzle-orm";
import type { Database } from "~/db/client";
import { lockEvent } from "~/features/events/reservations";
import { events } from "~/features/events/tables";
import type { CheckoutPayment, CheckoutProvider } from "./mollie";
import { bookingTotalDue } from "./price";
import type { PublicBookingConflict, PublicBookingInput } from "./public-contracts";
import { bookingFingerprint, checkBookingAvailability, issueBooking } from "./public-service";
import { bookings, onlineCheckouts } from "./tables";

const holdDurationMs = 15 * 60_000;
export const molliePaymentIdPattern = /^tr_[A-Za-z0-9]{1,100}$/;
type Checkout = typeof onlineCheckouts.$inferSelect;
type Connection = Pick<Database, "select" | "execute">;

interface CheckoutOptions {
  eventSlug: string;
  returnOrigin: string;
  webhookOrigin: string;
  provider: CheckoutProvider;
  onConfirmed?: () => void;
}

export const checkoutStatuses = [
  "pending",
  "confirmed",
  "failed",
  "expired",
  "needs_review",
] as const;
type CheckoutStatus = (typeof checkoutStatuses)[number];
type StartFailure = { status: 404 } | { status: 409; conflict: PublicBookingConflict };

type StartResult = { status: 200; checkoutId: string; checkoutUrl: string | null } | StartFailure;

export function offersTestCheckout(
  event: { slug: string; currency: string; doorPriceMinor: number },
  eventSlug: string,
) {
  return event.slug === eventSlug && event.currency === "SEK" && event.doorPriceMinor > 0;
}

function amountFor(checkout: Checkout) {
  const total = bookingTotalDue(checkout.unitPriceMinor, checkout.quantity);
  return { value: (total / 100).toFixed(2), currency: checkout.currency };
}

function matchesCheckout(payment: CheckoutPayment, checkout: Checkout) {
  return (
    payment.mode === "test" &&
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
    slug: string,
    idempotencyKey: string,
    input: PublicBookingInput,
  ): Promise<StartResult> {
    if (slug !== options.eventSlug) return { status: 404 };
    const requestFingerprint = bookingFingerprint(input);
    const prepared = await db.transaction<StartFailure | { checkout: Checkout }>(async (tx) => {
      const event = await lockEvent(tx, { slug });
      if (!event) return { status: 404 };

      const [previous] = await tx
        .select()
        .from(onlineCheckouts)
        .where(
          and(
            eq(onlineCheckouts.eventId, event.id),
            eq(onlineCheckouts.idempotencyKey, idempotencyKey),
          ),
        );
      if (previous) {
        return previous.requestFingerprint === requestFingerprint
          ? { checkout: previous }
          : { status: 409, conflict: { code: "IDEMPOTENCY_CONFLICT" } };
      }

      if (event.status !== "published" || !offersTestCheckout(event, options.eventSlug)) {
        return { status: 404 };
      }

      const now = await databaseTime(tx);
      const conflict = await checkBookingAvailability(tx, event, input, now);
      if (conflict) return { status: 409, conflict };
      const [checkout] = await tx
        .insert(onlineCheckouts)
        .values({
          eventId: event.id,
          idempotencyKey,
          requestFingerprint,
          bookerName: input.name,
          bookerEmail: input.email,
          quantity: input.quantity,
          unitPriceMinor: event.doorPriceMinor,
          currency: event.currency,
          deliveryLocale: input.deliveryLocale,
          expiresAt: new Date(Math.min(now.getTime() + holdDurationMs, event.startsAt.getTime())),
        })
        .returning();
      if (!checkout) throw new Error("Could not create checkout");
      return { checkout };
    });

    if ("status" in prepared) return prepared;
    const { checkout } = prepared;
    const result = { status: 200 as const, checkoutId: checkout.id, checkoutUrl: null };
    if (checkout.status !== "pending" || checkout.expiresAt <= (await databaseTime(db)))
      return result;
    if (checkout.checkoutUrl) return { ...result, checkoutUrl: checkout.checkoutUrl };

    // The hold ID makes retries use the same Mollie payment even if the first response was lost.
    const returnUrl = new URL(`/events/${slug}/checkout/${checkout.id}`, options.returnOrigin);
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
      !molliePaymentIdPattern.test(payment.id) ||
      !payment.checkoutUrl ||
      URL.parse(payment.checkoutUrl)?.protocol !== "https:"
    ) {
      throw new Error("Mollie did not return a test checkout");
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

  async function status(slug: string, id: string) {
    const [row] = await db
      .select({
        status: onlineCheckouts.status,
        bookingReference: bookings.reference,
        expired: sql<boolean>`${onlineCheckouts.expiresAt} <= statement_timestamp()`,
      })
      .from(onlineCheckouts)
      .innerJoin(events, eq(events.id, onlineCheckouts.eventId))
      .leftJoin(bookings, eq(bookings.id, onlineCheckouts.bookingId))
      .where(and(eq(onlineCheckouts.id, id), eq(events.slug, slug)));
    if (!row) return null;
    const checkoutStatus: CheckoutStatus =
      row.status === "pending" && row.expired ? "expired" : row.status;
    return { status: checkoutStatus, bookingReference: row.bookingReference };
  }

  async function receive(id: string, paymentId: string) {
    const checkout = await find(db, id);
    if (
      !checkout ||
      checkout.status === "confirmed" ||
      checkout.status === "needs_review" ||
      (checkout.molliePaymentId && checkout.molliePaymentId !== paymentId)
    )
      return;

    // The callback supplies only an identifier. Read the payment from Mollie before changing state.
    const payment = await options.provider.get(paymentId);
    if (payment.id !== paymentId || !matchesCheckout(payment, checkout)) return;
    const paid = payment.status === "paid";
    if (!paid && !["canceled", "expired", "failed"].includes(payment.status)) return;

    const confirmed = await db.transaction(async (tx) => {
      const event = await lockEvent(tx, { id: checkout.eventId });
      const current = await find(tx, id);
      if (
        !event ||
        !current ||
        !matchesCheckout(payment, current) ||
        current.status === "confirmed" ||
        current.status === "needs_review"
      )
        return false;

      const now = await databaseTime(tx);
      const expected = amountFor(current);
      const canIssue =
        paid &&
        current.status === "pending" &&
        current.expiresAt > now &&
        event.startsAt > now &&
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
        if (paid) console.warn("Mollie test payment requires reconciliation", payment.id);
        return false;
      }

      const booking = await issueBooking(
        tx,
        {
          eventId: current.eventId,
          bookerName: current.bookerName,
          bookerEmail: current.bookerEmail,
          unitPriceMinor: current.unitPriceMinor,
          currency: current.currency,
          deliveryLocale: current.deliveryLocale,
          paidAt: now,
          molliePaymentId: payment.id,
        },
        current.quantity,
      );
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
