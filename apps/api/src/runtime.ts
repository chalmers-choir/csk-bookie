import { Scalar } from "@scalar/hono-api-reference";
import { createApp, openApiConfig } from "./app";
import { createHubSignIn, readHubConfig } from "./auth/hub-sign-in";
import { createLocalSignIn, localStaffEnabled } from "./auth/local-staff";
import { createPreviewOrganizerSignIn } from "./auth/preview-organizer";
import { createStaffResolver } from "./auth/sessions";
import { createVolunteerAccess } from "./auth/volunteer-access";
import { connectDatabase } from "./db/client";
import { createMollieProvider, readMollieTestConfig } from "./features/bookings/mollie";
import { createOnlineCheckout, offersTestCheckout } from "./features/bookings/online-checkout";
import { createPublicBooking } from "./features/bookings/public-service";
import { createDiscounts } from "./features/discounts/service";
import { createDoorCommands } from "./features/door/commands";
import { createDoorLookup } from "./features/door/lookup";
import { createOrganizerEvents } from "./features/events/organizer-service";
import {
  findPublicConcert,
  findPublishedEvent,
  listPublicConcerts,
  listPublishedEvents,
} from "./features/events/service";
import { readTicketMailConfig } from "./features/ticket-delivery/config";
import { createSmtpTicketEmailSender } from "./features/ticket-delivery/mail-transport";
import { createTicketDeliveries } from "./features/ticket-delivery/staff-service";
import { createTicketDeliveryWorker } from "./features/ticket-delivery/worker";

export function createRuntime(
  env: NodeJS.ProcessEnv,
  {
    enableTicketDelivery = false,
    scheduleTicketDelivery,
  }: {
    enableTicketDelivery?: boolean;
    scheduleTicketDelivery?: (task: Promise<unknown>) => void;
  } = {},
) {
  const databaseUrl = env.DATABASE_URL;
  if (!databaseUrl) throw new Error("DATABASE_URL is required");

  const enableLocalStaff = localStaffEnabled(env, databaseUrl);
  const hubConfig = readHubConfig(env);
  const isPreview = env.VERCEL_ENV === "preview";
  const enableStaff = enableLocalStaff || Boolean(hubConfig) || isPreview;
  const mailConfig = enableTicketDelivery ? readTicketMailConfig(env) : undefined;
  const mollie = readMollieTestConfig(env);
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

  const app = createApp({
    concerts: {
      list: () => listPublicConcerts(db),
      async get(slug) {
        const concert = await findPublicConcert(db, slug);
        if (!concert || !mollie) return concert;
        return {
          ...concert,
          performances: concert.performances.map((show) =>
            offersTestCheckout(show) ? { ...show, mollieTestCheckout: true } : show,
          ),
        };
      },
    },
    getPublishedEvents: () => listPublishedEvents(db),
    async getPublishedEvent(slug) {
      const event = await findPublishedEvent(db, slug);
      return event && mollie && offersTestCheckout(event)
        ? { ...event, mollieTestCheckout: true }
        : event;
    },
    onlineCheckout: mollie
      ? createOnlineCheckout(db, {
          ...mollie,
          provider: createMollieProvider(mollie.apiKey),
          onConfirmed: wakeDeliveryWorker,
        })
      : undefined,
    async reserveBooking(...request) {
      const result = await reserveBooking(...request);
      if (result.status === 201) wakeDeliveryWorker();
      return result;
    },
    discounts: createDiscounts(db),
    organizerEvents: createOrganizerEvents(db),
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
