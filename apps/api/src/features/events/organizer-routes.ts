import type { OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";
import { createMiddleware } from "hono/factory";
import { log } from "~/log";
import { authorizeStaff, type ResolveStaffActor } from "~/auth/staff";
import {
  createOrganizerEventRoute,
  createPerformanceRoute,
  deletePerformanceRoute,
  getOrganizerEventRoute,
  listOrganizerEventsRoute,
  performanceActionRoutes,
  previewOrganizerEventRoute,
  publishPerformancesRoute,
  updateOrganizerEventRoute,
  updatePerformanceRoute,
} from "./organizer-contracts";
import type { OrganizerEvents, PerformanceChange } from "./organizer-service";

const actionEvents = {
  publish: "performance.published",
  unpublish: "performance.unpublished",
  pause: "performance.bookings_paused",
  resume: "performance.bookings_resumed",
} as const;

function performanceResponse(c: Context, result: PerformanceChange) {
  if ("performance" in result) return c.json(result.performance, 200);
  if (result.status === 400) return c.json({ code: result.code }, 400);
  if (result.status === 404) return c.json({ code: result.code }, 404);
  return c.json({ code: result.code }, 409);
}

export function registerOrganizerEventRoutes(
  app: OpenAPIHono,
  organizerEvents?: OrganizerEvents,
  resolveStaffActor?: ResolveStaffActor,
) {
  const routes = [
    listOrganizerEventsRoute,
    getOrganizerEventRoute,
    previewOrganizerEventRoute,
    createOrganizerEventRoute,
    updateOrganizerEventRoute,
    publishPerformancesRoute,
    createPerformanceRoute,
    updatePerformanceRoute,
    deletePerformanceRoute,
    ...Object.values(performanceActionRoutes),
  ];
  if (!organizerEvents) {
    for (const route of routes) app.openAPIRegistry.registerPath(route);
    return;
  }

  const organizerOnly = createMiddleware(async (c, next) => {
    c.header("Cache-Control", "no-store");
    const staff = (await resolveStaffActor?.(c.req.raw.headers)) ?? null;
    const access = authorizeStaff(staff, "organizer");
    if ("status" in access) return c.json({ code: access.code }, access.status);
    c.set("actorId", access.actor.id);
    await next();
  });
  const organizerJson = createMiddleware(async (c, next) => {
    const contentType = c.req.header("content-type")?.split(";")[0]?.trim().toLowerCase();
    if (contentType !== "application/json") return c.json({ code: "INVALID_REQUEST" }, 400);
    await next();
  });
  const organizer = [organizerOnly];
  const organizerWrite = [organizerOnly, organizerJson];

  app.openapi({ ...listOrganizerEventsRoute, middleware: organizer }, async (c) =>
    c.json(await organizerEvents.list(), 200),
  );

  app.openapi({ ...getOrganizerEventRoute, middleware: organizer }, async (c) => {
    const event = await organizerEvents.get(c.req.valid("param").eventId);
    if (!event) return c.json({ code: "EVENT_NOT_FOUND" as const }, 404);
    return c.json(event, 200);
  });

  app.openapi({ ...previewOrganizerEventRoute, middleware: organizer }, async (c) => {
    const event = await organizerEvents.preview(c.req.valid("param").eventId);
    if (!event) return c.json({ code: "EVENT_NOT_FOUND" as const }, 404);
    return c.json(event, 200);
  });

  app.openapi({ ...createOrganizerEventRoute, middleware: organizerWrite }, async (c) => {
    const result = await organizerEvents.create(c.req.valid("json"));
    if ("event" in result) {
      log.info("event.created", { eventId: result.event.id, actorId: c.var.actorId });
      return c.json(result.event, 201);
    }
    if (result.status === 400) return c.json({ code: result.code }, 400);
    return c.json({ code: result.code }, 409);
  });

  app.openapi({ ...updateOrganizerEventRoute, middleware: organizerWrite }, async (c) => {
    const result = await organizerEvents.update(c.req.valid("param").eventId, c.req.valid("json"));
    if ("event" in result) {
      log.info("event.updated", { eventId: result.event.id, actorId: c.var.actorId });
      return c.json(result.event, 200);
    }
    if (result.status === 400) return c.json({ code: result.code }, 400);
    if (result.status === 404) return c.json({ code: result.code }, 404);
    return c.json({ code: result.code }, 409);
  });

  app.openapi({ ...publishPerformancesRoute, middleware: organizerWrite }, async (c) => {
    const result = await organizerEvents.publishPerformances(
      c.req.valid("param").eventId,
      c.req.valid("json").performanceIds,
    );
    if ("event" in result) {
      log.info("event.published", {
        eventId: result.event.id,
        actorId: c.var.actorId,
        performances: c.req.valid("json").performanceIds.length,
      });
      return c.json(result.event, 200);
    }
    if (result.code === "EVENT_NOT_FOUND") return c.json({ code: result.code }, 404);
    if (result.code === "PERFORMANCE_NOT_FOUND")
      return c.json({ code: "INVALID_REQUEST" as const }, 400);
    return c.json({ code: result.code }, 409);
  });

  app.openapi({ ...createPerformanceRoute, middleware: organizerWrite }, async (c) => {
    const result = await organizerEvents.createPerformance(
      c.req.valid("param").eventId,
      c.req.valid("json"),
    );
    if ("performance" in result) {
      log.info("performance.created", {
        performanceId: result.performance.id,
        actorId: c.var.actorId,
      });
      return c.json(result.performance, 201);
    }
    if (result.status === 400) return c.json({ code: result.code }, 400);
    return c.json({ code: result.code }, 404);
  });

  app.openapi({ ...updatePerformanceRoute, middleware: organizerWrite }, async (c) => {
    const result = await organizerEvents.updatePerformance(
      c.req.valid("param").performanceId,
      c.req.valid("json"),
    );
    if ("performance" in result)
      log.info("performance.updated", {
        performanceId: result.performance.id,
        actorId: c.var.actorId,
      });
    return performanceResponse(c, result);
  });

  app.openapi({ ...deletePerformanceRoute, middleware: organizer }, async (c) => {
    const result = await organizerEvents.deletePerformance(c.req.valid("param").performanceId);
    if ("deleted" in result) {
      log.info("performance.deleted", {
        performanceId: c.req.valid("param").performanceId,
        actorId: c.var.actorId,
      });
      return c.body(null, 204);
    }
    if (result.status === 404) return c.json({ code: result.code }, 404);
    return c.json({ code: result.code }, 409);
  });

  for (const action of ["publish", "unpublish", "pause", "resume"] as const) {
    app.openapi({ ...performanceActionRoutes[action], middleware: organizer }, async (c) => {
      const result = await organizerEvents.transition(c.req.valid("param").performanceId, action);
      if ("performance" in result)
        log.info(actionEvents[action], {
          performanceId: result.performance.id,
          actorId: c.var.actorId,
        });
      return performanceResponse(c, result);
    });
  }
}
