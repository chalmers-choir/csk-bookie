import { localStaffEnabled, requireLocalDatabase, seedLocalStaff } from "~/auth/local-staff";
import { connectDatabase } from "~/db/client";
import { events } from "~/features/events/tables";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("DATABASE_URL is required");

requireLocalDatabase(databaseUrl);

const { db, close } = connectDatabase(databaseUrl);

try {
  await db
    .insert(events)
    .values({
      slug: "winter-concert",
      title: "CSK Winter Concert",
      description: "An evening of choral music with Chalmers Sångkör.",
      venue: "Gothenburg, Sweden",
      startsAt: new Date("2027-12-04T18:00:00Z"),
      timeZone: "Europe/Stockholm",
      capacity: 120,
      status: "published",
      firstPublishedAt: new Date(),
      bookingOpensAt: new Date("2027-11-01T08:00:00Z"),
      bookingClosesAt: new Date("2027-12-04T16:00:00Z"),
      priceClasses: [
        {
          id: crypto.randomUUID(),
          name: "Ordinary",
          onlinePriceMinor: 15000,
          doorPriceMinor: null,
        },
      ],
      currency: "SEK",
    })
    .onConflictDoNothing({ target: events.slug });
  if (localStaffEnabled(process.env, databaseUrl)) await seedLocalStaff(db);
} finally {
  await close();
}
