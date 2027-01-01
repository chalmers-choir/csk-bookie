import { memoryStorage } from "@chalmers-choir/storage";
import { mkdtemp, rm } from "node:fs/promises";
import { availableParallelism, tmpdir } from "node:os";
import { join } from "node:path";
import { serveStatic } from "@hono/bun";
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
import { eventFiles } from "~/features/event-images/storage";
import { createOrganizerEvents } from "~/features/events/organizer-service";
import { findPublicEvent, listPublicEvents } from "~/features/events/service";
import { createTicketDeliveries } from "~/features/ticket-delivery/staff-service";
import { createTicketDeliveryWorker } from "~/features/ticket-delivery/worker";
import { createVenues } from "~/features/venues/service";
import { browserBookingEvents, browserEvent, insertEvent } from "./fixtures";
import { createTestDatabase } from "./test-db";

const webDirectory = fileURLToPath(new URL("../../../web/", import.meta.url));
const webBuild = await mkdtemp(join(tmpdir(), "bookie-browser-"));

/**
 * How many tests run at once. Every Playwright worker gets a database and a server of its own, so
 * tests never see each other's Events and Bookings.
 */
const workers = Math.min(4, availableParallelism());

try {
  const build = Bun.spawn(["bun", "run", "build", "--outDir", webBuild], {
    cwd: webDirectory,
    // A version with release notes, so the announcement journey doesn't depend on VERSION.
    env: { ...process.env, APP_VERSION: "0.1.0" },
    stdout: "inherit",
    stderr: "inherit",
  });
  if ((await build.exited) !== 0) throw new Error("Vite build failed");
  const template = await Bun.file(join(webBuild, "index.html")).text();

  const sites: Site[] = [];
  try {
    for (let index = 0; index < workers; index++) sites.push(await startSite(template));
    process.exitCode = await runPlaywright(sites.map((site) => site.origin));
  } finally {
    await Promise.all(sites.map((site) => site.stop()));
  }
} finally {
  await rm(webBuild, { recursive: true, force: true });
}

type Site = { origin: string; stop(): Promise<void> };

/** Bookie on a database of its own with the browser fixtures. */
async function startSite(template: string): Promise<Site> {
  const database = await createTestDatabase();
  let server: ReturnType<typeof Bun.serve> | undefined;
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
      mail: { supportEmail: "help@example.test" },
      pollIntervalMs: 500,
    });
    const reserveBooking = createPublicBooking(database.db);
    // Allocate the loopback port before configuring the same-origin browser reporter.
    let app: ReturnType<typeof createApp>;
    const listener = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: (request) => app.fetch(request),
    });
    server = listener;
    app = createApp({
      publicOrigin: listener.url.origin,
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
      eventImages: createEventImages(database.db, eventFiles(database.db, memoryStorage())),
      venues: createVenues(database.db),
      ticketDeliveries: createTicketDeliveries(database.db, { onQueued: deliveryWorker.wake }),
      door: { lookup: createDoorLookup(database.db), commands: createDoorCommands(database.db) },
      resolveStaffActor: createStaffResolver(database.db),
      localSignIn: createLocalSignIn(database.db),
      volunteerAccess: createVolunteerAccess(database.db),
    });
    app.get("*", serveStatic({ root: webBuild }));

    deliveryWorker.start();

    return {
      origin: listener.url.origin,
      async stop() {
        try {
          await listener.stop(true);
          await deliveryWorker.stop();
        } finally {
          await database.close();
        }
      },
    };
  } catch (error) {
    await server?.stop(true);
    await database.close();
    throw error;
  }
}

async function runPlaywright(origins: string[]) {
  const runner = Bun.spawn(["bun", "run", "playwright", "test", ...process.argv.slice(2)], {
    cwd: webDirectory,
    env: { ...process.env, BOOKIE_E2E_ORIGINS: JSON.stringify(origins) },
    stdin: "inherit",
    stdout: "inherit",
    stderr: "inherit",
  });
  const interrupt = () => runner.kill("SIGINT");
  const terminate = () => runner.kill("SIGTERM");
  process.once("SIGINT", interrupt);
  process.once("SIGTERM", terminate);
  try {
    return await runner.exited;
  } finally {
    process.off("SIGINT", interrupt);
    process.off("SIGTERM", terminate);
  }
}
