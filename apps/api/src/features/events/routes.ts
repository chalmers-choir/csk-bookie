import type { OpenAPIHono } from "@hono/zod-openapi";
import { getPublicEventRoute, listPublicEventsRoute } from "./contracts";
import type { PublicEvent, PublicEventSummary } from "./contracts";

export interface PublicEventReadModel {
  list: () => Promise<PublicEventSummary[]>;
  /** `origin` is Bookie's public origin, for absolute links. */
  get: (slug: string, origin: string) => Promise<PublicEvent | null>;
}

/** Links use `publicOrigin`, or the request's origin when Bookie has none configured. */
export function registerEventRoutes(
  app: OpenAPIHono,
  read: PublicEventReadModel,
  publicOrigin?: string,
) {
  app.openapi(listPublicEventsRoute, async (c) => c.json(await read.list(), 200));
  app.openapi(getPublicEventRoute, async (c) => {
    const origin = publicOrigin ?? new URL(c.req.url).origin;
    const event = await read.get(c.req.valid("param").slug, origin);
    if (!event) return c.json({ code: "EVENT_NOT_FOUND" as const }, 404);
    return c.json(event, 200);
  });
}
