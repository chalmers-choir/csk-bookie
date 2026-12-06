import { createHash, randomBytes, randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import type { Database } from "~/db/client";
import { getEventBookingWindow } from "~/features/events/booking-state";
import { eventCommittedAndHeldTicketCount, lockEvent } from "~/features/events/reservations";
import type { Performance } from "~/features/events/performance";
import { events } from "~/features/events/tables";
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
  event: Performance,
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
    event: {
      slug: event.slug,
      startsAt: event.startsAt.toISOString(),
      timeZone: event.timeZone,
      venue: event.venue,
    },
  };
}

export function createPublicBooking(db: Database, clock: () => Date = () => new Date()) {
  return async (
    slug: string,
    idempotencyKey: string,
    input: PublicBookingInput,
  ): Promise<BookingResult> => {
    const { name, email, deliveryLocale } = input;
    const requestFingerprint = bookingFingerprint(input);

    return db.transaction(async (tx) => {
      const event = await lockEvent(tx, { slug });
      if (!event) return { status: 404 };

      const [previous] = await tx
        .select()
        .from(bookings)
        .where(and(eq(bookings.eventId, event.id), eq(bookings.idempotencyKey, idempotencyKey)));
      if (previous) {
        if (previous.requestFingerprint !== requestFingerprint) {
          return reject({ code: "IDEMPOTENCY_CONFLICT" });
        }
        return { status: 200, confirmation: bookingConfirmation(previous, event) };
      }

      if (event.status !== "published") return { status: 404 };
      const quote = await prepareBooking(tx, event, input, clock());
      if ("code" in quote) return reject(quote);
      if (input.payment === "online" && bookingTotalDue(quote.lines) > 0) {
        return reject({ code: "PAYMENT_UNAVAILABLE" });
      }

      const booking = await issueBooking(tx, {
        eventId: event.id,
        bookerName: name,
        bookerEmail: email,
        lines: quote.lines,
        currency: event.currency,
        idempotencyKey,
        requestFingerprint,
        deliveryLocale,
      });

      return { status: 201, confirmation: bookingConfirmation(booking, event) };
    });
  };
}

type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

export function bookingFingerprint(input: PublicBookingInput) {
  return createHash("sha256")
    .update(
      JSON.stringify([input.name, input.email, input.payment, input.quote, input.deliveryLocale]),
    )
    .digest("hex");
}

export async function prepareBooking(
  tx: Transaction,
  event: Performance,
  { payment, quote }: PublicBookingInput,
  now: Date,
): Promise<PublicBookingConflict | { lines: BookingLine[] }> {
  const window = getEventBookingWindow(event, now);
  if (window.state === "closed") return { code: "BOOKING_CLOSED" };
  if (window.state === "not_yet_open") {
    return {
      code: "BOOKING_NOT_YET_OPEN",
      bookingOpensAt: window.bookingOpensAt.toISOString(),
    };
  }

  // A separate statement observes Tickets committed by the previous holder of the Event lock.
  const [inventory] = await tx
    .select({ reservedTicketCount: eventCommittedAndHeldTicketCount })
    .from(events)
    .where(eq(events.id, event.id));
  if (!inventory) throw new Error("Missing inventory for locked Event");
  const available = event.capacity - inventory.reservedTicketCount;
  if (available <= 0) return { code: "SOLD_OUT" };
  if (bookingTicketCount(quote.lines) > available) return { code: "INSUFFICIENT_CAPACITY" };

  const classes = new Map(event.priceClasses.map((priceClass) => [priceClass.id, priceClass]));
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
  return { lines };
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

  return booking;
}
