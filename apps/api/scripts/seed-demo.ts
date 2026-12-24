/**
 * Demo Event with several Performances and Bookings, for local and shared development.
 * Safe to run again: an Event whose link already exists is left as it is.
 *
 *   ENVIRONMENT=development DATABASE_URL=… bun scripts/seed-demo.ts
 *
 * Refuses any other environment, and a database with Events that the seeds didn't create. Seeded Ticket deliveries are marked as already sent, so the
 * delivery worker never emails the example addresses.
 */
import { Temporal } from "@js-temporal/polyfill";
import { eq, inArray, notInArray } from "drizzle-orm";
import { fixtureEventSlug } from "~/auth/local-staff";
import { connectDatabase } from "~/db/client";
import { issueBooking } from "~/features/bookings/public-service";
import type { BookingLine } from "~/features/bookings/price";
import type { PriceClass } from "~/features/events/price-classes";
import { events, performances } from "~/features/events/tables";
import { ticketDeliveries } from "~/features/ticket-delivery/tables";
import { venues } from "~/features/venues/tables";

const { ENVIRONMENT, DATABASE_URL: databaseUrl } = process.env;
if (ENVIRONMENT !== "development") {
  throw new Error("Demo data is only for deployments with ENVIRONMENT=development");
}
if (!databaseUrl) throw new Error("DATABASE_URL is required");

const zone = "Europe/Stockholm";
const published = { status: "published" as const, firstPublishedAt: new Date() };

function price(name: string, online: number, door: number | null = null): PriceClass {
  return {
    id: crypto.randomUUID(),
    name,
    onlinePriceMinor: online * 100,
    doorPriceMinor: door && door * 100,
  };
}

const annedalskyrkan = {
  venue: "Annedalskyrkan",
  address: "Övre Husargatan 21, Göteborg",
  directions:
    "Kyrkan ligger på en höjd vid Övre Husargatan.\nKom gärna i god tid, dörrarna öppnar 45 minuter före konserten.",
};
const vasaaulan = {
  venue: "Vasaaulan",
  address: "Hörsalsvägen 1, Göteborg",
  directions: "Följ skyltarna mot Vasa från Hörsalsvägen.",
};

interface DemoLocation {
  venue: string;
  address: string;
  directions: string;
}

interface DemoPerformance {
  /** A Location that replaces the Event's. */
  locationOverride?: DemoLocation;
  /** Days from today. */
  day: number;
  /** Swedish time. */
  time: string;
  capacity: number;
  draft?: boolean;
  bookingOpensAt?: string;
  /** Tickets per Booking, by price class index. */
  bookings?: number[][];
}

interface DemoEvent {
  slug: string;
  title: string;
  summary: string;
  body: string;
  paymentNote?: string;
  location: DemoLocation;
  priceClasses: PriceClass[];
  allowReservations: boolean;
  performances: DemoPerformance[];
}

const guests = [
  ["Astrid Lindqvist", "astrid"],
  ["Johan Berg", "johan"],
  ["Maja Holm", "maja"],
  ["Erik Sandberg", "erik"],
  ["Sara Nyström", "sara"],
  ["Oskar Ek", "oskar"],
  ["Linnea Falk", "linnea"],
  ["Viktor Åberg", "viktor"],
  ["Elsa Hedlund", "elsa"],
  ["Nils Persson", "nils"],
] as const;

const demoEvents: DemoEvent[] = [
  {
    slug: "varkonsert-demo",
    title: "Vårkonsert (demo)",
    summary: "Chalmers Sångkör välkomnar våren med svensk körmusik och folkvisor.",
    body: "Chalmers Sångkör välkomnar våren med svensk körmusik, folkvisor och ett par överraskningar.\n\nKonserten är cirka 90 minuter med paus.",
    paymentNote: "Biljetter kan också köpas i dörren med Swish eller kontanter.",
    priceClasses: [price("Ordinarie", 150, 180), price("Student", 90, 110)],
    allowReservations: true,
    location: annedalskyrkan,
    performances: [
      {
        day: 21,
        time: "19:00",
        capacity: 220,
        bookings: [
          [2, 0],
          [1, 1],
          [0, 2],
          [4, 0],
          [2, 2],
          [1, 0],
          [0, 1],
          [3, 1],
        ],
      },
      {
        day: 22,
        time: "15:00",
        capacity: 220,
        bookings: [
          [2, 0],
          [0, 3],
          [1, 1],
          [2, 1],
          [5, 0],
        ],
      },
      {
        locationOverride: vasaaulan,
        day: 23,
        time: "17:00",
        capacity: 220,
        draft: true,
      },
    ],
  },
];

