import { createHash, randomBytes, randomUUID } from "node:crypto";
import { log } from "~/log";
import { and, eq } from "drizzle-orm";
import type { Database } from "~/db/client";
import { readDiscountOffer } from "~/features/discounts/redemption";
import { getBookingWindow } from "~/features/events/booking-state";
import {
  lockPerformance,
  performanceCommittedAndHeldTicketCount,
} from "~/features/events/reservations";
import {
  asBookable,
  type BookablePerformance,
  type Performance,
  performanceLocation,
} from "~/features/events/performance";
import { performances } from "~/features/events/tables";
import { ticketDeliveries } from "~/features/ticket-delivery/tables";
import { type BookingLine, bookingTicketCount, bookingTotalDue } from "./price";
import type {
  PublicBookingConfirmation,
  PublicBookingConflict,
  PublicBookingInput,
} from "./public-contracts";
import { bookings, tickets } from "./tables";

type BookingResult =
  | { status: 200 | 201; confirmation: PublicBookingConfirmation }
  | { status: 404 }
  | { status: 409; conflict: PublicBookingConflict };

const referenceAlphabet = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";

function createBookingReference() {
  return Array.from(randomBytes(10), (byte) =>
    referenceAlphabet.charAt(byte % referenceAlphabet.length),
  ).join("");
}

function reject(conflict: PublicBookingConflict): BookingResult {
  return { status: 409, conflict };
}

function bookingConfirmation(
  booking: typeof bookings.$inferSelect,
  performance: Performance,
): PublicBookingConfirmation {
  const totalDueMinor = bookingTotalDue(booking.lines);
  return {
    bookingReference: booking.reference,
    ticketCount: bookingTicketCount(booking.lines),
    lines: booking.lines,
    totalDueMinor,
    paymentState: totalDueMinor === 0 ? "not_required" : booking.paidAt ? "paid" : "due",
    currency: booking.currency,
    email: booking.bookerEmail,
    event: { slug: performance.event.slug, title: performance.event.title },
    performance: {
      id: performance.id,
      startsAt: performance.startsAt.toISOString(),
      timeZone: performance.timeZone,
      ...performanceLocation(performance, performance.event),
    },
  };
}

export function createPublicBooking(db: Database, clock: () => Date = () => new Date()) {
  return async (
    performanceId: string,
    idempotencyKey: string,
    input: PublicBookingInput,
  ): Promise<BookingResult> => {
    const { name, email, deliveryLocale } = input;
    const requestFingerprint = bookingFingerprint(input);

    return db.transaction(async (tx) => {
      const performance = await lockPerformance(tx, performanceId);
      if (!performance) return { status: 404 };

      const [previous] = await tx
        .select()
        .from(bookings)
        .where(
          and(
            eq(bookings.performanceId, performance.id),
            eq(bookings.idempotencyKey, idempotencyKey),
          ),
        );
      if (previous) {
        if (previous.requestFingerprint !== requestFingerprint) {
          return reject({ code: "IDEMPOTENCY_CONFLICT" });
        }
        return { status: 200, confirmation: bookingConfirmation(previous, performance) };
      }

      if (performance.status !== "published") return { status: 404 };
      const bookable = asBookable(performance);
      if (!bookable) return reject({ code: "FREE_ENTRY_EVENT" });
      const quote = await prepareBooking(tx, bookable, input, clock);
      if ("code" in quote) return reject(quote);
      if (input.payment === "online" && bookingTotalDue(quote.lines) > 0) {
        return reject({ code: "PAYMENT_UNAVAILABLE" });
      }

      const booking = await issueBooking(tx, {
        performanceId: performance.id,
        bookerName: name,
        bookerEmail: email,
        lines: quote.lines,
        ...quote.discount,
        currency: bookable.event.currency,
        idempotencyKey,
        requestFingerprint,
        deliveryLocale,
      });

      return { status: 201, confirmation: bookingConfirmation(booking, performance) };
    });
  };
}

type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

export function bookingFingerprint(input: PublicBookingInput) {
  const fields: unknown[] = [
    input.name,
    input.email,
    input.payment,
    input.quote,
    input.deliveryLocale,
  ];
  if (input.discountCode) fields.push(input.discountCode);
  return createHash("sha256").update(JSON.stringify(fields)).digest("hex");
}

function closedBookingWindow(
  performance: Performance,
  now: Date,
): PublicBookingConflict | undefined {
  const window = getBookingWindow(performance, now);
  if (window.state === "closed") return { code: "BOOKING_CLOSED" };
  if (window.state === "not_yet_open") {
    return {
      code: "BOOKING_NOT_YET_OPEN",
      bookingOpensAt: window.bookingOpensAt.toISOString(),
    };
  }
}

