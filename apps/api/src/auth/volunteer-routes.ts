import type { OpenAPIHono } from "@hono/zod-openapi";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import type { Context } from "hono";
import { rateLimiter } from "hono-rate-limiter";
import { authorizeStaff, type ResolveStaffActor } from "./staff";
import { clearStaffSessionCookie, setStaffSessionCookie } from "./sessions";
import type { VolunteerAccess } from "./volunteer-access";
import {
  issueDoorStaffGrantRoute,
  listDoorStaffGrantsRoute,
  revokeDoorStaffGrantRoute,
  rotateDoorStaffGrantRoute,
  staffSignOutRoute,
  updateDoorStaffAssignmentsRoute,
  volunteerSignInRoute,
} from "./volunteer-contracts";

export interface SignInLimit {
  /** Failed attempts allowed per client within the window. */
  limit: number;
  windowMs: number;
}

const defaultSignInLimit: SignInLimit = { limit: 10, windowMs: 10 * 60 * 1000 };

/** Caddy replaces X-Forwarded-For with one address. The API also shares a
 * database network, so only accept that header from the configured web peer.
 * Resolve on sign-in because Docker can replace web without restarting api. */
async function clientAddress(c: Context, webProxy?: string) {
  const server = c.env as { requestIP?: (request: Request) => { address: string } | null };
  const peer = server?.requestIP?.(c.req.raw)?.address?.replace(/^::ffff:/i, "");
  if (!peer) return "unknown";
  const forwarded = c.req.header("x-forwarded-for");
  if (!webProxy || !forwarded || !isIP(forwarded)) return peer;

  try {
    const addresses = await lookup(webProxy, { all: true });
    if (addresses.some(({ address }) => address === peer)) return forwarded;
  } catch {
    // Keep limiting by socket address while service discovery is unavailable.
  }
  return peer;
}

function isJsonRequest(c: Context) {
  const contentType = c.req.header("content-type")?.split(";")[0]?.trim().toLowerCase();
  return contentType === "application/json";
}

interface VolunteerDependencies {
  volunteerAccess?: VolunteerAccess;
  resolveStaffActor?: ResolveStaffActor;
  signInLimit?: SignInLimit;
  webProxy?: string;
  secureCookie?: boolean;
}

export function registerVolunteerRoutes(
  app: OpenAPIHono,
  {
    volunteerAccess,
    resolveStaffActor,
    signInLimit = defaultSignInLimit,
    webProxy,
    secureCookie,
  }: VolunteerDependencies,
) {
  if (!volunteerAccess) {
    for (const route of [
      volunteerSignInRoute,
      staffSignOutRoute,
      listDoorStaffGrantsRoute,
      issueDoorStaffGrantRoute,
      updateDoorStaffAssignmentsRoute,
      rotateDoorStaffGrantRoute,
      revokeDoorStaffGrantRoute,
    ]) {
      app.openAPIRegistry.registerPath(route);
    }
    return;
  }

  app.use(
    "/api/staff/sign-in",
    async (c, next) => {
      c.header("Cache-Control", "no-store");
      if (!isJsonRequest(c)) return c.json({ code: "INVALID_REQUEST" }, 400);
      await next();
    },
    rateLimiter({
      ...signInLimit,
      keyGenerator: (c) => clientAddress(c, webProxy),
      skipSuccessfulRequests: true,
      standardHeaders: "draft-7",
      message: { code: "SIGN_IN_RATE_LIMITED" },
    }),
  );

  app.openapi(volunteerSignInRoute, async (c) => {
    const { code, transport } = c.req.valid("json");
    const session = await volunteerAccess.signIn(code);
    if (!session) return c.json({ code: "SIGN_IN_CODE_INVALID" as const }, 401);

    const role = "door" as const;
    if (transport === "bearer") return c.json({ role, token: session.token }, 200);
    setStaffSessionCookie(c, session.token, session.expiresAt, secureCookie);
    return c.json({ role }, 200);
  });

  app.openapi(staffSignOutRoute, async (c) => {
    c.header("Cache-Control", "no-store");
    await volunteerAccess.signOut(c.req.raw.headers);
    clearStaffSessionCookie(c);
    return c.body(null, 204);
  });

  app.use("/api/staff/door-staff-grants/*", async (c, next) => {
    c.header("Cache-Control", "no-store");
    const staff = (await resolveStaffActor?.(c.req.raw.headers)) ?? null;
    const access = authorizeStaff(staff, "organizer");
    if ("status" in access) return c.json({ code: access.code }, access.status);
    if (
      c.req.method === "POST" &&
      c.req.path === "/api/staff/door-staff-grants" &&
      !isJsonRequest(c)
    ) {
      return c.json({ code: "INVALID_REQUEST" }, 400);
    }
    await next();
  });

  app.openapi(listDoorStaffGrantsRoute, async (c) => {
    const grants = await volunteerAccess.list(c.req.valid("query").eventId);
    if (!grants) return c.json({ code: "EVENT_NOT_FOUND" as const }, 404);
    return c.json(grants, 200);
  });

  app.openapi(issueDoorStaffGrantRoute, async (c) => {
    const { eventId, displayName, performanceIds } = c.req.valid("json");
    const result = await volunteerAccess.issue(eventId, displayName, performanceIds);
    if (result.status === 201) return c.json({ grant: result.grant, code: result.code }, 201);
    if (result.status === 400) return c.json({ code: result.code }, 400);
    if (result.status === 404) return c.json({ code: result.code }, 404);
    return c.json({ code: result.code }, 409);
  });

  app.openapi(updateDoorStaffAssignmentsRoute, async (c) => {
    if (!isJsonRequest(c)) return c.json({ code: "INVALID_REQUEST" }, 400);
    const result = await volunteerAccess.updateAssignments(
      c.req.valid("param").grantId,
      c.req.valid("json").performanceIds,
    );
    if (result.status === 200) return c.json(result.grant, 200);
    if (result.status === 400) return c.json({ code: result.code }, 400);
    if (result.status === 404) return c.json({ code: result.code }, 404);
    return c.json({ code: result.code }, 409);
  });

  app.openapi(rotateDoorStaffGrantRoute, async (c) => {
    const result = await volunteerAccess.rotate(c.req.valid("param").grantId);
    if (result.status === 200) return c.json({ grant: result.grant, code: result.code }, 200);
    if (result.status === 404) return c.json({ code: result.code }, 404);
    return c.json({ code: result.code }, 409);
  });

  app.openapi(revokeDoorStaffGrantRoute, async (c) => {
    const result = await volunteerAccess.revoke(c.req.valid("param").grantId);
    if (result.status === 200) return c.json(result.grant, 200);
    return c.json({ code: result.code }, 404);
  });
}
