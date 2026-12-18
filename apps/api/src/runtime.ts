import { createPaymentAdmin } from "./features/bookings/payment-admin";
import { Scalar } from "@scalar/hono-api-reference";
import { createApp, openApiConfig } from "./app";
import { createHubMachineToken } from "./auth/hub-machine-token";
import { createHubSignIn, readHubConfig } from "./auth/hub-sign-in";
import { createLocalSignIn, localStaffEnabled } from "./auth/local-staff";
import { createPreviewOrganizerSignIn } from "./auth/preview-organizer";
import { createStaffResolver } from "./auth/sessions";
import { createVolunteerAccess } from "./auth/volunteer-access";
import { connectDatabase } from "./db/client";
import { createMollieProvider, readMollieConfig } from "./features/bookings/mollie";
import { createOnlineCheckout } from "./features/bookings/online-checkout";
import { createPublicBooking } from "./features/bookings/public-service";
import { createDiscounts } from "./features/discounts/service";
import { createDoorCommands } from "./features/door/commands";
import { createDoorLookup } from "./features/door/lookup";
import { createEventImages } from "./features/event-images/service";
import { createPostgresImageStorage } from "./features/event-images/storage";
import { createOrganizerEvents } from "./features/events/organizer-service";
import { findPublicEvent, listPublicEvents } from "./features/events/service";
import { readBookieOrigin } from "./features/public-pages/config";
import type { PublicWeb } from "./features/public-pages/routes";
import { readTicketMailConfig } from "./features/ticket-delivery/config";
import { createSmtpTicketEmailSender } from "./features/ticket-delivery/mail-transport";
import { createTicketDeliveries } from "./features/ticket-delivery/staff-service";
import { createTicketDeliveryWorker } from "./features/ticket-delivery/worker";
import { createWebsiteConcerts } from "./features/website/service";
import {
  createWebsiteRevalidation,
  readWebsiteConfig,
  websiteRevalidateScope,
} from "./features/website/revalidation";

export function createRuntime(
  env: NodeJS.ProcessEnv,
  {
    enableTicketDelivery = false,
    scheduleTicketDelivery,
    scheduleBackgroundTask,
    web,
  }: {
    enableTicketDelivery?: boolean;
    web?: PublicWeb;
    scheduleTicketDelivery?: (task: Promise<unknown>) => void;
    /** Keeps work after a response alive, such as Vercel's `waitUntil`. */
    scheduleBackgroundTask?: (task: Promise<unknown>) => void;
  } = {},
) {
  const databaseUrl = env.DATABASE_URL;
  if (!databaseUrl) throw new Error("DATABASE_URL is required");

  const enableLocalStaff = localStaffEnabled(env, databaseUrl);
  const hubConfig = readHubConfig(env);
  const isPreview = env.VERCEL_ENV === "preview";
  const enableStaff = enableLocalStaff || Boolean(hubConfig) || isPreview;
  const mailConfig = enableTicketDelivery ? readTicketMailConfig(env) : undefined;
  const mollie = readMollieConfig(env);
  const website = readWebsiteConfig(env, hubConfig);
  const { db, close } = connectDatabase(databaseUrl);

  const deliveryWorker = mailConfig
    ? createTicketDeliveryWorker(db, {
        send: createSmtpTicketEmailSender(mailConfig),
        mail: mailConfig,
      })
    : null;
  const wakeDeliveryWorker = () => {
    if (!deliveryWorker) return;
    if (scheduleTicketDelivery) {
      scheduleTicketDelivery(deliveryWorker.runDue());
    } else {
      deliveryWorker.wake();
    }
  };
  const reserveBooking = createPublicBooking(db);
  const revalidation = website
    ? createWebsiteRevalidation(website, {
        token: createHubMachineToken(website.hub, {
          scope: websiteRevalidateScope,
          resource: website.resource,
        }),
        schedule: scheduleBackgroundTask,
      })
    : undefined;
  const onWebsiteChange = revalidation?.notify;
  const organizerEvents = createOrganizerEvents(db, { onWebsiteChange });

  const onlineCheckout = mollie?.liveKey
    ? createOnlineCheckout(db, {
        ...mollie,
        provider: createMollieProvider(mollie.liveKey),
        onConfirmed: wakeDeliveryWorker,
      })
    : undefined;
  const app = createApp({
    web,
    events: {
      list: () => listPublicEvents(db),
      async get(slug, origin) {
        return findPublicEvent(db, { slug }, { origin, live: !!onlineCheckout });
      },
    },
    onlineCheckout,
    paymentAdmin: createPaymentAdmin(
      db,
      onlineCheckout,
      mollie?.testKey ? { ...mollie, provider: createMollieProvider(mollie.testKey) } : undefined,
    ),
    async reserveBooking(...request) {
      const result = await reserveBooking(...request);
      if (result.status === 201) wakeDeliveryWorker();
      return result;
    },
    discounts: createDiscounts(db),
    organizerEvents,
    eventImages: createEventImages(db, createPostgresImageStorage(db), { onWebsiteChange }),
    websiteConcerts: createWebsiteConcerts(db),
    publicOrigin: readBookieOrigin(env),
    ticketDeliveries: createTicketDeliveries(db, { onQueued: wakeDeliveryWorker }),
    door: { lookup: createDoorLookup(db), commands: createDoorCommands(db) },
    hubSignIn: hubConfig ? createHubSignIn(db, hubConfig) : undefined,
    resolveStaffActor: enableStaff
      ? createStaffResolver(db, { allowPreviewOrganizer: isPreview })
      : undefined,
    localSignIn: enableLocalStaff ? createLocalSignIn(db) : undefined,
    volunteerAccess: enableStaff ? createVolunteerAccess(db) : undefined,
    previewOrganizerSignIn: isPreview ? createPreviewOrganizerSignIn(db) : undefined,
  });

  if (env.NODE_ENV !== "production") {
    app.route(
      "/api/docs",
      Scalar.serve({
        document: () => app.getOpenAPIDocument(openApiConfig),
        pageTitle: openApiConfig.info.title,
      }),
    );
  }
  return { app, close, deliveryWorker };
}
