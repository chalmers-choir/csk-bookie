import type { OpenAPIHono } from "@hono/zod-openapi";
import { listWebsiteConcertsRoute, websiteCacheControl } from "./contracts";
import type { WebsiteConcerts } from "./service";

/**
 * The public feed the Choir website renders concerts from. Links use `publicOrigin`, or the
 * request's origin when Bookie has none configured.
 */
export function registerWebsiteRoutes(
  app: OpenAPIHono,
  concerts?: WebsiteConcerts,
  publicOrigin?: string,
) {
  if (!concerts) {
    app.openAPIRegistry.registerPath(listWebsiteConcertsRoute);
    return;
  }
  app.openapi(listWebsiteConcertsRoute, async (c) => {
    const listed = await concerts.list(publicOrigin ?? new URL(c.req.url).origin);
    c.header("Cache-Control", websiteCacheControl);
    return c.json(listed, 200);
  });
}
