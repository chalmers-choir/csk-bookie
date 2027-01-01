import { browserErrorReporter, requestLogger } from "@chalmers-choir/logging/hono";
import { browserErrorRoute } from "./browser-error-route";
import type { PublicRuntime } from "@chalmers-choir/runtime";
import { log } from "./log";
import { OpenAPIHono, createRoute, z } from "@hono/zod-openapi";
import { bodyLimit } from "hono/body-limit";
import { HTTPException } from "hono/http-exception";
import { registerHubRoutes } from "./auth/hub-routes";
import type { createHubSignIn } from "./auth/hub-sign-in";
import { registerStaffRoutes } from "./auth/routes";
import type { createLocalSignIn } from "./auth/local-staff";
import type { ResolveStaffActor } from "./auth/staff";
import type { VolunteerAccess } from "./auth/volunteer-access";
import { registerVolunteerRoutes, type SignInLimit } from "./auth/volunteer-routes";
import { registerPaymentAdmin, type createPaymentAdmin } from "./features/payments/payment-admin";
import { registerOnlineCheckoutRoutes } from "./features/payments/online-routes";
import type { createOnlineCheckout } from "./features/payments/online-checkout";
import type { BookingFinance } from "./features/payments/booking-finance";
import { registerFinanceRoutes } from "./features/payments/finance-routes";
import { type PublicLimits, registerPublicLimits } from "./public-limits";
import { registerPublicBookingRoutes } from "./features/bookings/public-routes";
import type { createPublicBooking } from "./features/bookings/public-service";
import { registerDiscountRoutes } from "./features/discounts/routes";
import type { createDiscounts } from "./features/discounts/service";
import { type DoorServices, registerDoorRoutes } from "./features/door/routes";
import { registerEventImageRoutes } from "./features/event-images/routes";
import type { EventImages } from "./features/event-images/service";
import { registerOrganizerEventRoutes } from "./features/events/organizer-routes";
import type { createOrganizerEvents } from "./features/events/organizer-service";
import { registerEventRoutes, type PublicEventReadModel } from "./features/events/routes";
import { publicPages, type PublicWeb } from "./features/public-pages/routes";
import { registerTicketDeliveryRoutes } from "./features/ticket-delivery/staff-routes";
import type { TicketDeliveries } from "./features/ticket-delivery/staff-service";
import { registerVenueRoutes } from "./features/venues/routes";
import type { Venues } from "./features/venues/service";
import type { OpsReceiver } from "./features/ops/receiver";
import { opsRoutes } from "./features/ops/routes";
import { registerWebsiteRoutes } from "./features/website/routes";
import type { WebsiteConcerts } from "./features/website/service";

export const openApiConfig = {
  openapi: "3.0.3",
  info: { title: "CSK Booking API", version: "0.1.0" },
};

// The health check every CSK app serves. version is the release the image was built from, so
// csk-infra's post-deploy check can wait for a new one. The web app reads environment to decide
// whether to announce prereleases.
const environments = ["development", "test", "staging", "production"] as const;
const healthSchema = z.object({
  status: z.enum(["ok", "unavailable"]),
  version: z.string(),
  environment: z.enum(environments).optional(),
});
const healthTimeoutMs = 3000;

