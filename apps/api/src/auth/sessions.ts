import { sessionDigest, sessionToken, type HubIdentity } from "@chalmers-choir/auth";
import { authSessions, postgresSessions } from "@chalmers-choir/auth/db";
import { z } from "zod";
import { and, eq, sql } from "drizzle-orm";
import type { Context } from "hono";
import { deleteCookie, setCookie } from "hono/cookie";
import { parse } from "hono/utils/cookie";
import type { Database, Transaction } from "~/db/client";
import { performances } from "~/features/events/tables";
import type { ResolveStaffActor } from "./staff";
import { staffActors, staffEventGrants, staffPerformanceAssignments } from "./tables";

export const staffSessionCookie = "bookie_staff_session";
export const volunteerGrantLifetimeMs = 6 * 60 * 60 * 1000;
export const organizerSessionLifetimeMs = 4 * 60 * 60 * 1000;

/** Stored form of a staff credential. Raw tokens and codes are never persisted. */
export function credentialDigest(credential: string) {
  return sessionDigest(credential);
}

const sessionData = z.strictObject({ actorId: z.uuid(), grantId: z.uuid().nullable() });
type StaffSessionData = z.infer<typeof sessionData>;

export function staffSessionStore(db: Database | Transaction, now = Date.now) {
  return postgresSessions(
    db,
    (value): value is StaffSessionData => sessionData.safeParse(value).success,
    now,
  );
}

export async function issueStaffSession(
  db: Database | Transaction,
  assignment: {
    actorId: string;
    grantId?: string | null;
    expiresAt: Date;
    identity?: HubIdentity;
  },
  now = Date.now,
) {
  const token = sessionToken();
  await staffSessionStore(db, now).insert(credentialDigest(token), {
    data: { actorId: assignment.actorId, grantId: assignment.grantId ?? null },
    identity: assignment.identity,
    issuedAt: now(),
    expiresAt: assignment.expiresAt.getTime(),
  });
  return token;
}

/** Grant changes lock the grant first, then revoke its shared sessions in the same transaction. */
export async function deleteGrantSessions(db: Transaction, grantId: string) {
  await db.delete(authSessions).where(sql`${authSessions.data}->>'grantId' = ${grantId}`);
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
    await staffSessionStore(db).delete(credentialDigest(token));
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
  { now: clock = () => new Date() }: { now?: () => Date } = {},
): ResolveStaffActor {
  const store = staffSessionStore(db, () => clock().getTime());
  return async (headers) => {
    const token = presentedToken(headers);
    if (!token) return null;
    const digest = credentialDigest(token);
    const session = await store.find(digest);
    if (!session) return null;

    // Session data only names Bookie's records. The live role, grant and performance
    // assignments remain authoritative; a deleted actor or grant cannot grant access.
    const { actorId, grantId } = session.data;
    const now = clock();
    const [staff] = await db
      .select({
        id: staffActors.id,
        role: staffActors.role,
        assigned: sql<string[]>`array(
          select staff_performance_assignments.performance_id
          from ${staffPerformanceAssignments}
          join ${performances} on performances.id = staff_performance_assignments.performance_id
          where staff_performance_assignments.grant_id = ${staffEventGrants.id}
            and performances.starts_at > ${new Date(now.getTime() - volunteerGrantLifetimeMs).toISOString()}::timestamptz
          order by performances.starts_at, performances.id
        )`,
        grant: { id: staffEventGrants.id, revokedAt: staffEventGrants.revokedAt },
      })
      .from(staffActors)
      // A code rotation or session deletion between the reads must not authorize it.
      .innerJoin(authSessions, eq(authSessions.tokenDigest, digest))
      .leftJoin(
        staffEventGrants,
        and(
          grantId ? eq(staffEventGrants.id, grantId) : sql`false`,
          eq(staffEventGrants.actorId, staffActors.id),
        ),
      )
      .where(eq(staffActors.id, actorId));

    if (!staff) return null;
    if (staff.role === "organizer" && !grantId) return { id: staff.id, role: "organizer" };
    if (!staff.grant || staff.grant.revokedAt || staff.assigned.length === 0) return null;
    return { id: staff.id, role: "door", performanceIds: staff.assigned };
  };
}
