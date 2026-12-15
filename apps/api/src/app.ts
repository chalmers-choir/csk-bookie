import { OpenAPIHono, createRoute, z } from "@hono/zod-openapi";
import { bodyLimit } from "hono/body-limit";
import { HTTPException } from "hono/http-exception";
import { registerHubRoutes } from "./auth/hub-routes";
import type { createHubSignIn } from "./auth/hub-sign-in";
import { registerStaffRoutes } from "./auth/routes";
import type { createLocalSignIn } from "./auth/local-staff";
import type { createPreviewOrganizerSignIn } from "./auth/preview-organizer";
import type { ResolveStaffActor } from "./auth/staff";
import type { VolunteerAccess } from "./auth/volunteer-access";
import { registerVolunteerRoutes, type SignInLimit } from "./auth/volunteer-routes";
import { registerPaymentAdmin, type createPaymentAdmin } from "./features/bookings/payment-admin";
import { registerOnlineCheckoutRoutes } from "./features/bookings/online-routes";
import type { createOnlineCheckout } from "./features/bookings/online-checkout";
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
import { registerWebsiteRoutes } from "./features/website/routes";
import type { WebsiteConcerts } from "./features/website/service";

export const openApiConfig = {
  openapi: "3.0.3",
  info: { title: "CSK Booking API", version: "0.1.0" },
};

const healthRoute = createRoute({
  method: "get",
  path: "/api/health",
  operationId: "getHealth",
  responses: {
    200: {
      description: "HTTP server is running",
      content: { "application/json": { schema: z.object({ status: z.literal("ok") }) } },
    },
  },
});

interface AppDependencies {
  events?: PublicEventReadModel;
  web?: PublicWeb;
  reserveBooking: ReturnType<typeof createPublicBooking>;
  paymentAdmin?: ReturnType<typeof createPaymentAdmin>;
  onlineCheckout?: ReturnType<typeof createOnlineCheckout>;
  organizerEvents?: ReturnType<typeof createOrganizerEvents>;
  eventImages?: EventImages;
  ticketDeliveries?: TicketDeliveries;
  discounts?: ReturnType<typeof createDiscounts>;
  door?: DoorServices;
  resolveStaffActor?: ResolveStaffActor;
  localSignIn?: ReturnType<typeof createLocalSignIn>;
  volunteerAccess?: VolunteerAccess;
  previewOrganizerSignIn?: ReturnType<typeof createPreviewOrganizerSignIn>;
  signInLimit?: SignInLimit;
  hubSignIn?: ReturnType<typeof createHubSignIn>;
  websiteConcerts?: WebsiteConcerts;
  /** Bookie's public origin, for absolute links in responses read by other apps. */
  publicOrigin?: string;
}

export function createApp({
  events = { list: async () => [], get: async () => null },
  web,
  reserveBooking,
  paymentAdmin,
  onlineCheckout,
  organizerEvents,
  eventImages,
  ticketDeliveries,
  discounts,
  door,
  resolveStaffActor,
  localSignIn,
  volunteerAccess,
  previewOrganizerSignIn,
  signInLimit,
  hubSignIn,
  websiteConcerts,
  publicOrigin,
}: AppDependencies) {
  const app = new OpenAPIHono({
    defaultHook: (result, c) => {
      if (!result.success) return c.json({ code: "INVALID_REQUEST" }, 400);
    },
  });

  app.use("*", async (c, next) => {
    c.header("X-Content-Type-Options", "nosniff");
    c.header("Referrer-Policy", "no-referrer");
    c.header("X-Frame-Options", "DENY");
    await next();
  });
  const smallBody = bodyLimit({
    maxSize: 32 * 1024,
    onError: (c) => c.json({ code: "REQUEST_TOO_LARGE" }, 413),
  });
  app.use("/api/performances/*", smallBody);
  app.use("/api/mollie/*", smallBody);
  app.use("/api/staff/sign-in", smallBody);
  app.use("/api/staff/payments/*", smallBody);

  app.onError((error, c) => {
    if (error instanceof HTTPException && error.status === 400) {
      return c.json({ code: "INVALID_REQUEST" }, 400);
    }
    console.error("API request failed", error.name);
    return c.json({ code: "INTERNAL_ERROR" }, 500);
  });

  app.openapi(healthRoute, (c) => c.json({ status: "ok" }, 200));
  registerEventRoutes(app, events, publicOrigin);
  registerWebsiteRoutes(app, websiteConcerts, publicOrigin);
  registerPublicBookingRoutes(app, reserveBooking);
  registerOnlineCheckoutRoutes(app, onlineCheckout);
  registerPaymentAdmin(app, paymentAdmin, resolveStaffActor);
  registerHubRoutes(app, hubSignIn);
  registerStaffRoutes(app, { resolveStaffActor, localSignIn });
  registerVolunteerRoutes(app, {
    volunteerAccess,
    previewOrganizerSignIn,
    resolveStaffActor,
    signInLimit,
    secureCookie: hubSignIn?.secure,
  });
  registerOrganizerEventRoutes(app, organizerEvents, resolveStaffActor);
  registerEventImageRoutes(app, eventImages, organizerEvents, resolveStaffActor);
  registerTicketDeliveryRoutes(app, ticketDeliveries, resolveStaffActor);
  registerDiscountRoutes(app, discounts, resolveStaffActor);
  registerDoorRoutes(app, door, resolveStaffActor);
  if (web) app.route("/", publicPages(events, web));
  return app;
}
