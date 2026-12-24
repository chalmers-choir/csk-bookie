import { and, desc, eq, sql } from "drizzle-orm";
import type { Database, Transaction } from "~/db/client";
import {
  organizerImagePath,
  organizerPosterPath,
  publicImageUrl,
  publicPosterUrl,
  toEventImage,
  toEventPoster,
} from "~/features/event-images/event-image";
import { bookingStateOf } from "./booking-state";
import type { PublicEvent, PublicEventSummary, PublicPerformance } from "./contracts";
import {
  type Event,
  locationSelection,
  performanceDirections,
  performanceLocation,
} from "./performance";
import { performanceCommittedAndHeldTicketCount } from "./reservations";
import { orderSubchoirs } from "./subchoirs";
import { events, performances } from "./tables";

export function toPublicPerformance(
  performance: typeof performances.$inferSelect,
  event: Event,
  reservedTicketCount: number,
  now: Date,
): PublicPerformance {
  return {
    id: performance.id,
    ...performanceLocation(performance, event),
    directions: performanceDirections(performance, event),
    startsAt: performance.startsAt.toISOString(),
    timeZone: performance.timeZone,
    bookingOpensAt: performance.bookingOpensAt?.toISOString() ?? null,
    bookingClosesAt: performance.bookingClosesAt?.toISOString() ?? null,
    bookingState: bookingStateOf(performance, reservedTicketCount, now),
    started: performance.startsAt <= now,
  };
}

export function toPublicEvent(
  event: Event,
  shows: Array<{ performance: typeof performances.$inferSelect; reservedTicketCount: number }>,
  now: Date,
  urls: { image: (version: string) => string; poster: (version: string) => string },
): PublicEvent {
  return {
    slug: event.slug,
    title: event.title,
    summary: event.summary,
    body: event.body,
    paymentNote: event.paymentNote,
    image: event.image && toEventImage(event.image, urls.image),
    poster: event.poster && toEventPoster(event.poster, urls.poster),
    freeEntry: event.freeEntry,
    priceClasses: event.priceClasses,
    allowReservations: event.allowReservations,
    currency: event.currency,
    subchoirs: orderSubchoirs(event.subchoirs),
    performances: shows.map((show) =>
      toPublicPerformance(show.performance, event, show.reservedTicketCount, now),
    ),
  };
}

/** Whether guests, and so the Choir website, see the Event: it has a published Performance. */
export async function isShownToGuests(connection: Database | Transaction, eventId: string) {
  const [shown] = await connection
    .select({ id: performances.id })
    .from(performances)
    .where(and(eq(performances.eventId, eventId), eq(performances.status, "published")))
    .limit(1);
  return Boolean(shown);
}

/** Published Events, ordered by their next Performance and then by their most recent past one. */
export async function listPublicEvents(
  db: Database,
  now = new Date(),
): Promise<PublicEventSummary[]> {
  const shows = await db
    .select({
      slug: events.slug,
      title: events.title,
      ...locationSelection,
      startsAt: performances.startsAt,
      timeZone: performances.timeZone,
    })
    .from(performances)
    .innerJoin(events, eq(performances.eventId, events.id))
    .where(eq(performances.status, "published"))
    .orderBy(
      sql`case when ${performances.startsAt} > ${now.toISOString()} then ${performances.startsAt} end asc nulls last`,
      desc(performances.startsAt),
      events.slug,
      performances.id,
    );
  const listed = new Map<string, PublicEventSummary>();
  for (const show of shows) {
    const upcoming = show.startsAt > now;
    const event = listed.get(show.slug);
    if (event) {
      if (upcoming) event.upcomingCount++;
    } else {
      listed.set(show.slug, {
        slug: show.slug,
        title: show.title,
        ...performanceLocation(show.performance, show.event),
        startsAt: show.startsAt.toISOString(),
        timeZone: show.timeZone,
        upcomingCount: upcoming ? 1 : 0,
      });
    }
  }
  return Array.from(listed.values());
}

function readPerformances(db: Database, eventId: string, includeDrafts: boolean) {
  return db
    .select({
      performance: performances,
      reservedTicketCount: performanceCommittedAndHeldTicketCount,
    })
    .from(performances)
    .where(
      and(
        eq(performances.eventId, eventId),
        includeDrafts ? undefined : eq(performances.status, "published"),
      ),
    )
    .orderBy(performances.startsAt, performances.id);
}

/**
 * The published Event at `slug` with its published Performances in start order. `origin` is
 * Bookie's public origin, for the image and poster URLs.
 */
export async function findPublicEvent(
  db: Database,
  { slug }: { slug: string },
  { origin, now = new Date(), live = false }: { origin: string; now?: Date; live?: boolean },
): Promise<PublicEvent | null> {
  const [event] = await db.select().from(events).where(eq(events.slug, slug));
  if (!event) return null;
  const shows = await readPerformances(db, event.id, false);
  if (shows.length === 0) return null;
  const result = toPublicEvent(event, shows, now, {
    image: (version) => publicImageUrl(origin, slug, version),
    poster: (version) => publicPosterUrl(origin, slug, version),
  });
  return live && event.allowOnline && event.currency === "SEK"
    ? { ...result, mollieCheckout: true }
    : result;
}

/**
 * The Event as guests would see it, draft Performances included, for the Organizer preview. A
 * draft's image and poster are private, so the preview reads them from the staff route.
 */
export async function findEventPreview(
  db: Database,
  id: string,
  now = new Date(),
): Promise<PublicEvent | null> {
  const [event] = await db.select().from(events).where(eq(events.id, id));
  if (!event) return null;
  const shows = await readPerformances(db, id, true);
  return toPublicEvent(event, shows, now, {
    image: (version) => organizerImagePath(id, version),
    poster: (version) => organizerPosterPath(id, version),
  });
}
