import { and, eq, gt, isNull, or, sql } from "drizzle-orm";
import type { Database } from "~/db/client";
import { events } from "~/features/events/tables";
import { issueStaffSession } from "./sessions";
import type { StaffRole } from "./staff";
import { staffActors, staffEventGrants } from "./tables";

const localIssuer = "bookie:local-development";
const fixtureEventSlug = "winter-concert";
export const localSessionLifetimeSeconds = 24 * 60 * 60;

export function requireLocalDatabase(databaseUrl: string) {
  const target = new URL(databaseUrl);
  if (
    !["postgres:", "postgresql:"].includes(target.protocol) ||
    !["127.0.0.1", "localhost"].includes(target.hostname) ||
    target.username !== "csk_bookie" ||
    target.pathname !== "/csk_bookie" ||
    target.search ||
    target.hash
  ) {
    throw new Error("Development fixtures require the local csk_bookie development database");
  }
}

export function localStaffEnabled(env: NodeJS.ProcessEnv, databaseUrl: string) {
  if (env.NODE_ENV !== "development" || env.BOOKIE_LOCAL_STAFF_SIGN_IN !== "true") return false;
  requireLocalDatabase(databaseUrl);
  return true;
}

export async function seedLocalStaff(db: Database) {
  await db.transaction(async (tx) => {
    await tx
      .insert(staffActors)
      .values([
        {
          providerIssuer: localIssuer,
          providerSubject: "organizer",
          role: "organizer",
          displayName: "Local Organizer",
        },
        {
          providerIssuer: localIssuer,
          providerSubject: "door",
          role: "door",
          displayName: "Local Door Staff",
        },
      ])
      .onConflictDoUpdate({
        target: [staffActors.providerIssuer, staffActors.providerSubject],
        set: { displayName: sql`coalesce(${staffActors.displayName}, excluded.display_name)` },
      });

    const [assignment] = await tx
      .select({ actorId: staffActors.id, eventId: events.id })
      .from(staffActors)
      .innerJoin(events, eq(events.slug, fixtureEventSlug))
      .where(
        and(eq(staffActors.providerIssuer, localIssuer), eq(staffActors.providerSubject, "door")),
      );
    if (!assignment)
      throw new Error("The local Door Staff fixture requires the winter concert Event");
    await tx
      .insert(staffEventGrants)
      .values(assignment)
      .onConflictDoNothing({
        target: [staffEventGrants.actorId, staffEventGrants.eventId],
      });
  });
}

export function createLocalSignIn(db: Database) {
  return async (role: StaffRole) => {
    const [actor] = await db
      .select({
        id: staffActors.id,
        grantId: staffEventGrants.id,
      })
      .from(staffActors)
      .leftJoin(staffEventGrants, eq(staffEventGrants.actorId, staffActors.id))
      .leftJoin(events, eq(events.id, staffEventGrants.eventId))
      .where(
        and(
          eq(staffActors.providerIssuer, localIssuer),
          eq(staffActors.providerSubject, role),
          eq(staffActors.role, role),
          role === "door"
            ? and(
                eq(events.slug, fixtureEventSlug),
                isNull(staffEventGrants.revokedAt),
                or(isNull(staffEventGrants.expiresAt), gt(staffEventGrants.expiresAt, new Date())),
              )
            : undefined,
        ),
      );
    if (!actor) return null;

    return issueStaffSession(db, {
      actorId: actor.id,
      grantId: role === "door" ? actor.grantId : null,
      expiresAt: new Date(Date.now() + localSessionLifetimeSeconds * 1000),
    });
  };
}
