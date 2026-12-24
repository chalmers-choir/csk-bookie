import type { OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { createMiddleware } from "hono/factory";
import { authorizeStaff, type ResolveStaffActor } from "~/auth/staff";
import type { OrganizerEvents } from "~/features/events/organizer-service";
import {
  describeEventImageRoute,
  getOrganizerEventImageRoute,
  getOrganizerEventPosterRoute,
  getPublicEventImageRoute,
  getPublicEventPosterRoute,
  removeEventImageRoute,
  removeEventPosterRoute,
  uploadEventImageRoute,
  uploadEventPosterRoute,
} from "./contracts";
import type { EventImages } from "./service";
import { maxImageBytes } from "./service";
import type { StoredImageFile } from "./storage";

function imageResponse(c: Context, file: StoredImageFile, cacheControl: string) {
  return c.body(file.bytes, 200, {
    "Content-Type": file.contentType,
    "Cache-Control": cacheControl,
    "X-Content-Type-Options": "nosniff",
  });
}

export function registerEventImageRoutes(
  app: OpenAPIHono,
  eventImages?: EventImages,
  organizerEvents?: OrganizerEvents,
  resolveStaffActor?: ResolveStaffActor,
) {
  const routes = [
    uploadEventImageRoute,
    describeEventImageRoute,
    removeEventImageRoute,
    getOrganizerEventImageRoute,
    getPublicEventImageRoute,
    uploadEventPosterRoute,
    removeEventPosterRoute,
    getOrganizerEventPosterRoute,
    getPublicEventPosterRoute,
  ];
  if (!eventImages || !organizerEvents) {
    for (const route of routes) app.openAPIRegistry.registerPath(route);
    return;
  }

  const organizerOnly = createMiddleware(async (c, next) => {
    c.header("Cache-Control", "no-store");
    const staff = (await resolveStaffActor?.(c.req.raw.headers)) ?? null;
    const access = authorizeStaff(staff, "organizer");
    if ("status" in access) return c.json({ code: access.code }, access.status);
    await next();
  });
  // Room for the form fields around the largest accepted file.
  const uploadLimit = bodyLimit({
    maxSize: maxImageBytes + 64 * 1024,
    onError: (c) => c.json({ code: "IMAGE_TOO_LARGE" }, 413),
  });

  async function updatedEvent(c: Context, eventId: string) {
    const event = await organizerEvents!.get(eventId);
    if (!event) return c.json({ code: "EVENT_NOT_FOUND" as const }, 404);
    return c.json(event, 200);
  }

  app.openapi({ ...uploadEventImageRoute, middleware: [organizerOnly, uploadLimit] }, async (c) => {
    const { eventId } = c.req.valid("param");
    const { file, alt, credit } = c.req.valid("form");
    const result = await eventImages.upload(eventId, {
      bytes: new Uint8Array(await file.arrayBuffer()),
      alt,
      credit,
    });
    if ("changed" in result) return updatedEvent(c, eventId);
    if (result.status === 400) return c.json({ code: result.code }, 400);
    if (result.status === 404) return c.json({ code: "EVENT_NOT_FOUND" as const }, 404);
    if (result.status === 409) return c.json({ code: result.code }, 409);
    return c.json({ code: result.code }, 413);
  });

  app.openapi({ ...describeEventImageRoute, middleware: [organizerOnly] }, async (c) => {
    const { eventId } = c.req.valid("param");
    const result = await eventImages.describe(eventId, c.req.valid("json"));
    if ("changed" in result) return updatedEvent(c, eventId);
    if (result.status === 404) return c.json({ code: result.code }, 404);
    return c.json({ code: result.code }, 409);
  });

  app.openapi({ ...removeEventImageRoute, middleware: [organizerOnly] }, async (c) => {
    const { eventId } = c.req.valid("param");
    const result = await eventImages.remove(eventId);
    if ("changed" in result) return updatedEvent(c, eventId);
    return c.json({ code: "EVENT_NOT_FOUND" as const }, 404);
  });

  app.openapi({ ...getOrganizerEventImageRoute, middleware: [organizerOnly] }, async (c) => {
    const { eventId, version } = c.req.valid("param");
    const file = await eventImages.readForOrganizer("image", eventId, version);
    if (!file) return c.json({ code: "EVENT_IMAGE_NOT_FOUND" as const }, 404);
    return imageResponse(c, file, "private, no-store");
  });

  app.openapi(getPublicEventImageRoute, async (c) => {
    const { slug, version } = c.req.valid("param");
    const file = await eventImages.readPublished("image", slug, version);
    if (!file) return c.json({ code: "EVENT_NOT_FOUND" as const }, 404);
    return imageResponse(c, file, "public, max-age=31536000, immutable");
  });

  app.openapi(
    { ...uploadEventPosterRoute, middleware: [organizerOnly, uploadLimit] },
    async (c) => {
      const { eventId } = c.req.valid("param");
      const { file } = c.req.valid("form");
      const result = await eventImages.uploadPoster(
        eventId,
        new Uint8Array(await file.arrayBuffer()),
      );
      if ("changed" in result) return updatedEvent(c, eventId);
      if (result.status === 400) return c.json({ code: result.code }, 400);
      if (result.status === 404) return c.json({ code: result.code }, 404);
      return c.json({ code: result.code }, 413);
    },
  );

  app.openapi({ ...removeEventPosterRoute, middleware: [organizerOnly] }, async (c) => {
    const { eventId } = c.req.valid("param");
    const result = await eventImages.removePoster(eventId);
    if ("changed" in result) return updatedEvent(c, eventId);
    return c.json({ code: result.code }, 404);
  });

  app.openapi({ ...getOrganizerEventPosterRoute, middleware: [organizerOnly] }, async (c) => {
    const { eventId, version } = c.req.valid("param");
    const file = await eventImages.readForOrganizer("poster", eventId, version);
    if (!file) return c.json({ code: "EVENT_IMAGE_NOT_FOUND" as const }, 404);
    return imageResponse(c, file, "private, no-store");
  });

  app.openapi(getPublicEventPosterRoute, async (c) => {
    const { slug, version } = c.req.valid("param");
    const file = await eventImages.readPublished("poster", slug, version);
    if (!file) return c.json({ code: "EVENT_NOT_FOUND" as const }, 404);
    return imageResponse(c, file, "public, max-age=31536000, immutable");
  });
}