function startsAt({ day, time }: DemoPerformance) {
  const local = Temporal.Now.plainDateISO(zone).add({ days: day }).toZonedDateTime({
    timeZone: zone,
    plainTime: time,
  });
  return new Date(local.epochMilliseconds);
}

const { db, close } = connectDatabase(databaseUrl);
let guest = 0;

try {
  const seeded = [fixtureEventSlug, ...demoEvents.map(({ slug }) => slug)];
  const [other] = await db
    .select({ slug: events.slug })
    .from(events)
    .where(notInArray(events.slug, seeded))
    .limit(1);
  if (other) {
    throw new Error(
      `This database has an event that isn't demo data: ${other.slug}. Nothing was added.`,
    );
  }

  await db
    .insert(venues)
    .values(
      [annedalskyrkan, vasaaulan].map(({ venue: name, ...location }) => ({ name, ...location })),
    )
    .onConflictDoNothing();

  for (const demo of demoEvents) {
    const [existing] = await db
      .select({ id: events.id })
      .from(events)
      .where(eq(events.slug, demo.slug));
    if (existing) {
      console.log(`Skipped ${demo.slug}: it already exists`);
      continue;
    }
    const bookingIds = await db.transaction(async (tx) => {
      const anyPublished = demo.performances.some((show) => !show.draft);
      const [event] = await tx
        .insert(events)
        .values({
          slug: demo.slug,
          title: demo.title,
          summary: demo.summary,
          body: demo.body,
          paymentNote: demo.paymentNote ?? null,
          ...demo.location,
          priceClasses: demo.priceClasses,
          allowReservations: demo.allowReservations,
          currency: "SEK",
          firstPublishedAt: anyPublished ? new Date() : null,
        })
        .returning();
      if (!event) throw new Error(`Could not create ${demo.slug}`);

      const ids: string[] = [];
      for (const show of demo.performances) {
        const [performance] = await tx
          .insert(performances)
          .values({
            eventId: event.id,
            ...show.locationOverride,
            startsAt: startsAt(show),
            timeZone: zone,
            capacity: show.capacity,
            bookingOpensAt: show.bookingOpensAt ? new Date(show.bookingOpensAt) : null,
            ...(show.draft ? {} : published),
          })
          .returning();
        if (!performance) throw new Error(`Could not create a Performance of ${demo.slug}`);

        for (const quantities of show.bookings ?? []) {
          const [name, handle] = guests[guest++ % guests.length]!;
          const lines: BookingLine[] = demo.priceClasses.flatMap((priceClass, index) => {
            const quantity = quantities[index] ?? 0;
            if (!quantity) return [];
            return [
              {
                classId: priceClass.id,
                name: priceClass.name,
                quantity,
                unitPriceMinor: priceClass.doorPriceMinor ?? priceClass.onlinePriceMinor,
              },
            ];
          });
          const booking = await issueBooking(tx, {
            performanceId: performance.id,
            bookerName: name,
            bookerEmail: `${handle}@example.com`,
            lines,
            currency: "SEK",
            deliveryLocale: "sv",
          });
          ids.push(booking.id);
        }
      }
      // Marked sent in the same transaction, so a running worker never sees them queued.
      if (ids.length) {
        await tx
          .update(ticketDeliveries)
          .set({ status: "accepted", acceptedAt: new Date() })
          .where(inArray(ticketDeliveries.bookingId, ids));
      }
      return ids;
    });
    console.log(
      `Created ${demo.slug} with ${demo.performances.length} performances and ${bookingIds.length} bookings`,
    );
  }
} finally {
  await close();
}
