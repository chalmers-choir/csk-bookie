import { createCheckRunner } from "@chalmers-choir/maintenance/checks";
import { applicationRuntime } from "@chalmers-choir/runtime";
import { applicationStorage } from "@chalmers-choir/storage";
import { initializeRuntimeLogger } from "./log";
import { sql } from "drizzle-orm";
import { createPaymentAdmin } from "./features/payments/payment-admin";
import { Scalar } from "@scalar/hono-api-reference";
import { createApp, openApiConfig } from "./app";
import { createHubMachineToken } from "./auth/hub-machine-token";
import { createHubSignIn, readBookieAuth } from "./auth/hub-sign-in";
import { createLocalSignIn, localStaffEnabled } from "./auth/local-staff";
import { createStaffResolver } from "./auth/sessions";
import { staffSessionStore } from "./auth/session-store";
import { createVolunteerAccess } from "./auth/volunteer-access";
import { connectDatabase } from "./db/client";
import { createFeatureChecks, protectMailVerification } from "./feature-checks";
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
import { createOpsReceiver } from "./features/ops/receiver";
import { createOrganizerEvents } from "./features/events/organizer-service";
import { findPublicEvent, listPublicEvents } from "./features/events/service";
import { publicWebConfig } from "./features/public-pages/config";
import { readTicketMailConfig } from "./features/ticket-delivery/config";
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
    initializeLogging = false,
    webTemplate,
  }: {
    enableTicketDelivery?: boolean;
    initializeLogging?: boolean;
    webTemplate?: string;
  } = {},
) {
  const settings = applicationRuntime("csk-bookie", env);
  const web = webTemplate !== undefined ? publicWebConfig(settings.origin, webTemplate) : undefined;
  const databaseUrl = env.DATABASE_URL;
  if (!databaseUrl) throw new Error("DATABASE_URL is required");

  const enableLocalStaff = localStaffEnabled(env, databaseUrl);
  const auth = readBookieAuth(env, settings);
  const enableStaff = enableLocalStaff || Boolean(auth.config);
  const mailConfig = enableTicketDelivery ? readTicketMailConfig(env) : undefined;
  const mollie = readMollieConfig(env);
  const website = readWebsiteConfig(env, auth.config);
  const objects = applicationStorage("csk-bookie", env, { runtime: settings, local: "optional" });
  if (initializeLogging) initializeRuntimeLogger(settings.public, env);
  const { db, close } = connectDatabase(databaseUrl);
  const files = objects ? eventFiles(db, objects) : undefined;
  const sessionStore = staffSessionStore(db);

  const deliveryWorker = mailConfig
    ? createTicketDeliveryWorker(db, {
        send: async (email) => {
          await mailConfig.send(email);
        },
        mail: { supportEmail: mailConfig.supportEmail },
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
  const maintenance = enableTicketDelivery
    ? createMaintenance([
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
      ])
    : null;
  const checkDatabase = () => db.execute(sql`select 1`);
  const mailVerification = protectMailVerification(mailConfig?.verify);
  const featureChecks = createFeatureChecks({
    database: checkDatabase,
    images: files?.check,
    origin: settings.origin,
    hub: auth.config,
    verifyMail: mailVerification.verify,
    mollie,
    website,
  });
  const featureCheckRunner = createCheckRunner(featureChecks);
  const observeFeatureChecks = async () =>
    mailVerification.preserveFailureObservation(await featureCheckRunner());
  const ops = createOpsReceiver(settings, auth.config?.expectedIssuer, observeFeatureChecks, files);
  const app = createApp({
    ops,
    checkDatabase,
    metadata: {
      version: settings.public.version,
      // Preserve the omitted tier for local callers that do not set ENVIRONMENT.
      environment: env.ENVIRONMENT ? settings.public.environment : undefined,
    },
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
    publicOrigin: settings.origin,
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

  if (settings.mode !== "deployed") {
    app.route(
      "/api/docs",
      Scalar.serve({
        document: () => app.getOpenAPIDocument(openApiConfig),
        pageTitle: openApiConfig.info.title,
      }),
    );
  }
  const features = featureReport(env, {
    web: Boolean(web),
    ticketMail: Boolean(mailConfig),
    images: Boolean(files),
    hub: auth.status,
    website: Boolean(website),
  });
  return {
    app,
    settings,
    close,
    deliveryWorker,
    maintenance,
    featureChecks,
    featureCheckRunner,
    features,
    files,
    sessionStore,
  };
}