export async function prepareBooking(
  tx: Transaction,
  performance: BookablePerformance,
  { payment, quote, discountCode }: PublicBookingInput,
  clock: () => Date | Promise<Date>,
): Promise<
  | PublicBookingConflict
  | {
      lines: BookingLine[];
      discount?: { discountCodeId: string; discountedQuantity: number };
      checkedAt: Date;
    }
> {
  let checkedAt = await clock();
  const windowConflict = closedBookingWindow(performance, checkedAt);
  if (windowConflict) return windowConflict;

  // A separate statement observes Tickets committed by the previous holder of the Performance lock.
  const [inventory] = await tx
    .select({ reservedTicketCount: performanceCommittedAndHeldTicketCount })
    .from(performances)
    .where(eq(performances.id, performance.id));
  if (!inventory) throw new Error("Missing inventory for locked Performance");
  const { event } = performance;
  const available = performance.capacity - inventory.reservedTicketCount;
  if (available <= 0) return { code: "SOLD_OUT" };
  if (bookingTicketCount(quote.lines) > available) return { code: "INSUFFICIENT_CAPACITY" };

  const classes = new Map(event.priceClasses.map((priceClass) => [priceClass.id, priceClass]));
  let discount: { discountCodeId: string; discountedQuantity: number } | undefined;
  if (discountCode) {
    const offer = await readDiscountOffer(tx, event.id, discountCode, true);
    // Another Performance may have held the code lock past this Performance's cutoff.
    checkedAt = await clock();
    const windowConflict = closedBookingWindow(performance, checkedAt);
    if (windowConflict) return windowConflict;
    if (!offer) return { code: "DISCOUNT_UNAVAILABLE", remaining: 0 };
    const quantity = quote.lines.find((line) => line.classId === offer.priceClass.id)?.quantity;
    if (quantity !== undefined) {
      if (offer.remaining !== null && quantity > offer.remaining)
        return { code: "DISCOUNT_UNAVAILABLE", remaining: offer.remaining };
      classes.set(offer.priceClass.id, offer.priceClass);
      discount = { discountCodeId: offer.id, discountedQuantity: quantity };
    }
  }
  const lines: BookingLine[] = [];
  for (const requested of quote.lines) {
    const priceClass = classes.get(requested.classId);
    if (!priceClass) continue;
    const { id, name, onlinePriceMinor, doorPriceMinor } = priceClass;
    lines.push({
      classId: id,
      name,
      quantity: requested.quantity,
      unitPriceMinor: payment === "door" ? (doorPriceMinor ?? onlinePriceMinor) : onlinePriceMinor,
    });
  }
  if (
    (payment === "door" && !event.allowReservations) ||
    quote.currency !== event.currency ||
    lines.length !== quote.lines.length ||
    lines.some((line, index) => {
      const requested = quote.lines[index]!;
      return line.name !== requested.name || line.unitPriceMinor !== requested.unitPriceMinor;
    })
  ) {
    return {
      code: "PRICE_CHANGED",
      priceClasses: event.priceClasses,
      currency: event.currency,
      allowReservations: event.allowReservations,
    };
  }
  return { lines, discount, checkedAt };
}

export async function issueBooking(
  tx: Transaction,
  values: Omit<typeof bookings.$inferInsert, "reference">,
) {
  let booking: typeof bookings.$inferSelect | undefined;
  for (let attempt = 0; !booking && attempt < 3; attempt++) {
    [booking] = await tx
      .insert(bookings)
      .values({ ...values, reference: createBookingReference() })
      .onConflictDoNothing({ target: bookings.reference })
      .returning();
  }
  if (!booking) throw new Error("Could not allocate a unique Booking reference");

  await tx.insert(tickets).values(
    values.lines
      .flatMap((line) => Array.from({ length: line.quantity }, () => line.name))
      .map((priceClassName, index) => ({
        bookingId: booking.id,
        number: index + 1,
        scanCode: randomUUID(),
        priceClassName,
      })),
  );
  await tx.insert(ticketDeliveries).values({ bookingId: booking.id });

  log.info("booking.created", {
    bookingId: booking.id,
    performanceId: booking.performanceId,
    tickets: booking.lines.reduce((sum, line) => sum + line.quantity, 0),
    online: booking.molliePaymentId !== null,
  });
  return booking;
}
