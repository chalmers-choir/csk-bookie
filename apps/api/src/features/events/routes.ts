import type { OpenAPIHono } from "@hono/zod-openapi";
import { getPublicEventRoute, listPublicEventsRoute } from "./contracts";
import type { findPublishedEvent, listPublishedEvents } from "./service";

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
