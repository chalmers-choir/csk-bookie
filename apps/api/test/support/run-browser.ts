import { fileURLToPath } from "node:url";
import { createApp } from "~/app";
import { createLocalSignIn, seedLocalStaff } from "~/auth/local-staff";
import { createStaffResolver } from "~/auth/sessions";
import { createVolunteerAccess } from "~/auth/volunteer-access";
import { createPublicBooking } from "~/features/bookings/public-service";
import { createDiscounts } from "~/features/discounts/service";
import { createDoorCommands } from "~/features/door/commands";
import { createDoorLookup } from "~/features/door/lookup";
import { createOrganizerEvents } from "~/features/events/organizer-service";
import {
  findPublicConcert,
  findPublishedEvent,
  listPublicConcerts,
  listPublishedEvents,
} from "~/features/events/service";
import { createTicketDeliveries } from "~/features/ticket-delivery/staff-service";
import { createTicketDeliveryWorker } from "~/features/ticket-delivery/worker";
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
  // Mail goes nowhere: the mail service accepts every message at once, so Organizers see
  // deliveries move from Queued to Accepted.
  const deliveryWorker = createTicketDeliveryWorker(database.db, {
    send: async () => {},
    mail: { from: "CSK Bookie <bookie@example.test>", supportEmail: "help@example.test" },
    pollIntervalMs: 500,
  });
  const reserveBooking = createPublicBooking(database.db);
  const app = createApp({
    concerts: {
      list: () => listPublicConcerts(database.db),
      get: (slug) => findPublicConcert(database.db, slug),
    },
    getPublishedEvent: (slug) => findPublishedEvent(database.db, slug),
    getPublishedEvents: () => listPublishedEvents(database.db),
    async reserveBooking(...request) {
      const result = await reserveBooking(...request);
      if (result.status === 201) deliveryWorker.wake();
      return result;
    },
    discounts: createDiscounts(database.db),
    organizerEvents: createOrganizerEvents(database.db),
    ticketDeliveries: createTicketDeliveries(database.db, { onQueued: deliveryWorker.wake }),
    door: { lookup: createDoorLookup(database.db), commands: createDoorCommands(database.db) },
    resolveStaffActor: createStaffResolver(database.db),
    localSignIn: createLocalSignIn(database.db),
    volunteerAccess: createVolunteerAccess(database.db),
  });
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: app.fetch });
  deliveryWorker.start();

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
    await deliveryWorker.stop();
  }
} finally {
  await database.close();
}
