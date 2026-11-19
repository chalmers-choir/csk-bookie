import { OpenAPIHono, createRoute, z } from "@hono/zod-openapi";
import { registerStaffRoutes } from "./auth/routes";
import type { ResolveStaffActor } from "./auth/staff";
import type { PublicEvent } from "./features/events/contracts";
import { registerEventRoutes } from "./features/events/routes";

const healthRoute = createRoute({
  method: "get",
  path: "/api/health",
  operationId: "getHealth",
  responses: {
    200: {
      description: "HTTP server is running",
      content: { "application/json": { schema: z.object({ status: z.literal("ok") }) } },
    },
  },
});

interface AppDependencies {
  getPublishedEvent: (slug: string) => Promise<PublicEvent | null>;
  resolveStaffActor?: ResolveStaffActor;
}

export function createApp({ getPublishedEvent, resolveStaffActor }: AppDependencies) {
  const app = new OpenAPIHono({
    defaultHook: (result, c) => {
      if (!result.success) return c.json({ code: "INVALID_REQUEST" }, 400);
    },
  });

  app.onError((error, c) => {
    console.error("API request failed", error.name);
    return c.json({ code: "INTERNAL_ERROR" }, 500);
  });

  app.openapi(healthRoute, (c) => c.json({ status: "ok" }, 200));
  registerEventRoutes(app, getPublishedEvent);
  registerStaffRoutes(app, resolveStaffActor);
  return app;
}
