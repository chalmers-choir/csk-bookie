import { index, pgEnum, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { events } from "~/features/events/tables";
import { staffRoles } from "./staff";

export const staffRole = pgEnum("staff_role", staffRoles);

export const staffActors = pgTable(
  "staff_actors",
  {
    id: uuid().defaultRandom().primaryKey(),
    providerIssuer: text().notNull(),
    providerSubject: text().notNull(),
    role: staffRole().notNull(),
    /** Name an Organizer gave a volunteer. Null for provider-backed staff. */
    displayName: text(),
  },
  (table) => [
    unique("staff_provider_identity_unique").on(table.providerIssuer, table.providerSubject),
  ],
);

export const staffEventGrants = pgTable(
  "staff_event_grants",
  {
    id: uuid().defaultRandom().primaryKey(),
    actorId: uuid()
      .notNull()
      .references(() => staffActors.id),
    eventId: uuid()
      .notNull()
      .references(() => events.id),
    expiresAt: timestamp({ withTimezone: true }),
    revokedAt: timestamp({ withTimezone: true }),
    /** SHA-256 of the current Volunteer sign-in code. Null for grants without a code. */
    codeDigest: text().unique("staff_event_grant_code_digest_unique"),
    issuedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [unique("staff_event_grant_actor_event_unique").on(table.actorId, table.eventId)],
);

export const staffSessions = pgTable(
  "staff_sessions",
  {
    tokenDigest: text().primaryKey(),
    actorId: uuid()
      .notNull()
      .references(() => staffActors.id),
    grantId: uuid().references(() => staffEventGrants.id),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [index("staff_sessions_grant_idx").on(table.grantId)],
);
