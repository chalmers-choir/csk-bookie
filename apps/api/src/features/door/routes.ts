import { type OpenAPIHono, z } from "@hono/zod-openapi";
import { createMiddleware } from "hono/factory";
import { authorizeStaff, type ResolveStaffActor, type StaffActor } from "~/auth/staff";
import { type AdmissionList, admissionListRoute } from "./admission-list";
import type { DoorCommands } from "./commands";
import {
  checkInTicketRoute,
  doorRoutes,
  getDoorBookingRoute,
  getDoorPerformanceStatusRoute,
  listDoorPerformancesRoute,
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
  admissionList?: AdmissionList;
}

const performanceIdSchema = z.uuid();

export function registerDoorRoutes(
  app: OpenAPIHono,
  door?: DoorServices,
  resolveStaffActor?: ResolveStaffActor,
) {
  if (!door) {
    for (const route of doorRoutes) app.openAPIRegistry.registerPath(route);
    app.openAPIRegistry.registerPath(admissionListRoute);
    return;
  }

  const anyStaff = createMiddleware(async (c, next) => {
    c.header("Cache-Control", "no-store");
    const access = authorizeStaff((await resolveStaffActor?.(c.req.raw.headers)) ?? null, "staff");
    if ("status" in access) return c.json({ code: access.code }, access.status);
    c.set("staffActor", access.actor);
    await next();
  });

  /** Check the Staff Actor's role and Performance scope on every request, including retries. */
  const performanceAccess = createMiddleware(async (c, next) => {
    c.header("Cache-Control", "no-store");
    const staff = (await resolveStaffActor?.(c.req.raw.headers)) ?? null;
    const performanceId = performanceIdSchema.safeParse(c.req.param("performanceId"));
    if (!staff) return c.json({ code: "STAFF_SESSION_REQUIRED" }, 401);
    if (!performanceId.success) return c.json({ code: "INVALID_REQUEST" }, 400);
    const access = authorizeStaff(staff, { performanceId: performanceId.data });
    if ("status" in access) return c.json({ code: access.code }, access.status);
    if (!(await door.lookup.isDoorPerformance(performanceId.data))) {
      return c.json({ code: "PERFORMANCE_NOT_FOUND" }, 404);
    }
    c.set("staffActor", access.actor);
    await next();
  });

  app.openapi(admissionListRoute, async (c) => {
    c.header("Cache-Control", "no-store");
    const access = authorizeStaff(
      (await resolveStaffActor?.(c.req.raw.headers)) ?? null,
      "organizer",
    );
    if ("status" in access) return c.body(null, access.status);
    const performanceId = performanceIdSchema.safeParse(c.req.param("performanceId"));
    if (!performanceId.success) return c.body(null, 400);
    const csv = await door.admissionList?.(performanceId.data, access.actor.id);
    if (csv === null || csv === undefined) return c.body(null, 404);
    c.header("Content-Type", "text/csv; charset=utf-8");
    c.header("Content-Disposition", 'attachment; filename="admission-list.csv"');
    return c.body(csv, 200);
  });

  app.openapi({ ...listDoorPerformancesRoute, middleware: [anyStaff] }, async (c) =>
    c.json(await door.lookup.listPerformances(c.get("staffActor")), 200),
  );

  app.openapi({ ...getDoorPerformanceStatusRoute, middleware: [performanceAccess] }, async (c) => {
    const status = await door.lookup.getPerformanceStatus(c.req.valid("param").performanceId);
    if (!status) return c.json({ code: "PERFORMANCE_NOT_FOUND" as const }, 404);
    return c.json(status, 200);
  });

  app.openapi({ ...searchDoorBookingsRoute, middleware: [performanceAccess] }, async (c) => {
    const { performanceId } = c.req.valid("param");
    const { query, limit, offset, after } = c.req.valid("query");
    return c.json(await door.lookup.search(performanceId, query, limit, offset, after), 200);
  });

  app.openapi({ ...getDoorBookingRoute, middleware: [performanceAccess] }, async (c) => {
    const { performanceId, bookingId } = c.req.valid("param");
    const booking = await door.lookup.getBooking(performanceId, bookingId);
    if (!booking) return c.json({ code: "BOOKING_NOT_FOUND" as const }, 404);
    return c.json(booking, 200);
  });

  app.openapi({ ...recordDoorPaymentRoute, middleware: [performanceAccess] }, async (c) => {
    const { performanceId, bookingId } = c.req.valid("param");
    const result = await door.commands.recordPayment(
      performanceId,
      bookingId,
      c.get("staffActor").id,
    );
    if (result.status === 404) return c.json({ code: "BOOKING_NOT_FOUND" as const }, 404);
    const { status, ...body } = result;
    if (status === 409) return c.json({ ...body, code: result.code }, 409);
    return c.json({ ...body, result: result.result }, 200);
  });

  app.openapi({ ...checkInTicketRoute, middleware: [performanceAccess] }, async (c) => {
    const scope = {
      performanceId: c.req.valid("param").performanceId,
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

  app.openapi({ ...undoCheckInRoute, middleware: [performanceAccess] }, async (c) => {
    const { performanceId, checkInId } = c.req.valid("param");
    const scope = {
      performanceId,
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
