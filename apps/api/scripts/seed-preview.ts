import { randomUUID } from "node:crypto";
import { issuePreviewOrganizerCode } from "~/auth/preview-organizer";
import { createVolunteerAccess } from "~/auth/volunteer-access";
import { connectDatabase } from "~/db/client";
import { events } from "~/features/events/tables";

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
    const [event] = await tx
      .insert(events)
      .values({
        slug,
        title: "Preview Door Test",
        description: "Test event for Preview sign-in.",
        venue: "Test venue",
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
      })
      .returning({ id: events.id });
    if (!event) throw new Error("Could not create the Preview test event");

    const access = await createVolunteerAccess(tx).issue(event.id, "Preview Tester");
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
