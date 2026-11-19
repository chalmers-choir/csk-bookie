import { randomBytes, randomUUID } from "node:crypto";
import { and, desc, eq, isNotNull } from "drizzle-orm";
import type { Database } from "~/db/client";
import { events } from "~/features/events/tables";
import { credentialDigest, endStaffSession, issueStaffSession } from "./sessions";
import { staffActors, staffEventGrants, staffSessions } from "./tables";

type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

const volunteerIssuer = "bookie:volunteer";
/** A Door Staff grant ends this long after its Event's scheduled start, fixed at issuance. */
export const volunteerGrantLifetimeMs = 6 * 60 * 60 * 1000;

// Crockford base32: no I, L, O or U, so a code survives being read aloud or retyped.
const codeAlphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const normalizedCode = /^[0-9A-HJKMNP-TV-Z]{16}$/;

/** 80 random bits as 16 Crockford base32 characters, grouped in fours for display. */
function generateSignInCode() {
  let bits = 0n;
  for (const byte of randomBytes(10)) bits = (bits << 8n) | BigInt(byte);
  let code = "";
  for (let index = 15; index >= 0; index--) {
    code += codeAlphabet[Number((bits >> BigInt(index * 5)) & 31n)];
  }
  return code.match(/.{4}/g)!.join("-");
}

/** Accept the code as typed or pasted: any case, with or without separators. */
function normalizeSignInCode(input: string) {
  const code = input
    .toUpperCase()
    .replaceAll(/[\s-]/g, "")
    .replaceAll(/[IL]/g, "1")
    .replaceAll("O", "0");
  return normalizedCode.test(code) ? code : null;
}

function codeDigest(code: string) {
  return credentialDigest(code.replaceAll("-", ""));
}

const grantColumns = {
  id: staffEventGrants.id,
  actorId: staffEventGrants.actorId,
  eventId: staffEventGrants.eventId,
  displayName: staffActors.displayName,
  issuedAt: staffEventGrants.issuedAt,
  expiresAt: staffEventGrants.expiresAt,
  revokedAt: staffEventGrants.revokedAt,
};

function selectGrants(db: Database | Transaction) {
  return db
    .select(grantColumns)
    .from(staffEventGrants)
    .innerJoin(staffActors, eq(staffActors.id, staffEventGrants.actorId))
    .$dynamic();
}

type GrantRow = Awaited<ReturnType<typeof selectGrants>>[number];

/**
 * Organizer-issued Door Staff grants with reusable Volunteer sign-in codes. Each grant has its own
 * Staff Actor and at most one session. Sign-in, rotation and revocation lock the grant row so
 * concurrent requests cannot leave more than one session or a stale code.
 */
