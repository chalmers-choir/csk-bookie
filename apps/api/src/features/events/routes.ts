import type { OpenAPIHono } from "@hono/zod-openapi";
import { getPublicEventRoute, listPublicEventsRoute } from "./contracts";
import type { PublicEvent, PublicEventSummary } from "./contracts";

export interface PublicEventReadModel {
  list: () => Promise<PublicEventSummary[]>;
  get: (slug: string) => Promise<PublicEvent | null>;
}

export function registerEventRoutes(app: OpenAPIHono, read: PublicEventReadModel) {
  app.openapi(listPublicEventsRoute, async (c) => c.json(await read.list(), 200));
  app.openapi(getPublicEventRoute, async (c) => {
    const event = await read.get(c.req.valid("param").slug);
    if (!event) return c.json({ code: "EVENT_NOT_FOUND" as const }, 404);
    return c.json(event, 200);
  });
}
