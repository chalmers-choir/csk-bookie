import { sessionDigest, sessionToken } from "@chalmers-choir/auth";
import { and, eq, gt, sql } from "drizzle-orm";
import type { Context } from "hono";
import { deleteCookie, setCookie } from "hono/cookie";
import type { Database, Transaction } from "~/db/client";
import { performances } from "~/features/events/tables";
import type { ResolveStaffActor } from "./staff";
import {
  staffActors,
  staffEventGrants,
  staffPerformanceAssignments,
  staffSessions,
} from "./tables";

export const staffSessionCookie = "__Host-csk-bookie_session";
export const localStaffSessionCookie = "csk-bookie_session";
const cookieName = (secure: boolean) => (secure ? staffSessionCookie : localStaffSessionCookie);
export const volunteerGrantLifetimeMs = 6 * 60 * 60 * 1000;
export const organizerSessionLifetimeMs = 4 * 60 * 60 * 1000;

/** Stored form of a staff credential. Raw tokens and codes are never persisted. */
export function credentialDigest(credential: string) {
  return sessionDigest(credential);
}

export async function issueStaffSession(
  db: Database | Transaction,
  assignment: Pick<
    typeof staffSessions.$inferInsert,
    "actorId" | "grantId" | "expiresAt" | "hubSessionId" | "hubAuthenticatedAt"
  >,
) {
  const token = sessionToken();
  await db.insert(staffSessions).values({ ...assignment, tokenDigest: credentialDigest(token) });
  return token;
}

function presentedToken(headers: Headers, secure: boolean) {
  const authorization = headers.get("authorization");
  // Never accept a non-Host cookie on a deployment, or duplicate cookies.
  const prefix = cookieName(secure) + "=";
  const values = (headers.get("cookie") ?? "")
    .split(";")
    .map((part) => part.trim())
    .filter((part) => part.startsWith(prefix));
  const token = authorization
    ? /^Bearer ([A-Za-z0-9_-]{43})$/i.exec(authorization)?.[1]
    : values.length === 1
      ? values[0]?.slice(prefix.length)
      : undefined;
  return token && /^[A-Za-z0-9_-]{43}$/.test(token) ? token : null;
}

/** End the session presented in the request, if any. Credentials behind it stay usable. */
export async function endStaffSession(
  db: Database | Transaction,
  headers: Headers,
  secure = false,
) {
  const token = presentedToken(headers, secure);
  if (token) {
    await db.delete(staffSessions).where(eq(staffSessions.tokenDigest, credentialDigest(token)));
  }
}

const cookieOptions = { path: "/", httpOnly: true, sameSite: "Lax" } as const;
const maxCookieAgeSeconds = 400 * 24 * 60 * 60;

/** The server-side session expiry stays authoritative; the cookie only tracks it. */
export function setStaffSessionCookie(
  c: Context,
  token: string,
  expiresAt: Date,
  secure = new URL(c.req.url).protocol === "https:",
) {
  const secondsLeft = Math.floor((expiresAt.getTime() - Date.now()) / 1000);
  setCookie(c, cookieName(secure), token, {
    ...cookieOptions,
    secure,
    maxAge: Math.min(maxCookieAgeSeconds, Math.max(0, secondsLeft)),
  });
}

export function clearStaffSessionCookie(
  c: Context,
  secure = new URL(c.req.url).protocol === "https:",
) {
  deleteCookie(c, cookieName(secure), { ...cookieOptions, secure });
}

export function createStaffResolver(
  db: Database,
  {
    now: clock = () => new Date(),
    secureCookie = false,
  }: { now?: () => Date; secureCookie?: boolean } = {},
): ResolveStaffActor {
  return async (headers) => {
    const token = presentedToken(headers, secureCookie);
    if (!token) return null;

    const now = clock();
    const [session] = await db
      .select({
        id: staffActors.id,
        role: staffActors.role,
        grantId: staffSessions.grantId,
        // Door access to a Performance ends six hours after it starts.
        assigned: sql<string[]>`array(
          select staff_performance_assignments.performance_id
          from ${staffPerformanceAssignments}
          join ${performances} on performances.id = staff_performance_assignments.performance_id
          where staff_performance_assignments.grant_id = staff_sessions.grant_id
            and performances.starts_at > ${new Date(now.getTime() - volunteerGrantLifetimeMs).toISOString()}::timestamptz
          order by performances.starts_at, performances.id
        )`,
        grant: { id: staffEventGrants.id, revokedAt: staffEventGrants.revokedAt },
      })
      .from(staffSessions)
      .innerJoin(staffActors, eq(staffActors.id, staffSessions.actorId))
      .leftJoin(
        staffEventGrants,
        and(
          eq(staffEventGrants.id, staffSessions.grantId),
          eq(staffEventGrants.actorId, staffActors.id),
        ),
      )
      .where(
        and(
          eq(staffSessions.tokenDigest, credentialDigest(token)),
          gt(staffSessions.expiresAt, now),
        ),
      );

    if (!session) return null;
    if (session.role === "organizer" && !session.grantId) {
      return { id: session.id, role: "organizer" };
    }
    if (!session.grant || session.grant.revokedAt || session.assigned.length === 0) return null;
    return { id: session.id, role: "door", performanceIds: session.assigned };
  };
}
