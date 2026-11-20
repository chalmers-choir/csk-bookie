import { type OpenAPIHono, z } from "@hono/zod-openapi";
import { createMiddleware } from "hono/factory";
import { authorizeStaff, type ResolveStaffActor, type StaffActor } from "~/auth/staff";
import type { DoorCommands } from "./commands";
import {
  checkInTicketRoute,
  doorRoutes,
  getDoorBookingRoute,
  getDoorEventStatusRoute,
  listDoorEventsRoute,
  recordDoorPaymentRoute,
  searchDoorBookingsRoute,
  undoCheckInRoute,
} from "./contracts";
import type { DoorLookup } from "./lookup";

declare module "hono" {
  interface ContextVariableMap {
    staffActor: StaffActor;
  }
}

export interface DoorServices {
  lookup: DoorLookup;
  commands: DoorCommands;
}

const eventIdSchema = z.uuid();

export function registerDoorRoutes(
  app: OpenAPIHono,
  door?: DoorServices,
  resolveStaffActor?: ResolveStaffActor,
) {
  if (!door) {
    for (const route of doorRoutes) app.openAPIRegistry.registerPath(route);
    return;
  }

  const anyStaff = createMiddleware(async (c, next) => {
    c.header("Cache-Control", "no-store");
    const access = authorizeStaff((await resolveStaffActor?.(c.req.raw.headers)) ?? null, "staff");
    if ("status" in access) return c.json({ code: access.code }, access.status);
    c.set("staffActor", access.actor);
    await next();
  });

  /** Check the Staff Actor's role and Event scope on every request, including retries. */
  const eventAccess = createMiddleware(async (c, next) => {
    c.header("Cache-Control", "no-store");
    const staff = (await resolveStaffActor?.(c.req.raw.headers)) ?? null;
    const eventId = eventIdSchema.safeParse(c.req.param("eventId"));
    if (!staff) return c.json({ code: "STAFF_SESSION_REQUIRED" }, 401);
    if (!eventId.success) return c.json({ code: "INVALID_REQUEST" }, 400);
    const access = authorizeStaff(staff, { eventId: eventId.data });
    if ("status" in access) return c.json({ code: access.code }, access.status);
    if (!(await door.lookup.isDoorEvent(eventId.data))) {
      return c.json({ code: "EVENT_NOT_FOUND" }, 404);
    }
    c.set("staffActor", access.actor);
    await next();
  });

  app.openapi({ ...listDoorEventsRoute, middleware: [anyStaff] }, async (c) =>
    c.json(await door.lookup.listEvents(c.get("staffActor")), 200),
  );

  app.openapi({ ...getDoorEventStatusRoute, middleware: [eventAccess] }, async (c) => {
    const status = await door.lookup.getEventStatus(c.req.valid("param").eventId);
    if (!status) return c.json({ code: "EVENT_NOT_FOUND" as const }, 404);
    return c.json(status, 200);
  });

  app.openapi({ ...searchDoorBookingsRoute, middleware: [eventAccess] }, async (c) => {
    const { eventId } = c.req.valid("param");
    const { query, limit, offset, after } = c.req.valid("query");
    return c.json(await door.lookup.search(eventId, query, limit, offset, after), 200);
  });

  app.openapi({ ...getDoorBookingRoute, middleware: [eventAccess] }, async (c) => {
    const { eventId, bookingId } = c.req.valid("param");
    const booking = await door.lookup.getBooking(eventId, bookingId);
    if (!booking) return c.json({ code: "BOOKING_NOT_FOUND" as const }, 404);
    return c.json(booking, 200);
  });

  app.openapi({ ...recordDoorPaymentRoute, middleware: [eventAccess] }, async (c) => {
    const { eventId, bookingId } = c.req.valid("param");
    const result = await door.commands.recordPayment(eventId, bookingId, c.get("staffActor").id);
    if (result.status === 404) return c.json({ code: "BOOKING_NOT_FOUND" as const }, 404);
    const { status, ...body } = result;
    if (status === 409) return c.json({ ...body, code: result.code }, 409);
    return c.json({ ...body, result: result.result }, 200);
  });

  app.openapi({ ...checkInTicketRoute, middleware: [eventAccess] }, async (c) => {
    const scope = {
      eventId: c.req.valid("param").eventId,
      actorId: c.get("staffActor").id,
      idempotencyKey: c.req.valid("header")["idempotency-key"],
    };
    const { status, body } = await door.commands.checkIn(scope, c.req.valid("json"));
    switch (status) {
      case 200:
        return c.json(body, 200);
      case 404:
        return c.json(body, 404);
      case 409:
        return c.json(body, 409);
    }
  });

  app.openapi({ ...undoCheckInRoute, middleware: [eventAccess] }, async (c) => {
    const { eventId, checkInId } = c.req.valid("param");
    const scope = {
      eventId,
      actorId: c.get("staffActor").id,
      idempotencyKey: c.req.valid("header")["idempotency-key"],
    };
    const { status, body } = await door.commands.undo(scope, checkInId);
    switch (status) {
      case 200:
        return c.json(body, 200);
      case 404:
        return c.json(body, 404);
      case 409:
        return c.json(body, 409);
    }
  });
}
