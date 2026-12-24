import { eq } from "drizzle-orm";
import type { Database, Transaction } from "~/db/client";
import { events, performances } from "./tables";

export type Event = typeof events.$inferSelect;

/** A Performance with the Event whose title, prices and currency apply to it. */
export type Performance = typeof performances.$inferSelect & { event: Event };

/** A venue name and street address. */
export interface Location {
  venue: string;
  address: string;
}

type PerformanceLocationFields = Pick<typeof performances.$inferSelect, "venue" | "address">;

/** The Performance's own Location override, or null when it takes its Event's. */
export function locationOverride({ venue, address }: PerformanceLocationFields): Location | null {
  return venue !== null && address !== null ? { venue, address } : null;
}

/** Where a Performance takes place: its override if it has one, otherwise its Event's Location. */
export function performanceLocation(
  performance: PerformanceLocationFields,
  event: Pick<Event, "venue" | "address">,
): Location {
  return locationOverride(performance) ?? { venue: event.venue, address: event.address };
}

/**
 * How guests find the Performance's Location, or null when nobody wrote it. Kept out of
 * `performanceLocation`, because directions may change after guests have booked.
 */
export function performanceDirections(
  performance: PerformanceLocationFields & { directions: string | null },
  event: Pick<Event, "directions">,
) {
  return locationOverride(performance) ? performance.directions : event.directions;
}

export const performanceSelection = { performance: performances, event: events };

/** The Location columns of an Event, and of a Performance's override. */
export const eventLocationColumns = { venue: events.venue, address: events.address };
export const performanceLocationColumns = {
  venue: performances.venue,
  address: performances.address,
};

/** What `performanceLocation` needs, for a select that joins Performances to their Event. */
export const locationSelection = {
  event: eventLocationColumns,
  performance: performanceLocationColumns,
};
export const performanceEventJoin = eq(performances.eventId, events.id);

/** A Performance guests can book: a showing of a ticketed Event, with capacity and currency. */
export type BookablePerformance = Performance & {
  capacity: number;
  event: Event & { currency: string };
};

/** The Performance as bookable, or null when it belongs to a Free-entry Event. */
export function asBookable(performance: Performance): BookablePerformance | null {
  const { capacity, event } = performance;
  const { currency } = event;
  if (event.freeEntry || capacity === null || currency === null) return null;
  return { ...performance, capacity, event: { ...event, currency } };
}

export function withEvent({
  performance,
  event,
}: {
  performance: typeof performances.$inferSelect;
  event: Event;
}): Performance {
  return { ...performance, event };
}

export type EventWithPerformanceInput = Omit<typeof events.$inferInsert, "id"> &
  Omit<typeof performances.$inferInsert, "id" | "eventId" | "venue" | "address" | "directions"> & {
    locationOverride?: Location;
  };

/** Create an Event with one Performance, for seeds and test fixtures. */
export async function insertEventWithPerformance(
  db: Database | Transaction,
  input: EventWithPerformanceInput,
): Promise<Performance> {
  const {
    slug,
    title,
    summary,
    body,
    paymentNote,
    priceClasses,
    allowOnline,
    allowReservations,
    currency,
    subchoirs,
    venue,
    address,
    directions,
    locationOverride,
    ...performance
  } = input;
  return db.transaction(async (tx) => {
    const [event] = await tx
      .insert(events)
      .values({
        slug,
        title,
        summary,
        body,
        paymentNote,
        venue,
        address,
        directions,
        priceClasses,
        allowOnline,
        allowReservations,
        currency,
        subchoirs,
        firstPublishedAt: performance.firstPublishedAt,
      })
      .returning();
    if (!event) throw new Error("Event creation did not return a row");
    const [created] = await tx
      .insert(performances)
      .values({ ...performance, ...locationOverride, eventId: event.id })
      .returning();
    if (!created) throw new Error("Performance creation did not return a row");
    return withEvent({ performance: created, event });
  });
}
