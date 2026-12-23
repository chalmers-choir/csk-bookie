import type { OpenAPIHono } from "@hono/zod-openapi";
import { authorizeStaff, type ResolveStaffActor, type StaffActor } from "~/auth/staff";
import {
  correctRecipientRoute,
  getTicketDeliveryRoute,
  resendTicketsRoute,
} from "./staff-contracts";
import type { TicketDeliveries } from "./staff-service";

declare module "hono" {
  interface ContextVariableMap {
    organizer: StaffActor;
  }
}

export function registerTicketDeliveryRoutes(
  app: OpenAPIHono,
  deliveries?: TicketDeliveries,
  resolveStaffActor?: ResolveStaffActor,
) {
  if (!deliveries) {
    app.openAPIRegistry.registerPath(getTicketDeliveryRoute);
    app.openAPIRegistry.registerPath(resendTicketsRoute);
    app.openAPIRegistry.registerPath(correctRecipientRoute);
    return;
  }

  app.use("/api/staff/bookings/*", async (c, next) => {
    c.header("Cache-Control", "no-store");
    const staff = (await resolveStaffActor?.(c.req.raw.headers)) ?? null;
    const access = authorizeStaff(staff, "organizer");
    if ("status" in access) return c.json({ code: access.code }, access.status);
    c.set("organizer", access.actor);
    await next();
  });

  app.openapi(getTicketDeliveryRoute, async (c) => {
    const summary = await deliveries.get(c.req.valid("param").bookingId);
    if (!summary) return c.json({ code: "BOOKING_NOT_FOUND" as const }, 404);
    return c.json(summary, 200);
  });

  app.openapi(resendTicketsRoute, async (c) => {
    const { bookingId } = c.req.valid("param");
    const result = await deliveries.resend(bookingId, c.get("organizer").id);
    if (!result) return c.json({ code: "BOOKING_NOT_FOUND" as const }, 404);
    if (result.status === 409) return c.json({ code: "BOOKING_CANCELLED" as const }, 409);
    if (result.status === 202) return c.json(result.summary, 202);
    return c.json(result.summary, 200);
  });

  app.openapi(correctRecipientRoute, async (c) => {
    if (c.req.header("Sec-Fetch-Site") === "cross-site")
      return c.json({ code: "STAFF_ACCESS_DENIED" as const }, 403);
    const { bookingId } = c.req.valid("param");
    const correction = c.req.valid("json");
    const result = await deliveries.correctRecipient(bookingId, c.get("organizer").id, correction);
    if (!result) return c.json({ code: "BOOKING_NOT_FOUND" as const }, 404);
    if (result.status === 409) return c.json({ code: "BOOKING_CANCELLED" as const }, 409);
    return c.json(result.summary, 202);
  });
}
