import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serveStatic } from "hono/bun";
import { fileURLToPath } from "node:url";
import { createApp } from "~/app";
import { createLocalSignIn, seedLocalStaff } from "~/auth/local-staff";
import { createStaffResolver } from "~/auth/sessions";
import { createVolunteerAccess } from "~/auth/volunteer-access";
import { createPaymentAdmin } from "~/features/payments/payment-admin";
import { createPublicBooking } from "~/features/bookings/public-service";
import { createDiscounts } from "~/features/discounts/service";
import { createDoorCommands } from "~/features/door/commands";
import { createDoorLookup } from "~/features/door/lookup";
import { createEventImages } from "~/features/event-images/service";
import { createPostgresImageStorage } from "~/features/event-images/storage";
import { createOrganizerEvents } from "~/features/events/organizer-service";
import { findPublicEvent, listPublicEvents } from "~/features/events/service";
import { createTicketDeliveries } from "~/features/ticket-delivery/staff-service";
import { createTicketDeliveryWorker } from "~/features/ticket-delivery/worker";
import { browserBookingEvents, browserEvent, insertEvent } from "./fixtures";
import { createTestDatabase } from "./test-db";

const webDirectory = fileURLToPath(new URL("../../../web/", import.meta.url));
const webBuild = await mkdtemp(join(tmpdir(), "bookie-browser-"));

try {
  const build = Bun.spawn(["bun", "run", "build", "--outDir", webBuild], {
    cwd: webDirectory,
    // A version with release notes, so the announcement journey doesn't depend on VERSION.
    env: { ...process.env, APP_VERSION: "0.1.0" },
    stdout: "inherit",
    stderr: "inherit",
  });
  if ((await build.exited) !== 0) throw new Error("Vite build failed");
  await runBrowserTests(await Bun.file(join(webBuild, "index.html")).text());
} finally {
  await rm(webBuild, { recursive: true, force: true });
}

async function runBrowserTests(template: string) {
  const database = await createTestDatabase();

  try {
    await insertEvent(database.db, { ...browserEvent, status: "published" });
    await insertEvent(database.db, {
      ...browserEvent,
      slug: "winter-concert",
      status: "published",
    });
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
      web: { template, origin: "https://tickets.example.test" },
      events: {
        list: () => listPublicEvents(database.db),
        get: (slug, origin) => findPublicEvent(database.db, { slug }, { origin }),
      },
      async reserveBooking(...request) {
        const result = await reserveBooking(...request);
        if (result.status === 201) deliveryWorker.wake();
        return result;
      },
      paymentAdmin: createPaymentAdmin(database.db),
      discounts: createDiscounts(database.db),
      organizerEvents: createOrganizerEvents(database.db),
      eventImages: createEventImages(database.db, createPostgresImageStorage(database.db)),
      ticketDeliveries: createTicketDeliveries(database.db, { onQueued: deliveryWorker.wake }),
      door: { lookup: createDoorLookup(database.db), commands: createDoorCommands(database.db) },
      resolveStaffActor: createStaffResolver(database.db),
      localSignIn: createLocalSignIn(database.db),
      volunteerAccess: createVolunteerAccess(database.db),
    });
    app.get("*", serveStatic({ root: webBuild }));
    const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: app.fetch });
    deliveryWorker.start();

    try {
      const runner = Bun.spawn(["bun", "run", "playwright", "test", ...process.argv.slice(2)], {
        cwd: webDirectory,
        env: { ...process.env, BOOKIE_E2E_ORIGIN: server.url.origin },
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
}
