import type { OpenAPIHono } from "@hono/zod-openapi";
import { getPublicEventRoute } from "./contracts";
import type { findPublishedEvent } from "./service";

export function registerEventRoutes(
  app: OpenAPIHono,
  getPublishedEvent: (slug: string) => ReturnType<typeof findPublishedEvent>,
) {
  app.openapi(getPublicEventRoute, async (c) => {
    const { slug } = c.req.valid("param");
    const event = await getPublishedEvent(slug);
    if (!event) return c.json({ code: "EVENT_NOT_FOUND" }, 404);
    return c.json(event, 200);
  });
}
