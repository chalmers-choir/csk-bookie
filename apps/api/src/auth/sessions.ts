import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, ne, sql } from "drizzle-orm";
import type { Context } from "hono";
import { deleteCookie, setCookie } from "hono/cookie";
import { parse } from "hono/utils/cookie";
import type { Database, Transaction } from "~/db/client";
import { performances } from "~/features/events/tables";
import type { ResolveStaffActor } from "./staff";
import {
  previewOrganizerIssuer,
  staffActors,
  staffEventGrants,
  staffPerformanceAssignments,
  staffSessions,
} from "./tables";

export const staffSessionCookie = "bookie_staff_session";
export const volunteerGrantLifetimeMs = 6 * 60 * 60 * 1000;
export const organizerSessionLifetimeMs = 4 * 60 * 60 * 1000;

/** Stored form of a staff credential. Raw tokens and codes are never persisted. */
export function credentialDigest(credential: string) {
  return createHash("sha256").update(credential).digest("hex");
}

export async function issueStaffSession(
  db: Database | Transaction,
  assignment: Pick<typeof staffSessions.$inferInsert, "actorId" | "grantId" | "expiresAt">,
) {
  const token = randomBytes(32).toString("base64url");
  await db.insert(staffSessions).values({ ...assignment, tokenDigest: credentialDigest(token) });
  return token;
}

function presentedToken(headers: Headers) {
  const authorization = headers.get("authorization");
  const token = authorization
    ? /^Bearer ([A-Za-z0-9_-]{43})$/i.exec(authorization)?.[1]
    : parse(headers.get("cookie") ?? "", staffSessionCookie)[staffSessionCookie];
  return token && /^[A-Za-z0-9_-]{43}$/.test(token) ? token : null;
}

/** End the session presented in the request, if any. Credentials behind it stay usable. */
export async function endStaffSession(db: Database | Transaction, headers: Headers) {
  const token = presentedToken(headers);
  if (token) {
    await db.delete(staffSessions).where(eq(staffSessions.tokenDigest, credentialDigest(token)));
  }
}

const cookieOptions = { path: "/api/staff", httpOnly: true, sameSite: "Strict" } as const;
const maxCookieAgeSeconds = 400 * 24 * 60 * 60;

/** The server-side session expiry stays authoritative; the cookie only tracks it. */
export function setStaffSessionCookie(
  c: Context,
  token: string,
  expiresAt: Date,
  secure = new URL(c.req.url).protocol === "https:",
) {
  const secondsLeft = Math.floor((expiresAt.getTime() - Date.now()) / 1000);
  setCookie(c, staffSessionCookie, token, {
    ...cookieOptions,
    secure,
    maxAge: Math.min(maxCookieAgeSeconds, Math.max(0, secondsLeft)),
  });
}

export function clearStaffSessionCookie(c: Context) {
  deleteCookie(c, staffSessionCookie, {
    ...cookieOptions,
    secure: new URL(c.req.url).protocol === "https:",
  });
}

export function createStaffResolver(
  db: Database,
  {
    now: clock = () => new Date(),
    allowPreviewOrganizer = false,
  }: { now?: () => Date; allowPreviewOrganizer?: boolean } = {},
): ResolveStaffActor {
  return async (headers) => {
    const token = presentedToken(headers);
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
          allowPreviewOrganizer
            ? undefined
            : ne(staffActors.providerIssuer, previewOrganizerIssuer),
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
