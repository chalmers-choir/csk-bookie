import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  jsonb,
  snakeCase,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { staffActors } from "~/auth/tables";
import { bookings, tickets } from "~/features/bookings/tables";
import { performances } from "~/features/events/tables";

/**
 * One admission of one Ticket. The admission fields never change. An undo sets `undoneAt` and
 * `undoneByUserId` once, so the row keeps both the original admission and its reversal. At most
 * one check-in per Ticket is active.
 */
export const ticketCheckIns = snakeCase.table(
  "ticket_check_ins",
  {
    id: uuid().defaultRandom().primaryKey(),
    performanceId: uuid()
      .notNull()
      .references(() => performances.id),
    bookingId: uuid()
      .notNull()
      .references(() => bookings.id),
    ticketId: uuid()
      .notNull()
      .references(() => tickets.id),
    checkedInAt: timestamp({ withTimezone: true }).notNull(),
    checkedInByUserId: uuid()
      .notNull()
      .references(() => staffActors.id),
    undoneAt: timestamp({ withTimezone: true }),
    undoneByUserId: uuid().references(() => staffActors.id),
  },
  (table) => [
    uniqueIndex("ticket_check_ins_active_ticket_unique")
      .on(table.ticketId)
      .where(sql`${table.undoneAt} is null`),
    index("ticket_check_ins_booking_idx").on(table.bookingId),
    index("ticket_check_ins_performance_idx").on(table.performanceId),
    check(
      "ticket_check_ins_undo_attribution",
      sql`(${table.undoneAt} is null) = (${table.undoneByUserId} is null)`,
    ),
  ],
);

export const doorCommandKinds = ["check_in", "undo_check_in"] as const;
export type DoorCommandKind = (typeof doorCommandKinds)[number];

/**
 * The completed outcome of a check-in or undo command, keyed by the Performance, the acting Staff
 * Actor and the client's `Idempotency-Key`. A retry with the same key replays the stored outcome
 * without writing again.
 */
export const doorCommandReceipts = snakeCase.table(
  "door_command_receipts",
  {
    performanceId: uuid()
      .notNull()
      .references(() => performances.id),
    actorId: uuid()
      .notNull()
      .references(() => staffActors.id),
    idempotencyKey: uuid().notNull(),
    kind: text({ enum: doorCommandKinds }).notNull(),
    requestFingerprint: text().notNull(),
    ticketId: uuid().references(() => tickets.id),
    responseStatus: integer(),
    responseBody: jsonb(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({
      name: "door_command_receipts_pk",
      columns: [table.performanceId, table.actorId, table.idempotencyKey],
    }),
    check("door_command_receipts_kind", sql`${table.kind} in ('check_in', 'undo_check_in')`),
    check(
      "door_command_receipts_outcome_pair",
      sql`(${table.responseStatus} is null) = (${table.responseBody} is null)`,
    ),
  ],
);
