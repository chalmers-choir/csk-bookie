import { sql } from "drizzle-orm";
import { index, jsonb, snakeCase, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { staffActors } from "~/auth/tables";
import { bookings } from "~/features/bookings/tables";
import { performances } from "~/features/events/tables";

export const auditKinds = [
  "booking_cancelled",
  "refund_requested",
  "refund_updated",
  "refund_detected",
  "chargeback_detected",
  "review_opened",
  "review_resolved",
  "checkout_needs_review",
  "booking_email_corrected",
  "admission_list_exported",
  "guest_data_removed",
] as const;
export type AuditKind = (typeof auditKinds)[number];

/**
 * Append-only history of money, admission-list and guest-data operations. `actorId` is null when
 * Bookie acted on its own, for example after reading a refund from Mollie. Details hold amounts,
 * statuses and Ticket numbers, never guest names or email addresses.
 */
export const auditEvents = snakeCase.table(
  "audit_events",
  {
    id: uuid().defaultRandom().primaryKey(),
    occurredAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    kind: text({ enum: auditKinds }).notNull(),
    actorId: uuid().references(() => staffActors.id),
    bookingId: uuid().references(() => bookings.id),
    performanceId: uuid().references(() => performances.id),
    details: jsonb().$type<Record<string, unknown>>().notNull().default({}),
  },
  (table) => [
    index("audit_events_booking_idx").on(table.bookingId, table.occurredAt),
    index("audit_events_occurred_idx").on(table.occurredAt),
    index("audit_events_kind_idx")
      .on(table.kind)
      .where(sql`${table.bookingId} is null`),
  ],
);
