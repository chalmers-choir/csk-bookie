import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt } from "drizzle-orm";
import { parse } from "hono/utils/cookie";
import type { Database } from "~/db/client";
import type { ResolveStaffActor } from "./staff";
import { staffActors, staffEventGrants, staffSessions } from "./tables";

export const staffSessionCookie = "bookie_staff_session";

function tokenDigest(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

export async function issueStaffSession(
  db: Database,
  assignment: Pick<typeof staffSessions.$inferInsert, "actorId" | "grantId" | "expiresAt">,
) {
  const token = randomBytes(32).toString("base64url");
  await db.insert(staffSessions).values({ ...assignment, tokenDigest: tokenDigest(token) });
  return token;
}

export function createStaffResolver(db: Database): ResolveStaffActor {
  return async (headers) => {
    const authorization = headers.get("authorization");
    const token = authorization
      ? /^Bearer ([A-Za-z0-9_-]{43})$/i.exec(authorization)?.[1]
      : parse(headers.get("cookie") ?? "", staffSessionCookie)[staffSessionCookie];
    if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;

    const now = new Date();
    const [session] = await db
      .select({
        id: staffActors.id,
        role: staffActors.role,
        grantId: staffSessions.grantId,
        grant: {
          eventId: staffEventGrants.eventId,
          expiresAt: staffEventGrants.expiresAt,
          revokedAt: staffEventGrants.revokedAt,
        },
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
        and(eq(staffSessions.tokenDigest, tokenDigest(token)), gt(staffSessions.expiresAt, now)),
      );

    if (!session) return null;
    if (session.role === "organizer" && !session.grantId) {
      return { id: session.id, role: "organizer" };
    }
    const grant = session.grant;
    if (!grant || grant.revokedAt || (grant.expiresAt && grant.expiresAt <= now)) return null;
    return { id: session.id, role: "door", eventId: grant.eventId };
  };
}
