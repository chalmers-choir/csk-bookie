import { and, desc, eq, sql } from "drizzle-orm";
import type { Database, Transaction } from "~/db/client";
import {
  organizerImagePath,
  publicImagePath,
  toEventImage,
} from "~/features/event-images/event-image";
import { getBookingState } from "./booking-state";
import type { PublicEvent, PublicEventSummary, PublicPerformance } from "./contracts";
import { type Event, performanceLocation } from "./performance";
import { performanceCommittedAndHeldTicketCount } from "./reservations";
import { orderSubchoirs } from "./subchoirs";
import { events, performances } from "./tables";

export function toPublicPerformance(
  performance: typeof performances.$inferSelect,
  event: Event,
  reservedTicketCount: number,
  now: Date,
): PublicPerformance {
  const { capacity } = performance;
  return {
    id: performance.id,
    ...performanceLocation(performance, event),
    startsAt: performance.startsAt.toISOString(),
    timeZone: performance.timeZone,
    bookingOpensAt: performance.bookingOpensAt?.toISOString() ?? null,
    bookingClosesAt: performance.bookingClosesAt?.toISOString() ?? null,
    bookingState:
      capacity === null
        ? null
        : getBookingState({ ...performance, capacity }, reservedTicketCount, now),
    started: performance.startsAt <= now,
  };
}

export function toPublicEvent(
  event: Event,
  shows: Array<{ performance: typeof performances.$inferSelect; reservedTicketCount: number }>,
  now: Date,
  imageUrl = (version: string) => publicImagePath(event.slug, version),
): PublicEvent {
  return {
    slug: event.slug,
    title: event.title,
    summary: event.summary,
    body: event.body,
    paymentNote: event.paymentNote,
    image: event.image && toEventImage(event.image, imageUrl),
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
      event: { venue: events.venue, address: events.address },
      performance: { venue: performances.venue, address: performances.address },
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

/**
 * The Event at `slug` with its Performances in start order. Guests see published Performances
 * only; an Organizer preview passes `includeDrafts`.
 */
export async function findPublicEvent(
  db: Database,
  where: { slug: string } | { id: string },
  { now = new Date(), includeDrafts = false }: { now?: Date; includeDrafts?: boolean } = {},
): Promise<PublicEvent | null> {
  const [event] = await db
    .select()
    .from(events)
    .where("slug" in where ? eq(events.slug, where.slug) : eq(events.id, where.id));
  if (!event) return null;
  const shows = await db
    .select({
      performance: performances,
      reservedTicketCount: performanceCommittedAndHeldTicketCount,
    })
    .from(performances)
    .where(
      and(
        eq(performances.eventId, event.id),
        includeDrafts ? undefined : eq(performances.status, "published"),
      ),
    )
    .orderBy(performances.startsAt, performances.id);
  if (!includeDrafts && shows.length === 0) return null;
  // A draft's image is private, so the Organizer preview reads it from the staff route.
  const imageUrl = includeDrafts
    ? (version: string) => organizerImagePath(event.id, version)
    : undefined;
  return toPublicEvent(event, shows, now, imageUrl);
}
