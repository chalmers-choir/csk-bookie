import { and, desc, eq, sql } from "drizzle-orm";
import type { Database } from "~/db/client";
import { getEventBookingState } from "./booking-state";
import type { PublicEvent, PublicEventSummary } from "./contracts";
import { eventCommittedAndHeldTicketCount } from "./reservations";
import { events } from "./tables";

export async function listPublishedEvents(
  db: Database,
  now = new Date(),
): Promise<PublicEventSummary[]> {
  const rows = await db
    .select({
      slug: events.slug,
      title: events.title,
      venue: events.venue,
      startsAt: events.startsAt,
      timeZone: events.timeZone,
    })
    .from(events)
    .where(eq(events.status, "published"))
    .orderBy(
      sql`case when ${events.startsAt} >= ${now.toISOString()} then ${events.startsAt} end asc nulls last`,
      desc(events.startsAt),
      events.slug,
    );

  return rows.map((event) => ({ ...event, startsAt: event.startsAt.toISOString() }));
}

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
    priceClasses: event.priceClasses,
    allowReservations: event.allowReservations,
    currency: event.currency,
  };
}

export async function findPublishedEvent(
  db: Database,
  slug: string,
  clock: () => Date = () => new Date(),
): Promise<PublicEvent | null> {
  const [row] = await db
    .select({ event: events, reservedTicketCount: eventCommittedAndHeldTicketCount })
    .from(events)
    .where(and(eq(events.slug, slug), eq(events.status, "published")))
    .limit(1);

  return row ? toPublicEvent(row.event, row.reservedTicketCount, clock()) : null;
}
