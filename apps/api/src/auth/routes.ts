import type { OpenAPIHono } from "@hono/zod-openapi";
import { staffSessionRoute } from "./contracts";
import type { ResolveStaffActor } from "./staff";

export function registerStaffRoutes(app: OpenAPIHono, resolveStaffActor?: ResolveStaffActor) {
  app.openapi(staffSessionRoute, async (c) => {
    c.header("Cache-Control", "no-store");
    const staff = await resolveStaffActor?.(c.req.raw.headers);
    if (!staff) return c.json({ code: "STAFF_SESSION_REQUIRED" as const }, 401);
    return c.json({ role: staff.role }, 200);
  });
}
