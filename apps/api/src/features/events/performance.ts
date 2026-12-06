import { eq } from "drizzle-orm";
import type { Database, Transaction } from "~/db/client";
import { concertEvents, events } from "./tables";

export const performanceSelection = { performance: events, concert: concertEvents };
export const performanceConcertJoin = eq(events.concertId, concertEvents.id);

export function withConcert({
  performance,
  concert,
}: {
  performance: typeof events.$inferSelect;
  concert: typeof concertEvents.$inferSelect;
}) {
  return {
    ...concert,
    ...performance,
    concertSlug: concert.slug,
    concertFirstPublishedAt: concert.firstPublishedAt,
  };
}

export type Performance = ReturnType<typeof withConcert>;

export type StandalonePerformanceInput = Omit<typeof events.$inferInsert, "concertId"> &
  Pick<
    typeof concertEvents.$inferInsert,
    "title" | "description" | "priceClasses" | "allowReservations" | "currency"
  >;

/** Create a concert and its first Performance together, including for seeds. */
export function createStandalonePerformance(
  db: Database | Transaction,
  input: StandalonePerformanceInput,
) {
  const { title, description, priceClasses, allowReservations, currency, ...performance } = input;
  return db.transaction(async (tx) => {
    const [concert] = await tx
      .insert(concertEvents)
      .values({
        slug: performance.slug,
        title,
        description,
        priceClasses,
        allowReservations,
        currency,
        firstPublishedAt: performance.firstPublishedAt,
      })
      .onConflictDoNothing({ target: concertEvents.slug })
      .returning();
    if (!concert) return null;
    const [created] = await tx
      .insert(events)
      .values({ ...performance, concertId: concert.id })
      .returning();
    if (!created) throw new Error("Performance creation did not return a row");
    return withConcert({ performance: created, concert });
  });
}
