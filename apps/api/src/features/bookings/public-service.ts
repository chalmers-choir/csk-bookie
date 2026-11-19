import { createHash, randomBytes, randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import type { Database } from "~/db/client";
import { getEventBookingWindow } from "~/features/events/booking-state";
import { eventReservedTicketCount, lockEvent } from "~/features/events/reservations";
import { events } from "~/features/events/tables";
import { ticketDeliveries } from "~/features/ticket-delivery/tables";
import { bookingTotalDue } from "./price";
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

function confirmation(
  booking: typeof bookings.$inferSelect,
  event: typeof events.$inferSelect,
  ticketCount: number,
): PublicBookingConfirmation {
  return {
    bookingReference: booking.reference,
    ticketCount,
    unitPriceMinor: booking.unitPriceMinor,
    totalDueMinor: bookingTotalDue(booking.unitPriceMinor, ticketCount),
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
    const { name, email, quantity, quote, deliveryLocale } = input;
    const requestFingerprint = createHash("sha256")
      .update(
        JSON.stringify([
          name,
          email,
          quantity,
          quote.unitPriceMinor,
          quote.currency,
          deliveryLocale,
        ]),
      )
      .digest("hex");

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
        const ticketCount = await tx.$count(tickets, eq(tickets.bookingId, previous.id));
        return { status: 200, confirmation: confirmation(previous, event, ticketCount) };
      }

      if (event.status !== "published") return { status: 404 };
      const window = getEventBookingWindow(event, clock());
      if (window.state === "closed") return reject({ code: "BOOKING_CLOSED" });
      if (window.state === "not_yet_open") {
        return reject({
          code: "BOOKING_NOT_YET_OPEN",
          bookingOpensAt: window.bookingOpensAt.toISOString(),
        });
      }

      // A separate statement observes Tickets committed by the previous holder of the Event lock.
      const [inventory] = await tx
        .select({ reservedTicketCount: eventReservedTicketCount })
        .from(events)
        .where(eq(events.id, event.id));
      if (!inventory) throw new Error("Missing inventory for locked Event");
      const available = event.capacity - inventory.reservedTicketCount;
      if (available <= 0) return reject({ code: "SOLD_OUT" });
      if (quantity > available) return reject({ code: "INSUFFICIENT_CAPACITY" });

      const { currency, doorPriceMinor: unitPriceMinor } = event;
      if (quote.unitPriceMinor !== unitPriceMinor || quote.currency !== currency) {
        return reject({
          code: "PRICE_CHANGED",
          unitPriceMinor,
          currency,
          totalDueMinor: bookingTotalDue(unitPriceMinor, quantity),
        });
      }

      let booking: typeof bookings.$inferSelect | undefined;
      for (let attempt = 0; !booking && attempt < 3; attempt++) {
        [booking] = await tx
          .insert(bookings)
          .values({
            eventId: event.id,
            reference: createBookingReference(),
            bookerName: name,
            bookerEmail: email,
            unitPriceMinor,
            currency,
            idempotencyKey,
            requestFingerprint,
            deliveryLocale,
          })
          .onConflictDoNothing({ target: bookings.reference })
          .returning();
      }
      if (!booking) throw new Error("Could not allocate a unique Booking reference");

      await tx.insert(tickets).values(
        Array.from({ length: quantity }, (_, index) => ({
          bookingId: booking.id,
          number: index + 1,
          scanCode: randomUUID(),
        })),
      );
      await tx.insert(ticketDeliveries).values({ bookingId: booking.id });

      return { status: 201, confirmation: confirmation(booking, event, quantity) };
    });
  };
}
