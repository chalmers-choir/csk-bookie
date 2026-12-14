import {
  type EventWithPerformanceInput,
  insertEventWithPerformance,
} from "~/features/events/performance";
import type { Database } from "~/db/client";

import { ordinaryPrice } from "./pricing-fixtures";

export const browserEvent = {
  slug: "test-choral-evening",
  title: "Choral evening from the test database",
  venue: "Test Concert Hall",
};

export async function insertEvent(
  db: Database,
  event: Pick<EventWithPerformanceInput, "slug" | "title" | "venue" | "status"> &
    Partial<EventWithPerformanceInput>,
) {
  return insertEventWithPerformance(db, {
    summary: "A choral performance.",
    body: "An evening of choral music.",
    address: "Testgatan 1, Göteborg",
    startsAt: new Date("2027-02-12T18:00:00.000Z"),
    timeZone: "Europe/Stockholm",
    capacity: 25,
    priceClasses: [ordinaryPrice()],
    allowReservations: true,
    currency: "SEK",
    firstPublishedAt: event.status === "published" ? new Date("2026-01-01T00:00Z") : null,
    ...event,
  });
}

/** Published Events that the browser suite books against, one per booking state under test. */
export const browserBookingEvents: Omit<Parameters<typeof insertEvent>[1], "status">[] = [
  { ...browserEvent, slug: "spring-concert" },
  {
    ...browserEvent,
    slug: "mixed-prices",
    priceClasses: [
      { ...ordinaryPrice(), doorPriceMinor: 15000 },
      {
        id: "22222222-2222-4222-8222-222222222222",
        name: "Student",
        onlinePriceMinor: 8000,
        doorPriceMinor: 10000,
      },
    ],
  },
  { ...browserEvent, slug: "lost-response-concert" },
  { ...browserEvent, slug: "price-review-concert" },
  { ...browserEvent, slug: "accessible-concert" },
  {
    ...browserEvent,
    slug: "free-open-rehearsal",
    title: "Open rehearsal",
    priceClasses: [ordinaryPrice(0)],
  },
  { ...browserEvent, slug: "last-seats-concert", capacity: 3 },
  { ...browserEvent, slug: "sold-out-concert", capacity: 0 },
  { ...browserEvent, slug: "paused-concert", bookingsPaused: true },
  { ...browserEvent, slug: "door-concert", title: "Door rehearsal concert" },
  { ...browserEvent, slug: "door-recovery-concert", title: "Door recovery concert" },
  { ...browserEvent, slug: "door-bookings-concert", title: "Door bookings concert" },
  {
    ...browserEvent,
    slug: "upcoming-concert",
    bookingOpensAt: new Date("2027-01-15T09:00:00.000Z"),
  },
];
