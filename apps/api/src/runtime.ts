import { applicationStorage } from "@chalmers-choir/storage";
import { sql } from "drizzle-orm";
import { createPaymentAdmin } from "./features/payments/payment-admin";
import { Scalar } from "@scalar/hono-api-reference";
import { createApp, openApiConfig } from "./app";
import { createHubMachineToken } from "./auth/hub-machine-token";
import { createHubSignIn, readBookieAuth } from "./auth/hub-sign-in";
import { createLocalSignIn, localStaffEnabled } from "./auth/local-staff";
import { createStaffResolver, staffSessionStore } from "./auth/sessions";
import { createVolunteerAccess } from "./auth/volunteer-access";
import { connectDatabase } from "./db/client";
import { createFeatureChecks } from "./feature-checks";
import { featureReport } from "./features-report";
import { createMollieProvider, readMollieConfig } from "./features/payments/mollie";
import { createOnlineCheckout } from "./features/payments/online-checkout";
import { createPublicBooking } from "./features/bookings/public-service";
import { createDiscounts } from "./features/discounts/service";
import { createDoorCommands } from "./features/door/commands";
import { createDoorLookup } from "./features/door/lookup";
import { createAdmissionList } from "./features/door/admission-list";
import { createRetention, readRetentionPolicy } from "./features/bookings/retention";
import { createBookingFinance } from "./features/payments/booking-finance";
import { createPaymentReconciliation } from "./features/payments/reconciliation";
import { createMaintenance, deliveryBacklogJob } from "./maintenance";
import { defaultPublicLimits } from "./public-limits";
import { createEventImages } from "./features/event-images/service";
import { eventFiles } from "./features/event-images/storage";
import { log } from "./log";
import { createOrganizerEvents } from "./features/events/organizer-service";
import { findPublicEvent, listPublicEvents } from "./features/events/service";
import { readBookieOrigin } from "./features/public-pages/config";
import type { PublicWeb } from "./features/public-pages/routes";
import { readTicketMailConfig } from "./features/ticket-delivery/config";
import { createSmtpTicketEmailSender } from "./features/ticket-delivery/mail-transport";
import { createTicketDeliveries } from "./features/ticket-delivery/staff-service";
import { createTicketDeliveryWorker } from "./features/ticket-delivery/worker";
import { createVenues } from "./features/venues/service";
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
    web,
  }: {
    enableTicketDelivery?: boolean;
    web?: PublicWeb;
  } = {},
) {
  const databaseUrl = env.DATABASE_URL;
  if (!databaseUrl) throw new Error("DATABASE_URL is required");

  const enableLocalStaff = localStaffEnabled(env, databaseUrl);
  const auth = readBookieAuth(env);
  const enableStaff = enableLocalStaff || Boolean(auth.config);
  const mailConfig = enableTicketDelivery ? readTicketMailConfig(env) : undefined;
  const mollie = readMollieConfig(env);
  const website = readWebsiteConfig(env, auth.config);
  const objects = applicationStorage("csk-bookie", env, { local: "optional" });
  const { db, close } = connectDatabase(databaseUrl);
  const files = objects ? eventFiles(db, objects) : undefined;

  const deliveryWorker = mailConfig
    ? createTicketDeliveryWorker(db, {
        send: createSmtpTicketEmailSender(mailConfig),
        mail: mailConfig,
      })
    : null;
  const wakeDeliveryWorker = () => deliveryWorker?.wake();
  const reserveBooking = createPublicBooking(db);
  const revalidation = website
    ? createWebsiteRevalidation(website, {
        token: createHubMachineToken(website.hub, {
          scope: websiteRevalidateScope,
          resource: website.resource,
        }),
      })
    : undefined;
  const onWebsiteChange = revalidation?.notify;
  const organizerEvents = createOrganizerEvents(db, { onWebsiteChange });

  const liveProvider = mollie?.liveKey ? createMollieProvider(mollie.liveKey) : undefined;
  const bookingFinance = createBookingFinance(db, { provider: liveProvider });
  const onlineCheckout =
    mollie && liveProvider
      ? createOnlineCheckout(db, {
          ...mollie,
          provider: liveProvider,
          onConfirmed: wakeDeliveryWorker,
          onPaymentChanged: bookingFinance.syncPayment,
        })
      : undefined;
  const reconciliation = createPaymentReconciliation(db, {
    checkout: onlineCheckout,
    finance: bookingFinance,
  });
  const retention = createRetention(db, readRetentionPolicy(env));
  const maintenance =
    enableTicketDelivery || files || enableStaff
      ? createMaintenance([
          { name: "auth_cleanup", everyMs: 60 * 60_000, run: staffSessionStore(db).cleanup },
          ...(files
            ? [
                {
                  name: "image_cleanup",
                  everyMs: 60 * 60_000,
                  async run() {
                    const result = await files.cleanup();
                    if (result.failed) log.error("image.cleanup_failed", result);
                    return result;
                  },
                },
              ]
            : []),
          ...(enableTicketDelivery
            ? [
                ...(liveProvider
                  ? [
                      {
                        name: "payment_reconciliation",
                        everyMs: 10 * 60_000,
                        run: reconciliation.run,
                      },
                    ]
                  : []),
                deliveryBacklogJob(db),
                { name: "guest_data_retention", everyMs: 24 * 60 * 60_000, run: retention.run },
              ]
            : []),
        ])
      : null;
  const checkDatabase = () => db.execute(sql`select 1`);
  const app = createApp({
    checkDatabase,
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
    eventImages: files ? createEventImages(db, files, { onWebsiteChange }) : undefined,
    venues: createVenues(db),
    websiteConcerts: createWebsiteConcerts(db),
    publicOrigin: readBookieOrigin(env),
    ticketDeliveries: createTicketDeliveries(db, { onQueued: wakeDeliveryWorker }),
    door: {
      lookup: createDoorLookup(db),
      commands: createDoorCommands(db),
      admissionList: createAdmissionList(db),
    },
    bookingFinance,
    publicLimits: env.PUBLIC_RATE_LIMITS === "off" ? undefined : defaultPublicLimits,
    hubSignIn: auth.config ? createHubSignIn(db, auth) : undefined,
    resolveStaffActor: enableStaff ? createStaffResolver(db) : undefined,
    localSignIn: enableLocalStaff ? createLocalSignIn(db) : undefined,
    webProxy: env.BOOKIE_WEB_PROXY,
    volunteerAccess: enableStaff ? createVolunteerAccess(db) : undefined,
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
  const featureChecks = createFeatureChecks({
    database: checkDatabase,
    images: files?.check,
    origin: env.APP_ORIGIN,
    hub: auth.config,
    mail: mailConfig,
    mollie,
    website,
  });
  const features = featureReport(env, {
    web: Boolean(web),
    images: Boolean(files),
    hub: auth.status,
    website: Boolean(website),
  });
  return { app, close, deliveryWorker, maintenance, featureChecks, features };
}
