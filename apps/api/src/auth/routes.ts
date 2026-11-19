import type { OpenAPIHono } from "@hono/zod-openapi";
import { setCookie } from "hono/cookie";
import { localStaffSignInRoute, staffSessionRoute } from "./contracts";
import { type createLocalSignIn, localSessionLifetimeSeconds } from "./local-staff";
import { staffSessionCookie } from "./sessions";
import { authorizeStaff, type ResolveStaffActor } from "./staff";

interface StaffDependencies {
  resolveStaffActor?: ResolveStaffActor;
  localSignIn?: ReturnType<typeof createLocalSignIn>;
}

export function registerStaffRoutes(
  app: OpenAPIHono,
  { resolveStaffActor, localSignIn }: StaffDependencies,
) {
  app.openAPIRegistry.registerComponent("securitySchemes", "staffCookie", {
    type: "apiKey",
    in: "cookie",
    name: staffSessionCookie,
  });
  app.openAPIRegistry.registerComponent("securitySchemes", "staffBearer", {
    type: "http",
    scheme: "bearer",
  });

  app.openapi(staffSessionRoute, async (c) => {
    c.header("Cache-Control", "no-store");
    const staff = (await resolveStaffActor?.(c.req.raw.headers)) ?? null;
    const access = authorizeStaff(staff, "staff");
    if ("actor" in access) return c.json({ role: access.actor.role }, 200);
    return c.json({ code: "STAFF_SESSION_REQUIRED" as const }, 401);
  });

  if (!localSignIn) return;
  app.openapi(localStaffSignInRoute, async (c) => {
    const { role, transport } = c.req.valid("json");
    const token = await localSignIn(role);
    if (!token) return c.json({ code: "LOCAL_STAFF_NOT_SEEDED" as const }, 503);

    if (transport === "bearer") return c.json({ role, token }, 200);

    setCookie(c, staffSessionCookie, token, {
      path: "/api/staff",
      httpOnly: true,
      sameSite: "Strict",
      secure: new URL(c.req.url).protocol === "https:",
      maxAge: localSessionLifetimeSeconds,
    });
    return c.json({ role }, 200);
  });
}
