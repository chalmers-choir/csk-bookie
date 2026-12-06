import type { OpenAPIHono } from "@hono/zod-openapi";
import { createMiddleware } from "hono/factory";
import { createPublicBookingRoute } from "./public-contracts";
import type { createPublicBooking } from "./public-service";

const noStore = createMiddleware(async (c, next) => {
  c.header("Cache-Control", "no-store");
  await next();
});

export function registerPublicBookingRoutes(
  app: OpenAPIHono,
  reserve: ReturnType<typeof createPublicBooking>,
) {
  app.openapi({ ...createPublicBookingRoute, middleware: [noStore] }, async (c) => {
    const { performanceId } = c.req.valid("param");
    const key = c.req.valid("header")["idempotency-key"];
    const result = await reserve(performanceId, key, c.req.valid("json"));

    switch (result.status) {
      case 201:
        return c.json(result.confirmation, 201);
      case 200:
        return c.json(result.confirmation, 200);
      case 404:
        return c.json({ code: "PERFORMANCE_NOT_FOUND" }, 404);
      case 409:
        return c.json(result.conflict, 409);
    }
  });
}
