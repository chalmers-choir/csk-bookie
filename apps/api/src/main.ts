import { Scalar } from "@scalar/hono-api-reference";
import { createApp, openApiConfig } from "./app";
import { createHubSignIn, readHubConfig } from "./auth/hub-sign-in";
import { createLocalSignIn, localStaffEnabled } from "./auth/local-staff";
import { createStaffResolver } from "./auth/sessions";
import { createVolunteerAccess } from "./auth/volunteer-access";
import { connectDatabase } from "./db/client";
import { createPublicBooking } from "./features/bookings/public-service";
import { createDoorCommands } from "./features/door/commands";
import { createDoorLookup } from "./features/door/lookup";
import { createOrganizerEvents } from "./features/events/organizer-service";
import { findPublishedEvent } from "./features/events/service";
import { readTicketMailConfig } from "./features/ticket-delivery/config";
import { createSmtpTicketEmailSender } from "./features/ticket-delivery/mail-transport";
import { createTicketDeliveries } from "./features/ticket-delivery/staff-service";
import { createTicketDeliveryWorker } from "./features/ticket-delivery/worker";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("DATABASE_URL is required");

const enableLocalStaff = localStaffEnabled(process.env, databaseUrl);
const hubConfig = readHubConfig(process.env);
const enableStaff = enableLocalStaff || Boolean(hubConfig);
const mailConfig = readTicketMailConfig(process.env);
const { db, close } = connectDatabase(databaseUrl);

const deliveryWorker = mailConfig
  ? createTicketDeliveryWorker(db, {
      send: createSmtpTicketEmailSender(mailConfig.smtpUrl),
      mail: mailConfig,
    })
  : null;
const wakeDeliveryWorker = () => deliveryWorker?.wake();
const reserveBooking = createPublicBooking(db);

const app = createApp({
  getPublishedEvent: (slug) => findPublishedEvent(db, slug),
  async reserveBooking(...request) {
    const result = await reserveBooking(...request);
    if (result.status === 201) wakeDeliveryWorker();
    return result;
  },
  organizerEvents: createOrganizerEvents(db),
  ticketDeliveries: createTicketDeliveries(db, { onQueued: wakeDeliveryWorker }),
  door: { lookup: createDoorLookup(db), commands: createDoorCommands(db) },
  hubSignIn: hubConfig ? createHubSignIn(db, hubConfig) : undefined,
  resolveStaffActor: enableStaff ? createStaffResolver(db) : undefined,
  localSignIn: enableLocalStaff ? createLocalSignIn(db) : undefined,
  volunteerAccess: enableStaff ? createVolunteerAccess(db) : undefined,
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
if (deliveryWorker) {
  deliveryWorker.start();
} else {
  console.warn("SMTP_URL is not set. Ticket deliveries stay queued until mail is configured.");
}

async function shutdown() {
  await server.stop();
  await deliveryWorker?.stop();
  await close();
}

process.once("SIGTERM", shutdown);
process.once("SIGINT", shutdown);
