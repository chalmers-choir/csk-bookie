import { eq } from "drizzle-orm";
import { insertEventWithPerformance } from "~/features/events/performance";
import { events } from "~/features/events/tables";
import { localStaffEnabled, requireLocalDatabase, seedLocalStaff } from "~/auth/local-staff";
import { connectDatabase } from "~/db/client";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("DATABASE_URL is required");

requireLocalDatabase(databaseUrl);

const { db, close } = connectDatabase(databaseUrl);

try {
  const [existing] = await db
    .select({ id: events.id })
    .from(events)
    .where(eq(events.slug, "winter-concert"));
  if (!existing) {
    await insertEventWithPerformance(db, {
      slug: "winter-concert",
      title: "CSK Winter Concert",
      summary: "An evening of choral music with Chalmers Sångkör.",
      body: "The choir sings winter songs from Sweden and beyond.",
      venue: "Vasaaulan",
      address: "Hörsalsvägen 1, Göteborg",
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
    });
  }
  if (localStaffEnabled(process.env, databaseUrl)) await seedLocalStaff(db);
} finally {
  await close();
}
