import { and, eq } from "drizzle-orm";
import type { Database } from "~/db/client";
import type { PublicEvent } from "./contracts";
import { events } from "./tables";

type PublicEventRow = Pick<typeof events.$inferSelect, keyof PublicEvent>;

export function toPublicEvent(event: PublicEventRow): PublicEvent {
  return {
    slug: event.slug,
    title: event.title,
    description: event.description,
    venue: event.venue,
    startsAt: event.startsAt.toISOString(),
    timeZone: event.timeZone,
    bookingOpensAt: event.bookingOpensAt?.toISOString() ?? null,
    bookingClosesAt: event.bookingClosesAt?.toISOString() ?? null,
    doorPriceMinor: event.doorPriceMinor,
    currency: event.currency,
  };
}

export async function findPublishedEvent(db: Database, slug: string): Promise<PublicEvent | null> {
  const [event] = await db
    .select({
      slug: events.slug,
      title: events.title,
      description: events.description,
      venue: events.venue,
      startsAt: events.startsAt,
      timeZone: events.timeZone,
      bookingOpensAt: events.bookingOpensAt,
      bookingClosesAt: events.bookingClosesAt,
      doorPriceMinor: events.doorPriceMinor,
      currency: events.currency,
    })
    .from(events)
    .where(and(eq(events.slug, slug), eq(events.status, "published")))
    .limit(1);

  return event ? toPublicEvent(event) : null;
}
