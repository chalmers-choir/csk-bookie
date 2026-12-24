import type { OpenAPIHono } from "@hono/zod-openapi";
import { createMiddleware } from "hono/factory";
import { authorizeStaff, type ResolveStaffActor } from "~/auth/staff";
import { log } from "~/log";
import { createVenueRoute, deleteVenueRoute, listVenuesRoute, updateVenueRoute } from "./contracts";
import type { Venues } from "./service";

export function registerVenueRoutes(
  app: OpenAPIHono,
  venues?: Venues,
  resolveStaffActor?: ResolveStaffActor,
) {
  if (!venues) {
    for (const route of [listVenuesRoute, createVenueRoute, updateVenueRoute, deleteVenueRoute]) {
      app.openAPIRegistry.registerPath(route);
    }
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
  const jsonOnly = createMiddleware(async (c, next) => {
    const contentType = c.req.header("content-type")?.split(";")[0]?.trim().toLowerCase();
    if (contentType !== "application/json") return c.json({ code: "INVALID_REQUEST" }, 400);
    await next();
  });
  const read = [organizerOnly];
  const write = [organizerOnly, jsonOnly];

  app.openapi({ ...listVenuesRoute, middleware: read }, async (c) =>
    c.json(await venues.list(), 200),
  );

  app.openapi({ ...createVenueRoute, middleware: write }, async (c) => {
    const result = await venues.create(c.req.valid("json"));
    if (!("venue" in result)) return c.json({ code: result.code }, 409);
    log.info("venue.created", { venueId: result.venue.id, actorId: c.var.actorId });
    return c.json(result.venue, 201);
  });

  app.openapi({ ...updateVenueRoute, middleware: write }, async (c) => {
    const result = await venues.update(c.req.valid("param").venueId, c.req.valid("json"));
    if ("venue" in result) {
      log.info("venue.updated", { venueId: result.venue.id, actorId: c.var.actorId });
      return c.json(result.venue, 200);
    }
    if (result.status === 404) return c.json({ code: result.code }, 404);
    return c.json({ code: result.code }, 409);
  });

  app.openapi({ ...deleteVenueRoute, middleware: read }, async (c) => {
    const { venueId } = c.req.valid("param");
    const result = await venues.remove(venueId);
    if (!("deleted" in result)) return c.json({ code: result.code }, 404);
    log.info("venue.deleted", { venueId, actorId: c.var.actorId });
    return c.body(null, 204);
  });
}
