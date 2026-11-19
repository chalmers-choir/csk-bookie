import { and, eq } from "drizzle-orm";
import type { Database } from "~/db/client";
import { getEventBookingState } from "./booking-state";
import type { PublicEvent } from "./contracts";
import { eventReservedTicketCount } from "./reservations";
import { events } from "./tables";

export function toPublicEvent(
  event: typeof events.$inferSelect,
  reservedTicketCount: number,
  now: Date,
): PublicEvent {
  return {
    slug: event.slug,
    title: event.title,
    description: event.description,
    venue: event.venue,
    startsAt: event.startsAt.toISOString(),
    timeZone: event.timeZone,
    bookingOpensAt: event.bookingOpensAt?.toISOString() ?? null,
    bookingClosesAt: event.bookingClosesAt?.toISOString() ?? null,
    bookingState: getEventBookingState(event, reservedTicketCount, now),
    doorPriceMinor: event.doorPriceMinor,
    currency: event.currency,
  };
}

export async function findPublishedEvent(
  db: Database,
  slug: string,
  clock: () => Date = () => new Date(),
): Promise<PublicEvent | null> {
  const [row] = await db
    .select({ event: events, reservedTicketCount: eventReservedTicketCount })
    .from(events)
    .where(and(eq(events.slug, slug), eq(events.status, "published")))
    .limit(1);

  return row ? toPublicEvent(row.event, row.reservedTicketCount, clock()) : null;
}
