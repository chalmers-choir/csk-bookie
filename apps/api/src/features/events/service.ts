import { and, desc, eq, sql } from "drizzle-orm";
import type { Database } from "~/db/client";
import { getEventBookingState } from "./booking-state";
import type { PublicEvent, PublicEventSummary } from "./contracts";
import { eventCommittedAndHeldTicketCount } from "./reservations";
import {
  performanceSelection,
  performanceConcertJoin,
  withConcert,
  type Performance,
} from "./performance";
import { concertEvents, events } from "./tables";

export async function listPublishedEvents(
  db: Database,
  now = new Date(),
): Promise<PublicEventSummary[]> {
  const rows = await db
    .select({
      slug: events.slug,
      title: concertEvents.title,
      venue: events.venue,
      startsAt: events.startsAt,
      timeZone: events.timeZone,
    })
    .from(events)
    .innerJoin(concertEvents, performanceConcertJoin)
    .where(eq(events.status, "published"))
    .orderBy(
      sql`case when ${events.startsAt} >= ${now.toISOString()} then ${events.startsAt} end asc nulls last`,
      desc(events.startsAt),
      events.slug,
    );

  return rows.map((event) => ({ ...event, startsAt: event.startsAt.toISOString() }));
}

export function toPublicEvent(
  event: Performance,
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
    .select({ ...performanceSelection, reservedTicketCount: eventCommittedAndHeldTicketCount })
    .from(events)
    .innerJoin(concertEvents, performanceConcertJoin)
    .where(and(eq(events.slug, slug), eq(events.status, "published")))
    .limit(1);

  return row ? toPublicEvent(withConcert(row), row.reservedTicketCount, clock()) : null;
}

export async function listPublicConcerts(db: Database, now = new Date()) {
  const shows = await db
    .select({
      slug: concertEvents.slug,
      title: concertEvents.title,
      venue: events.venue,
      startsAt: events.startsAt,
      timeZone: events.timeZone,
    })
    .from(events)
    .innerJoin(concertEvents, performanceConcertJoin)
    .where(eq(events.status, "published"))
    .orderBy(
      sql`case when ${events.startsAt} > ${now.toISOString()} then ${events.startsAt} end asc nulls last`,
      desc(events.startsAt),
      concertEvents.slug,
      events.id,
    );
  const concerts = new Map<string, { show: PublicEventSummary; upcomingCount: number }>();
  for (const show of shows) {
    const upcoming = show.startsAt > now;
    const concert = concerts.get(show.slug);
    if (concert) {
      if (upcoming) concert.upcomingCount++;
    } else {
      concerts.set(show.slug, {
        show: { ...show, startsAt: show.startsAt.toISOString() },
        upcomingCount: upcoming ? 1 : 0,
      });
    }
  }
  return Array.from(concerts.values(), ({ show, upcomingCount }) => ({ ...show, upcomingCount }));
}

export async function findPublicConcert(db: Database, slug: string, now = new Date()) {
  const rows = await db
    .select({ ...performanceSelection, reservedTicketCount: eventCommittedAndHeldTicketCount })
    .from(events)
    .innerJoin(concertEvents, performanceConcertJoin)
    .where(
      and(
        eq(events.status, "published"),
        eq(
          events.concertId,
          sql`coalesce(
      (select concert_events.id from concert_events where concert_events.slug = ${slug}),
      (select requested.concert_id from events as requested where requested.slug = ${slug}
        and requested.status = 'published')
    )`,
        ),
      ),
    )
    .orderBy(events.startsAt, events.id);
  const first = rows[0];
  if (!first) return null;
  return {
    slug: first.concert.slug,
    title: first.concert.title,
    description: first.concert.description,
    performances: rows.map((row) => ({
      ...toPublicEvent(withConcert(row), row.reservedTicketCount, now),
      started: row.performance.startsAt <= now,
    })),
  };
}
