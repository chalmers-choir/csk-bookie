import { type HubIdentity, type LogoutEvent } from "@chalmers-choir/auth";
import { and, eq, exists, isNull, lt, lte, or, sql } from "drizzle-orm";
import type { Database, Transaction } from "~/db/client";
import { hubLogoutEvents, hubSignInCodes, staffActors, staffSessions } from "./tables";

const retentionMs = 24 * 60 * 60 * 1000;
type HubBinding = HubIdentity & { authenticatedAt: Date };

// Serialize Hub session grants, handoffs and revocation per issuer. No network work in this lock.
export async function lockHub(tx: Transaction, issuer: string) {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${"bookie-hub:" + issuer}, 0))`,
  );
}

export async function hubIdentityRevoked(tx: Transaction, identity: HubBinding) {
  const [event] = await tx
    .select({ jti: hubLogoutEvents.jti })
    .from(hubLogoutEvents)
    .where(
      and(
        eq(hubLogoutEvents.issuer, identity.issuer),
        or(isNull(hubLogoutEvents.subject), eq(hubLogoutEvents.subject, identity.subject)),
        identity.sid
          ? or(isNull(hubLogoutEvents.hubSessionId), eq(hubLogoutEvents.hubSessionId, identity.sid))
          : isNull(hubLogoutEvents.hubSessionId),
        sql`${hubLogoutEvents.issuedAt} >= ${identity.authenticatedAt.toISOString()}::timestamptz`,
      ),
    )
    .limit(1);
  return Boolean(event);
}

export async function revokeHubSessions(db: Database, event: LogoutEvent) {
  await db.transaction(async (tx) => {
    await lockHub(tx, event.issuer);
    const issuedAt = new Date(event.issuedAt);
    const [inserted] = await tx
      .insert(hubLogoutEvents)
      .values({
        issuer: event.issuer,
        jti: event.jti,
        subject: event.subject,
        hubSessionId: event.sid,
        issuedAt,
      })
      .onConflictDoNothing()
      .returning({ jti: hubLogoutEvents.jti });
    if (!inserted) return;
    const actorMatches = (actorId: typeof staffSessions.actorId | typeof hubSignInCodes.actorId) =>
      exists(
        tx
          .select({ id: staffActors.id })
          .from(staffActors)
          .where(
            and(
              eq(staffActors.id, actorId),
              eq(staffActors.providerIssuer, event.issuer),
              event.subject ? eq(staffActors.providerSubject, event.subject) : undefined,
            ),
          ),
      );
    // Old four-hour Organizer sessions issued before this migration have no SID or iat;
    // subject-only logout can still revoke those exact Hub actors. Volunteer/local identities are independent; native Hub sessions are included.
    await tx
      .delete(staffSessions)
      .where(
        and(
          actorMatches(staffSessions.actorId),
          isNull(staffSessions.grantId),
          event.sid ? eq(staffSessions.hubSessionId, event.sid) : undefined,
          or(
            lte(staffSessions.hubAuthenticatedAt, issuedAt),
            event.subject && !event.sid ? isNull(staffSessions.hubAuthenticatedAt) : undefined,
          ),
        ),
      );
    await tx
      .delete(hubSignInCodes)
      .where(
        and(
          actorMatches(hubSignInCodes.actorId),
          event.sid ? eq(hubSignInCodes.hubSessionId, event.sid) : undefined,
          or(
            lte(hubSignInCodes.hubAuthenticatedAt, issuedAt),
            event.subject && !event.sid ? isNull(hubSignInCodes.hubAuthenticatedAt) : undefined,
          ),
        ),
      );
    // Longer than callback and handoff lifetime and the accepted logout-token age.
    await tx
      .delete(hubLogoutEvents)
      .where(lt(hubLogoutEvents.issuedAt, new Date(Date.now() - retentionMs)));
  });
}
