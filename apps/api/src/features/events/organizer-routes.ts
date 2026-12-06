import type { OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";
import { createMiddleware } from "hono/factory";
import { authorizeStaff, type ResolveStaffActor } from "~/auth/staff";
import {
  createOrganizerEventRoute,
  getOrganizerEventRoute,
  listOrganizerEventsRoute,
  organizerEventActionRoutes,
  previewOrganizerEventRoute,
  publishPerformancesRoute,
  updateOrganizerEventRoute,
} from "./organizer-contracts";
import type { createOrganizerEvents } from "./organizer-service";

type OrganizerEvents = ReturnType<typeof createOrganizerEvents>;
type EventUpdate = Awaited<ReturnType<OrganizerEvents["update"]>>;

function eventUpdateResponse(c: Context, result: EventUpdate) {
  if ("event" in result) return c.json(result.event, 200);
  if (result.status === 400) return c.json({ code: result.code }, 400);
  if (result.status === 404) return c.json({ code: result.code }, 404);
  return c.json({ code: result.code }, 409);
}

export function registerOrganizerEventRoutes(
  app: OpenAPIHono,
  organizerEvents?: OrganizerEvents,
  resolveStaffActor?: ResolveStaffActor,
) {
  if (!organizerEvents) {
    for (const route of [
      listOrganizerEventsRoute,
      getOrganizerEventRoute,
      previewOrganizerEventRoute,
      createOrganizerEventRoute,
      updateOrganizerEventRoute,
      publishPerformancesRoute,
      ...Object.values(organizerEventActionRoutes),
    ]) {
      app.openAPIRegistry.registerPath(route);
    }
    return;
  }

  const organizerOnly = createMiddleware(async (c, next) => {
    c.header("Cache-Control", "no-store");
    const staff = (await resolveStaffActor?.(c.req.raw.headers)) ?? null;
    const access = authorizeStaff(staff, "organizer");
    if ("status" in access) return c.json({ code: access.code }, access.status);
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
    if (!event) return c.json({ code: "EVENT_NOT_FOUND" }, 404);
    return c.json(event, 200);
  });

  app.openapi({ ...previewOrganizerEventRoute, middleware: organizer }, async (c) => {
    const event = await organizerEvents.preview(c.req.valid("param").eventId);
    if (!event) return c.json({ code: "EVENT_NOT_FOUND" }, 404);
    return c.json(event, 200);
  });

  app.openapi({ ...createOrganizerEventRoute, middleware: organizerWrite }, async (c) => {
    const result = await organizerEvents.create(c.req.valid("json"));
    if ("event" in result) return c.json(result.event, 201);
    if (result.status === 400) return c.json({ code: result.code }, 400);
    if (result.status === 404) return c.json({ code: result.code }, 404);
    return c.json({ code: result.code }, 409);
  });

  app.openapi({ ...updateOrganizerEventRoute, middleware: organizerWrite }, async (c) => {
    const { eventId } = c.req.valid("param");
    return eventUpdateResponse(c, await organizerEvents.update(eventId, c.req.valid("json")));
  });

  app.openapi({ ...publishPerformancesRoute, middleware: organizerWrite }, async (c) => {
    const result = await organizerEvents.publishPerformances(
      c.req.valid("param").concertId,
      c.req.valid("json").performanceIds,
    );
    if ("performances" in result) return c.json(result.performances, 200);
    if (result.status === 404) return c.json({ code: result.code }, 404);
    return c.json({ code: result.code }, 409);
  });

  for (const action of ["publish", "unpublish", "pause", "resume"] as const) {
    app.openapi({ ...organizerEventActionRoutes[action], middleware: organizer }, async (c) => {
      const { eventId } = c.req.valid("param");
      return eventUpdateResponse(c, await organizerEvents.transition(eventId, action));
    });
  }
}
