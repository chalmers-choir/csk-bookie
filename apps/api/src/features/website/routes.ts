import type { OpenAPIHono } from "@hono/zod-openapi";
import { listWebsiteConcertsRoute, websiteCacheControl, type WebsiteConcert } from "./contracts";

export type ListWebsiteConcerts = (origin: string) => Promise<WebsiteConcert[]>;

/**
 * The public feed the Choir website renders concerts from. Links use `publicOrigin`, or the
 * request's origin when Bookie has none configured.
 */
export function registerWebsiteRoutes(
  app: OpenAPIHono,
  listConcerts?: ListWebsiteConcerts,
  publicOrigin?: string,
) {
  if (!listConcerts) {
    app.openAPIRegistry.registerPath(listWebsiteConcertsRoute);
    return;
  }
  app.openapi(listWebsiteConcertsRoute, async (c) => {
    const concerts = await listConcerts(publicOrigin ?? new URL(c.req.url).origin);
    c.header("Cache-Control", websiteCacheControl);
    return c.json(concerts, 200);
  });
}
