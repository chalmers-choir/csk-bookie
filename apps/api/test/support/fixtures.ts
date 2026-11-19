import type { Database } from "~/db/client";
import { events } from "~/features/events/tables";

export const browserEvent = {
  slug: "test-choral-evening",
  title: "Choral evening from the test database",
  venue: "Test Concert Hall",
};

export async function insertEvent(
  db: Database,
  event: Pick<typeof events.$inferInsert, "slug" | "title" | "venue" | "status">,
) {
  await db.insert(events).values({
    description: "A choral performance.",
    startsAt: new Date("2027-02-12T18:00:00.000Z"),
    timeZone: "Europe/Stockholm",
    capacity: 25,
    doorPriceMinor: 12500,
    currency: "SEK",
    firstPublishedAt: event.status === "published" ? new Date("2026-01-01T00:00Z") : null,
    ...event,
  });
}
