import { connectDatabase } from "../src/db/client";
import { events } from "../src/features/events/tables";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("DATABASE_URL is required");

const target = new URL(databaseUrl);
if (
  !["127.0.0.1", "localhost"].includes(target.hostname) ||
  target.username !== "csk_bookie" ||
  target.pathname !== "/csk_bookie"
) {
  throw new Error("Development seed requires the local csk_bookie development database");
}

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
      bookingOpensAt: new Date("2027-11-01T08:00:00Z"),
      bookingClosesAt: new Date("2027-12-04T16:00:00Z"),
      doorPriceMinor: 15000,
      currency: "SEK",
    })
    .onConflictDoNothing({ target: events.slug });
} finally {
  await close();
}
