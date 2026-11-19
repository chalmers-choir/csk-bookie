import { and, eq } from "drizzle-orm";
import type { Database } from "../../db/client";
import type { PublicEvent } from "./contracts";
import { events } from "./tables";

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

  if (!event) return null;

  return {
    ...event,
    startsAt: event.startsAt.toISOString(),
    bookingOpensAt: event.bookingOpensAt?.toISOString() ?? null,
    bookingClosesAt: event.bookingClosesAt?.toISOString() ?? null,
  };
}
