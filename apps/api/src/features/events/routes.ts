import type { OpenAPIHono } from "@hono/zod-openapi";
import {
  getPublicConcertRoute,
  getPublicEventRoute,
  listPublicConcertsRoute,
  listPublicEventsRoute,
} from "./contracts";
import type {
  findPublicConcert,
  findPublishedEvent,
  listPublicConcerts,
  listPublishedEvents,
} from "./service";

export function registerEventRoutes(
  app: OpenAPIHono,
  getPublishedEvent: (slug: string) => ReturnType<typeof findPublishedEvent>,
  getPublishedEvents: () => ReturnType<typeof listPublishedEvents>,
) {
  app.openapi(listPublicEventsRoute, async (c) => c.json(await getPublishedEvents(), 200));
  app.openapi(getPublicEventRoute, async (c) => {
    const { slug } = c.req.valid("param");
    const event = await getPublishedEvent(slug);
    if (!event) return c.json({ code: "EVENT_NOT_FOUND" }, 404);
    return c.json(event, 200);
  });
}

export interface ConcertReadModel {
  list: () => ReturnType<typeof listPublicConcerts>;
  get: (slug: string) => ReturnType<typeof findPublicConcert>;
}

export function registerConcertRoutes(app: OpenAPIHono, read?: ConcertReadModel) {
  if (!read) {
    app.openAPIRegistry.registerPath(listPublicConcertsRoute);
    app.openAPIRegistry.registerPath(getPublicConcertRoute);
    return;
  }
  app.openapi(listPublicConcertsRoute, async (c) => c.json(await read.list(), 200));
  app.openapi(getPublicConcertRoute, async (c) => {
    const concert = await read.get(c.req.valid("param").slug);
    if (!concert) return c.json({ code: "EVENT_NOT_FOUND" }, 404);
    return c.json(concert, 200);
  });
}
