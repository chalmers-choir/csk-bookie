import { eq } from "drizzle-orm";
import type { Database, Transaction } from "~/db/client";
import { events, performances } from "./tables";

export type Event = typeof events.$inferSelect;

/** A Performance with the Event whose title, prices and currency apply to it. */
export type Performance = typeof performances.$inferSelect & { event: Event };

export const performanceSelection = { performance: performances, event: events };
export const performanceEventJoin = eq(performances.eventId, events.id);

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
  Omit<typeof performances.$inferInsert, "id" | "eventId">;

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
    allowReservations,
    currency,
    subchoirs,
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
        priceClasses,
        allowReservations,
        currency,
        subchoirs,
        firstPublishedAt: performance.firstPublishedAt,
      })
      .returning();
    if (!event) throw new Error("Event creation did not return a row");
    const [created] = await tx
      .insert(performances)
      .values({ ...performance, eventId: event.id })
      .returning();
    if (!created) throw new Error("Performance creation did not return a row");
    return withEvent({ performance: created, event });
  });
}
