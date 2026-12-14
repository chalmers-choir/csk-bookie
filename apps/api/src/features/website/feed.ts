import { asc, eq } from "drizzle-orm";
import type { Database } from "~/db/client";
import { publicImagePath, toEventImage } from "~/features/event-images/event-image";
import { type Event, performanceLocation } from "~/features/events/performance";
import { orderSubchoirs } from "~/features/events/subchoirs";
import { events, performances } from "~/features/events/tables";
import type { WebsiteConcert } from "./contracts";

function toWebsiteConcert(event: Event, origin: string): WebsiteConcert {
  const absolute = (path: string) => new URL(path, origin).href;
  return {
    slug: event.slug,
    title: event.title,
    summary: event.summary,
    body: event.body,
    paymentNote: event.paymentNote,
    image:
      event.image &&
      toEventImage(event.image, (version) => absolute(publicImagePath(event.slug, version))),
    subchoirs: orderSubchoirs(event.subchoirs),
    freeEntry: event.freeEntry,
    currency: event.currency,
    // Code-only Price classes live with Discount codes, so these are the public ones.
    prices: event.priceClasses.map(({ name, onlinePriceMinor, doorPriceMinor }) => ({
      name,
      onlinePriceMinor,
      doorPriceMinor,
    })),
    bookingUrl: event.freeEntry ? null : absolute(`/events/${event.slug}`),
    performances: [],
  };
}

/**
 * Every Event guests can see, with its published Performances, for the Choir website. Events are
 * in order of their first published Performance. `origin` is Bookie's public origin.
 */
export async function listWebsiteConcerts(db: Database, origin: string) {
  const shows = await db
    .select({ event: events, performance: performances })
    .from(performances)
    .innerJoin(events, eq(performances.eventId, events.id))
    .where(eq(performances.status, "published"))
    .orderBy(asc(performances.startsAt), asc(performances.id));
  const concerts = new Map<string, WebsiteConcert>();
  for (const { event, performance } of shows) {
    let concert = concerts.get(event.id);
    if (!concert) {
      concert = toWebsiteConcert(event, origin);
      concerts.set(event.id, concert);
    }
    concert.performances.push({
      startsAt: performance.startsAt.toISOString(),
      timeZone: performance.timeZone,
      location: performanceLocation(performance, event),
    });
  }
  return Array.from(concerts.values());
}
