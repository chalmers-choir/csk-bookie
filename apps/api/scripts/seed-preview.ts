import { insertEventWithPerformance } from "~/features/events/performance";
import { randomUUID } from "node:crypto";
import { issuePreviewOrganizerCode } from "~/auth/preview-organizer";
import { createVolunteerAccess } from "~/auth/volunteer-access";
import { connectDatabase } from "~/db/client";

const databaseUrl = process.env.BOOKIE_PREVIEW_DATABASE_URL;
if (!databaseUrl) {
  throw new Error(
    "Set BOOKIE_PREVIEW_DATABASE_URL to the direct connection URL for the Preview database",
  );
}

const { db, close } = connectDatabase(databaseUrl);
const slug = `preview-door-test-${randomUUID()}`;
const now = new Date();
const startsAt = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);

try {
  const result = await db.transaction(async (tx) => {
    const performance = await insertEventWithPerformance(tx, {
      slug,
      title: "Preview Door Test",
      summary: "Test event for Preview sign-in.",
      body: "A test Event for Preview sign-in.",
      venue: "Test venue",
      address: "Testgatan 1, Göteborg",
      startsAt,
      timeZone: "Europe/Stockholm",
      capacity: 10,
      status: "published",
      firstPublishedAt: now,
      bookingsPaused: true,
      priceClasses: [
        { id: crypto.randomUUID(), name: "Ordinary", onlinePriceMinor: 0, doorPriceMinor: null },
      ],
      currency: "SEK",
    });
    const access = await createVolunteerAccess(tx).issue(performance.eventId, "Preview Tester", [
      performance.id,
    ]);
    if (access.status !== 201) throw new Error(`Could not issue a sign-in code: ${access.code}`);
    const organizer = await issuePreviewOrganizerCode(tx);
    return { volunteer: access, organizer };
  });

  console.log(`Event slug: ${slug}`);
  console.log(`Volunteer sign-in code: ${result.volunteer.code}`);
  console.log(`Volunteer code expires: ${result.volunteer.grant.expiresAt}`);
  console.log(`Organizer sign-in code: ${result.organizer.code}`);
  console.log(`Organizer code expires: ${result.organizer.expiresAt.toISOString()}`);
} finally {
  await close();
}
