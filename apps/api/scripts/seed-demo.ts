/**
 * Demo Events with several Performances and Bookings, for local development and Preview.
 * Safe to run again: an Event whose link already exists is left as it is.
 *
 *   DATABASE_URL=… bun scripts/seed-demo.ts
 *
 * Refuses the production database. Seeded Ticket deliveries are marked as already sent, so the
 * delivery worker never emails the example addresses.
 */
import { eq, inArray } from "drizzle-orm";
import { connectDatabase } from "~/db/client";
import { issueBooking } from "~/features/bookings/public-service";
import type { BookingLine } from "~/features/bookings/price";
import type { PriceClass } from "~/features/events/price-classes";
import { events, performances } from "~/features/events/tables";
import { ticketDeliveries } from "~/features/ticket-delivery/tables";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("DATABASE_URL is required");
const production = process.env.BOKKIE_PRODUCTION_DATABASE_URL;
if (
  production &&
  new URL(production).host === new URL(databaseUrl).host &&
  process.env.BOOKIE_ALLOW_PRODUCTION_SEED !== "yes"
) {
  throw new Error("Demo data is for development and Preview databases only");
}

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

interface DemoPerformance {
  venue: string;
  startsAt: string;
  capacity: number;
  draft?: boolean;
  bookingOpensAt?: string;
  /** Tickets per Booking, by price class index. */
  bookings?: number[][];
}

interface DemoEvent {
  slug: string;
  title: string;
  description: string;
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
    slug: "varkonsert-2027",
    title: "Vårkonsert 2027",
    description:
      "Chalmers Sångkör välkomnar våren med svensk körmusik, folkvisor och ett par överraskningar.\n\nKonserten är cirka 90 minuter med paus.",
    priceClasses: [price("Ordinarie", 150, 180), price("Student", 90, 110)],
    allowReservations: true,
    performances: [
      {
        venue: "Annedalskyrkan, Göteborg",
        startsAt: "2027-04-23T17:00:00Z",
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
        venue: "Annedalskyrkan, Göteborg",
        startsAt: "2027-04-24T13:00:00Z",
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
        venue: "Annedalskyrkan, Göteborg",
        startsAt: "2027-04-24T17:00:00Z",
        capacity: 220,
        draft: true,
      },
    ],
  },
  {
    slug: "julkonsert-2027",
    title: "Julkonsert 2027",
    description:
      "Levande ljus, julsånger och Lucia. Ta med familjen till årets julkonsert med Chalmers Sångkör.",
    priceClasses: [price("Vuxen", 200, 240), price("Barn under 12", 50)],
    allowReservations: true,
    performances: [
      {
        venue: "Vasakyrkan, Göteborg",
        startsAt: "2027-12-11T16:00:00Z",
        capacity: 320,
        bookingOpensAt: "2027-11-01T08:00:00Z",
      },
      {
        venue: "Vasakyrkan, Göteborg",
        startsAt: "2027-12-12T14:00:00Z",
        capacity: 320,
        bookingOpensAt: "2027-11-01T08:00:00Z",
      },
    ],
  },
  {
    slug: "oppen-repetition",
    title: "Öppen repetition",
    description:
      "Kom och lyssna när kören repeterar inför vårkonserten. Fri entré, begränsat antal platser.",
    priceClasses: [price("Fri entré", 0)],
    allowReservations: false,
    performances: [
      {
        venue: "Chalmers Kårhus, Göteborg",
        startsAt: "2027-03-10T17:30:00Z",
        capacity: 12,
        bookings: [[2], [3], [1], [4], [2]],
      },
    ],
  },
];

const { db, close } = connectDatabase(databaseUrl);
let guest = 0;

try {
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
          description: demo.description,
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
            venue: show.venue,
            startsAt: new Date(show.startsAt),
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
