import { fileURLToPath } from "node:url";
import { createApp } from "~/app";
import { createLocalSignIn, seedLocalStaff } from "~/auth/local-staff";
import { createStaffResolver } from "~/auth/sessions";
import { createVolunteerAccess } from "~/auth/volunteer-access";
import { createPublicBooking } from "~/features/bookings/public-service";
import { createDoorCommands } from "~/features/door/commands";
import { createDoorLookup } from "~/features/door/lookup";
import { createOrganizerEvents } from "~/features/events/organizer-service";
import { findPublishedEvent } from "~/features/events/service";
import { browserBookingEvents, browserEvent, insertEvent } from "./fixtures";
import { createTestDatabase } from "./test-db";

const database = await createTestDatabase();

try {
  await insertEvent(database.db, { ...browserEvent, status: "published" });
  await insertEvent(database.db, { ...browserEvent, slug: "winter-concert", status: "published" });
  for (const event of browserBookingEvents) {
    await insertEvent(database.db, { ...event, status: "published" });
  }
  await seedLocalStaff(database.db);
  const app = createApp({
    getPublishedEvent: (slug) => findPublishedEvent(database.db, slug),
    reserveBooking: createPublicBooking(database.db),
    organizerEvents: createOrganizerEvents(database.db),
    door: { lookup: createDoorLookup(database.db), commands: createDoorCommands(database.db) },
    resolveStaffActor: createStaffResolver(database.db),
    localSignIn: createLocalSignIn(database.db),
    volunteerAccess: createVolunteerAccess(database.db),
  });
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: app.fetch });

  try {
    const runner = Bun.spawn(["bun", "run", "playwright", "test", ...process.argv.slice(2)], {
      cwd: fileURLToPath(new URL("../../../web/", import.meta.url)),
      env: { ...process.env, VITE_API_PROXY_TARGET: server.url.origin },
      stdin: "inherit",
      stdout: "inherit",
      stderr: "inherit",
    });
    const interrupt = () => runner.kill("SIGINT");
    const terminate = () => runner.kill("SIGTERM");
    process.once("SIGINT", interrupt);
    process.once("SIGTERM", terminate);
    try {
      process.exitCode = await runner.exited;
    } finally {
      process.off("SIGINT", interrupt);
      process.off("SIGTERM", terminate);
    }
  } finally {
    await server.stop(true);
  }
} finally {
  await database.close();
}
