import { Scalar } from "@scalar/hono-api-reference";
import { createApp, openApiConfig } from "./app";
import { createLocalSignIn, localStaffEnabled } from "./auth/local-staff";
import { createStaffResolver } from "./auth/sessions";
import { connectDatabase } from "./db/client";
import { createPublicBooking } from "./features/bookings/public-service";
import { createOrganizerEvents } from "./features/events/organizer-service";
import { findPublishedEvent } from "./features/events/service";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("DATABASE_URL is required");

const enableLocalStaff = localStaffEnabled(process.env, databaseUrl);
const { db, close } = connectDatabase(databaseUrl);
const app = createApp({
  getPublishedEvent: (slug) => findPublishedEvent(db, slug),
  reserveBooking: createPublicBooking(db),
  organizerEvents: createOrganizerEvents(db),
  resolveStaffActor: enableLocalStaff ? createStaffResolver(db) : undefined,
  localSignIn: enableLocalStaff ? createLocalSignIn(db) : undefined,
});

if (process.env.NODE_ENV !== "production") {
  app.route(
    "/api/docs",
    Scalar.serve({
      document: () => app.getOpenAPIDocument(openApiConfig),
      pageTitle: openApiConfig.info.title,
    }),
  );
}
const server = Bun.serve({
  hostname: process.env.API_HOST ?? "127.0.0.1",
  port: Number(process.env.API_PORT ?? 3000),
  fetch: app.fetch,
});

console.log(`API listening on ${server.url}`);

async function shutdown() {
  await server.stop();
  await close();
}

process.once("SIGTERM", shutdown);
process.once("SIGINT", shutdown);