export function createVolunteerAccess(
  db: Database,
  { now = () => new Date() }: { now?: () => Date } = {},
) {
  function present(row: GrantRow, at = now()) {
    return {
      id: row.id,
      eventId: row.eventId,
      displayName: row.displayName ?? "",
      status: row.revokedAt
        ? ("revoked" as const)
        : row.expiresAt && row.expiresAt <= at
          ? ("expired" as const)
          : ("active" as const),
      issuedAt: row.issuedAt.toISOString(),
      expiresAt: row.expiresAt!.toISOString(),
      revokedAt: row.revokedAt?.toISOString() ?? null,
    };
  }

  async function lockGrant(tx: Transaction, grantId: string) {
    const [grant] = await selectGrants(tx)
      .where(
        and(
          eq(staffEventGrants.id, grantId),
          eq(staffActors.providerIssuer, volunteerIssuer),
          isNotNull(staffEventGrants.expiresAt),
        ),
      )
      .for("update", { of: staffEventGrants });
    return grant;
  }

  /** Volunteer grants for an Event, newest first, or null when the Event does not exist. */
  async function list(eventId: string) {
    const [event] = await db.select({ id: events.id }).from(events).where(eq(events.id, eventId));
    if (!event) return null;
    const rows = await selectGrants(db)
      .where(
        and(eq(staffEventGrants.eventId, eventId), eq(staffActors.providerIssuer, volunteerIssuer)),
      )
      .orderBy(desc(staffEventGrants.issuedAt), desc(staffEventGrants.id));
    const at = now();
    return rows.map((row) => present(row, at));
  }

  async function issue(eventId: string, displayName: string) {
    const [event] = await db
      .select({ startsAt: events.startsAt })
      .from(events)
      .where(eq(events.id, eventId));
    if (!event) return { status: 404 as const, code: "EVENT_NOT_FOUND" as const };
    const issuedAt = now();
    const expiresAt = new Date(event.startsAt.getTime() + volunteerGrantLifetimeMs);
    if (expiresAt <= issuedAt) return { status: 409 as const, code: "EVENT_ACCESS_ENDED" as const };

    const code = generateSignInCode();
    const row = await db.transaction(async (tx) => {
      const [actor] = await tx
        .insert(staffActors)
        .values({
          providerIssuer: volunteerIssuer,
          providerSubject: randomUUID(),
          role: "door",
          displayName,
        })
        .returning({ id: staffActors.id, displayName: staffActors.displayName });
      const [grant] = await tx
        .insert(staffEventGrants)
        .values({ actorId: actor!.id, eventId, expiresAt, issuedAt, codeDigest: codeDigest(code) })
        .returning();
      return { ...grant!, displayName: actor!.displayName };
    });
    return { status: 201 as const, grant: present(row, issuedAt), code };
  }

  /** Replace the code and end the active session. The grant, cutoff and Staff Actor stay. */
  async function rotate(grantId: string) {
    return db.transaction(async (tx) => {
      const grant = await lockGrant(tx, grantId);
      if (!grant) return { status: 404 as const, code: "DOOR_STAFF_GRANT_NOT_FOUND" as const };
      if (present(grant).status !== "active") {
        return { status: 409 as const, code: "DOOR_STAFF_GRANT_INACTIVE" as const };
      }
      const code = generateSignInCode();
      await tx
        .update(staffEventGrants)
        .set({ codeDigest: codeDigest(code) })
        .where(eq(staffEventGrants.id, grantId));
      await tx.delete(staffSessions).where(eq(staffSessions.grantId, grantId));
      return { status: 200 as const, grant: present(grant), code };
    });
  }

  /** Revoke the grant and end its session. Past payments and check-ins keep their Staff Actor. */
  async function revoke(grantId: string) {
    return db.transaction(async (tx) => {
      const grant = await lockGrant(tx, grantId);
      if (!grant) return { status: 404 as const, code: "DOOR_STAFF_GRANT_NOT_FOUND" as const };
      if (!grant.revokedAt) {
        grant.revokedAt = now();
        await tx
          .update(staffEventGrants)
          .set({ revokedAt: grant.revokedAt })
          .where(eq(staffEventGrants.id, grantId));
      }
      await tx.delete(staffSessions).where(eq(staffSessions.grantId, grantId));
      return { status: 200 as const, grant: present(grant) };
    });
  }

  /** Start a session for the code's grant, replacing any session it already has. */
  async function signIn(input: string) {
    const code = normalizeSignInCode(input);
    if (!code) return null;
    return db.transaction(async (tx) => {
      const [grant] = await tx
        .select({
          id: staffEventGrants.id,
          actorId: staffEventGrants.actorId,
          expiresAt: staffEventGrants.expiresAt,
          revokedAt: staffEventGrants.revokedAt,
        })
        .from(staffEventGrants)
        .where(eq(staffEventGrants.codeDigest, codeDigest(code)))
        .for("update");
      if (!grant?.expiresAt || grant.revokedAt || grant.expiresAt <= now()) return null;

      await tx.delete(staffSessions).where(eq(staffSessions.grantId, grant.id));
      const token = await issueStaffSession(tx, {
        actorId: grant.actorId,
        grantId: grant.id,
        expiresAt: grant.expiresAt,
      });
      return { token, expiresAt: grant.expiresAt };
    });
  }

  /** End the presented staff session. The code stays usable until rotation, revocation or cutoff. */
  function signOut(headers: Headers) {
    return endStaffSession(db, headers);
  }

  return { list, issue, rotate, revoke, signIn, signOut };
}

export type VolunteerAccess = ReturnType<typeof createVolunteerAccess>;
