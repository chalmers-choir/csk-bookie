import { log } from "~/log";
import { randomBytes, randomUUID } from "node:crypto";
import { and, desc, eq, isNotNull, inArray } from "drizzle-orm";
import type { Database, Transaction } from "~/db/client";
import { events, performances } from "~/features/events/tables";
import {
  credentialDigest,
  endStaffSession,
  issueStaffSession,
  volunteerGrantLifetimeMs,
} from "./sessions";
import {
  staffActors,
  staffEventGrants,
  staffPerformanceAssignments,
  staffSessions,
} from "./tables";

const volunteerIssuer = "bookie:volunteer";
const eventNotFound = { status: 404, code: "EVENT_NOT_FOUND" } as const;
const freeEntryEvent = { status: 409, code: "FREE_ENTRY_EVENT" } as const;

interface GrantPerformance {
  id: string;
  startsAt: Date;
}
export { volunteerGrantLifetimeMs } from "./sessions";
const volunteerSessionBufferMs = 30 * 24 * 60 * 60 * 1000;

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
  db: Database | Transaction,
  {
    now = () => new Date(),
    secureCookie = false,
  }: { now?: () => Date; secureCookie?: boolean } = {},
) {
  async function assigned(db: Database | Transaction, grantId: string) {
    return db
      .select({ id: performances.id, startsAt: performances.startsAt })
      .from(staffPerformanceAssignments)
      .innerJoin(performances, eq(performances.id, staffPerformanceAssignments.performanceId))
      .where(eq(staffPerformanceAssignments.grantId, grantId))
      .orderBy(performances.startsAt, performances.id);
  }

  function cutoff(performances: Pick<GrantPerformance, "startsAt">[]) {
    return performances.length === 0
      ? null
      : new Date(
          Math.max(...performances.map(({ startsAt }) => startsAt.getTime())) +
            volunteerGrantLifetimeMs,
        );
  }

  /**
   * The Event's Performances among `ids`, in start order, for a Door Staff grant. Refused for a
   * missing or Free-entry Event. An unknown id is left out, so callers compare the count.
   */
  async function selectGrantPerformances(
    tx: Transaction,
    eventId: string,
    ids: string[],
  ): Promise<{ performances: GrantPerformance[] } | typeof eventNotFound | typeof freeEntryEvent> {
    const [event] = await tx
      .select({ freeEntry: events.freeEntry })
      .from(events)
      .where(eq(events.id, eventId));
    if (!event) return eventNotFound;
    if (event.freeEntry) return freeEntryEvent;
    const rows = await tx
      .select({ id: performances.id, startsAt: performances.startsAt })
      .from(performances)
      .where(and(eq(performances.eventId, eventId), inArray(performances.id, ids)))
      .orderBy(performances.startsAt, performances.id);
    return { performances: rows };
  }

  function present(row: GrantRow, performances: GrantPerformance[], at = now()) {
    const expiresAt = cutoff(performances);
    return {
      id: row.id,
      eventId: row.eventId,
      performanceIds: performances.map(({ id }) => id),
      displayName: row.displayName ?? "",
      status: row.revokedAt
        ? ("revoked" as const)
        : !expiresAt || expiresAt <= at
          ? ("expired" as const)
          : ("active" as const),
      issuedAt: row.issuedAt.toISOString(),
      expiresAt: (expiresAt ?? row.issuedAt).toISOString(),
      revokedAt: row.revokedAt?.toISOString() ?? null,
    };
  }

  async function lockGrant(tx: Transaction, grantId: string) {
    const [grant] = await selectGrants(tx)
      .where(
        and(
          eq(staffEventGrants.id, grantId),
          eq(staffActors.providerIssuer, volunteerIssuer),
          isNotNull(staffEventGrants.codeDigest),
        ),
      )
      .for("update", { of: staffEventGrants });
    return grant;
  }

  async function list(eventId: string) {
    const [event] = await db.select({ id: events.id }).from(events).where(eq(events.id, eventId));
    if (!event) return null;
    const rows = await selectGrants(db)
      .where(
        and(eq(staffEventGrants.eventId, eventId), eq(staffActors.providerIssuer, volunteerIssuer)),
      )
      .orderBy(desc(staffEventGrants.issuedAt), desc(staffEventGrants.id));
    const at = now();
    return Promise.all(rows.map(async (row) => present(row, await assigned(db, row.id), at)));
  }

  function issue(eventId: string, displayName: string, performanceIds: string[]) {
    return db.transaction(async (tx) => {
      const ids = Array.from(new Set(performanceIds));
      const selected = await selectGrantPerformances(tx, eventId, ids);
      if ("code" in selected) return selected;
      const { performances } = selected;
      if (!ids.length || performances.length !== ids.length) {
        return { status: 400 as const, code: "INVALID_REQUEST" as const };
      }
      const issuedAt = now();
      const expiresAt = cutoff(performances);
      if (!expiresAt || expiresAt <= issuedAt)
        return { status: 409 as const, code: "EVENT_ACCESS_ENDED" as const };

      const code = generateSignInCode();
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
        .values({ actorId: actor!.id, eventId, issuedAt, codeDigest: codeDigest(code) })
        .returning();
      await tx
        .insert(staffPerformanceAssignments)
        .values(performances.map(({ id }) => ({ grantId: grant!.id, performanceId: id })));
      return {
        status: 201 as const,
        grant: present({ ...grant!, displayName: actor!.displayName }, performances, issuedAt),
        code,
      };
    });
  }

  function updateAssignments(grantId: string, performanceIds: string[]) {
    return db.transaction(async (tx) => {
      const grant = await lockGrant(tx, grantId);
      if (!grant) return { status: 404 as const, code: "DOOR_STAFF_GRANT_NOT_FOUND" as const };
      if (grant.revokedAt)
        return { status: 409 as const, code: "DOOR_STAFF_GRANT_INACTIVE" as const };
      const ids = Array.from(new Set(performanceIds));
      const selected = await selectGrantPerformances(tx, grant.eventId, ids);
      if ("code" in selected) {
        if (selected.code === "EVENT_NOT_FOUND") {
          throw new Error("The Door Staff grant's Event is missing");
        }
        return selected;
      }
      const { performances } = selected;
      if (performances.length !== ids.length || !ids.length) {
        return { status: 400 as const, code: "INVALID_REQUEST" as const };
      }
      await tx
        .delete(staffPerformanceAssignments)
        .where(eq(staffPerformanceAssignments.grantId, grantId));
      await tx
        .insert(staffPerformanceAssignments)
        .values(performances.map(({ id }) => ({ grantId, performanceId: id })));
      return { status: 200 as const, grant: present(grant, performances) };
    });
  }

  /** Replace the code and end the active session. The grant, cutoff and Staff Actor stay. */
  async function rotate(grantId: string) {
    return db.transaction(async (tx) => {
      const grant = await lockGrant(tx, grantId);
      if (!grant) return { status: 404 as const, code: "DOOR_STAFF_GRANT_NOT_FOUND" as const };
      const performances = await assigned(tx, grantId);
      if (present(grant, performances).status !== "active") {
        return { status: 409 as const, code: "DOOR_STAFF_GRANT_INACTIVE" as const };
      }
      const code = generateSignInCode();
      await tx
        .update(staffEventGrants)
        .set({ codeDigest: codeDigest(code) })
        .where(eq(staffEventGrants.id, grantId));
      await tx.delete(staffSessions).where(eq(staffSessions.grantId, grantId));
      return { status: 200 as const, grant: present(grant, performances), code };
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
      return { status: 200 as const, grant: present(grant, await assigned(tx, grantId)) };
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
          revokedAt: staffEventGrants.revokedAt,
        })
        .from(staffEventGrants)
        .where(eq(staffEventGrants.codeDigest, codeDigest(code)))
        .for("update");
      if (!grant || grant.revokedAt) return null;
      const expiresAt = cutoff(await assigned(tx, grant.id));
      if (!expiresAt || expiresAt <= now()) return null;
      // The credential stays usable as assignments change. Each request checks the live cutoff.
      const sessionExpiresAt = new Date(expiresAt.getTime() + volunteerSessionBufferMs);

      await tx.delete(staffSessions).where(eq(staffSessions.grantId, grant.id));
      const token = await issueStaffSession(tx, {
        actorId: grant.actorId,
        grantId: grant.id,
        expiresAt: sessionExpiresAt,
      });
      log.audit("auth.signed_in", { method: "volunteer_code", actorId: grant.actorId });
      return { token, expiresAt: sessionExpiresAt };
    });
  }

  /** End the presented staff session. The code stays usable until rotation, revocation or cutoff. */
  function signOut(headers: Headers) {
    return endStaffSession(db, headers, secureCookie);
  }

  return { list, issue, updateAssignments, rotate, revoke, signIn, signOut };
}

export type VolunteerAccess = ReturnType<typeof createVolunteerAccess>;
