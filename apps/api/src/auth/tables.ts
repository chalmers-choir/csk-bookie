import {
  index,
  pgEnum,
  primaryKey,
  snakeCase,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { events } from "~/features/events/tables";
import { staffRoles } from "./staff";

export const previewOrganizerIssuer = "bookie:preview-organizer";

export const staffRole = pgEnum("staff_role", staffRoles);

export const staffActors = snakeCase.table(
  "staff_actors",
  {
    id: uuid().defaultRandom().primaryKey(),
    providerIssuer: text().notNull(),
    providerSubject: text().notNull(),
    role: staffRole().notNull(),
    /** Staff display name, when Bookie has one. */
    displayName: text(),
  },
  (table) => [
    unique("staff_provider_identity_unique").on(table.providerIssuer, table.providerSubject),
  ],
);

export const staffEventGrants = snakeCase.table(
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

export const staffPerformanceAssignments = snakeCase.table(
  "staff_performance_assignments",
  {
    grantId: uuid()
      .notNull()
      .references(() => staffEventGrants.id),
    performanceId: uuid()
      .notNull()
      .references(() => events.id),
  },
  (table) => [primaryKey({ columns: [table.grantId, table.performanceId] })],
);

export const staffSessions = snakeCase.table(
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

// A native callback carries only the code. The app holds the verifier that can redeem it.
export const hubSignInCodes = snakeCase.table(
  "hub_sign_in_codes",
  {
    digest: text().primaryKey(),
    actorId: uuid()
      .notNull()
      .references(() => staffActors.id),
    challenge: text().notNull(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [index("hub_sign_in_codes_expires_at_idx").on(table.expiresAt)],
);

export const previewOrganizerCodes = snakeCase.table(
  "preview_organizer_codes",
  {
    digest: text().primaryKey(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [index("preview_organizer_codes_expires_at_idx").on(table.expiresAt)],
);