async function withTimeout(work: Promise<unknown>, ms: number) {
  let timer: Timer | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`No answer within ${ms} ms`)), ms);
  });
  try {
    await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

const healthRoute = createRoute({
  method: "get",
  path: "/api/health",
  operationId: "getHealth",
  responses: {
    200: {
      description: "The API and its database answer",
      content: { "application/json": { schema: healthSchema } },
    },
    503: {
      description: "The database does not answer",
      content: { "application/json": { schema: healthSchema } },
    },
  },
});

interface AppDependencies {
  /** Rejects when the database doesn't answer. */
  checkDatabase?: () => Promise<unknown>;
  metadata?: Pick<PublicRuntime, "version"> & Partial<Pick<PublicRuntime, "environment">>;
  events?: PublicEventReadModel;
  web?: PublicWeb;
  reserveBooking: ReturnType<typeof createPublicBooking>;
  paymentAdmin?: ReturnType<typeof createPaymentAdmin>;
  onlineCheckout?: ReturnType<typeof createOnlineCheckout>;
  organizerEvents?: ReturnType<typeof createOrganizerEvents>;
  eventImages?: EventImages;
  venues?: Venues;
  ticketDeliveries?: TicketDeliveries;
  discounts?: ReturnType<typeof createDiscounts>;
  door?: DoorServices;
  resolveStaffActor?: ResolveStaffActor;
  localSignIn?: ReturnType<typeof createLocalSignIn>;
  volunteerAccess?: VolunteerAccess;
  signInLimit?: SignInLimit;
  webProxy?: string;
  hubSignIn?: ReturnType<typeof createHubSignIn>;
  websiteConcerts?: WebsiteConcerts;
  /** Bookie's public origin, for absolute links in responses read by other apps. */
  publicOrigin?: string;
  bookingFinance?: BookingFinance;
  /** Scoped machine diagnostics and explicitly registered maintenance, separate from staff access. */
  ops?: OpsReceiver;
  /** Rate limits for public booking routes. Off unless given. */
  publicLimits?: PublicLimits;
}

export function createApp({
  checkDatabase = async () => {},
  metadata = { version: "dev" },
  events = { list: async () => [], get: async () => null },
  web,
  reserveBooking,
  paymentAdmin,
  onlineCheckout,
  organizerEvents,
  eventImages,
  venues,
  ticketDeliveries,
  discounts,
  door,
  resolveStaffActor,
  localSignIn,
  volunteerAccess,
  signInLimit,
  webProxy,
  hubSignIn,
  websiteConcerts,
  publicOrigin,
  bookingFinance,
  publicLimits,
  ops,
}: AppDependencies) {
  const app = new OpenAPIHono({
    defaultHook: (result, c) => {
      if (!result.success) return c.json({ code: "INVALID_REQUEST" }, 400);
    },
  });

  app.use(requestLogger(log));
  app.use("*", async (c, next) => {
    c.header("X-Content-Type-Options", "nosniff");
    c.header("Referrer-Policy", "no-referrer");
    c.header("X-Frame-Options", "DENY");
    await next();
  });
  // Public even before sign-in. The shared handler validates the exact configured origin and reads its own bounded body.
  app.openAPIRegistry.registerPath(browserErrorRoute);
  app.post(
    browserErrorRoute.getRoutingPath(),
    browserErrorReporter({ logger: log, origin: publicOrigin }),
  );

  const smallBody = bodyLimit({
    maxSize: 32 * 1024,
    onError: (c) => c.json({ code: "REQUEST_TOO_LARGE" }, 413),
  });
  app.use("/api/performances/*", smallBody);
  app.use("/api/mollie/*", smallBody);
  app.use("/api/staff/sign-in", smallBody);
  app.use("/api/staff/payments/*", smallBody);
  app.use("/api/staff/bookings/*", smallBody);
  if (publicLimits) registerPublicLimits(app, publicLimits, webProxy);

  app.onError((error, c) => {
    if (error instanceof HTTPException && error.status === 400) {
      return c.json({ code: "INVALID_REQUEST" }, 400);
    }
    log.error("request.failed", { err: error });
    return c.json({ code: "INTERNAL_ERROR" }, 500);
  });

  app.openapi(healthRoute, async (c) => {
    const { version, environment } = metadata;
    c.header("Cache-Control", "no-store");
    try {
      await withTimeout(checkDatabase(), healthTimeoutMs);
    } catch (error) {
      log.error("health.failed", { err: error });
      return c.json({ status: "unavailable" as const, version, environment }, 503);
    }
    return c.json({ status: "ok" as const, version, environment }, 200);
  });
  app.route("/api/ops", opsRoutes(ops));
  registerEventRoutes(app, events, publicOrigin);
  registerWebsiteRoutes(app, websiteConcerts, publicOrigin);
  registerPublicBookingRoutes(app, reserveBooking);
  registerOnlineCheckoutRoutes(app, onlineCheckout);
  registerPaymentAdmin(app, paymentAdmin, resolveStaffActor);
  registerFinanceRoutes(app, bookingFinance, resolveStaffActor);
  registerHubRoutes(app, hubSignIn);
  registerStaffRoutes(app, { resolveStaffActor, localSignIn });
  registerVolunteerRoutes(app, {
    volunteerAccess,
    resolveStaffActor,
    signInLimit,
    webProxy,
    secureCookie: hubSignIn?.secure,
  });
  registerOrganizerEventRoutes(app, organizerEvents, resolveStaffActor);
  registerEventImageRoutes(app, eventImages, organizerEvents, resolveStaffActor);
  registerVenueRoutes(app, venues, resolveStaffActor);
  registerTicketDeliveryRoutes(app, ticketDeliveries, resolveStaffActor);
  registerDiscountRoutes(app, discounts, resolveStaffActor);
  registerDoorRoutes(app, door, resolveStaffActor);
  if (web) app.route("/", publicPages(events, web, metadata.environment));
  return app;
}
