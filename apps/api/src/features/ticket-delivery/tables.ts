import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  snakeCase,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { staffActors } from "~/auth/tables";
import { bookings } from "~/features/bookings/tables";

export const ticketDeliveryKinds = ["initial", "resend"] as const;
export const ticketDeliveryStatuses = ["queued", "accepted", "needs_attention"] as const;
export const ticketDeliveryErrorCategories = [
  "connection",
  "timeout",
  "temporarily_rejected",
  "authentication",
  "recipient_rejected",
  "message_rejected",
  "rendering",
  "interrupted",
  "unknown",
] as const;

/** Fixed choices rather than free text, so the audit trail cannot collect guest details. */
export const recipientCorrectionReasons = ["mistyped", "not_receiving", "new_recipient"] as const;
export type RecipientCorrectionReason = (typeof recipientCorrectionReasons)[number];

export type TicketDeliveryErrorCategory = (typeof ticketDeliveryErrorCategories)[number];

/**
 * One request to email a Booking's Tickets. A worker claims a queued row by setting `claimToken`
 * and a lease in `claimedUntil`. If the worker stops before recording the outcome, the lease
 * expires and another worker recovers the delivery.
 */
export const ticketDeliveries = snakeCase.table(
  "ticket_deliveries",
  {
    id: uuid().defaultRandom().primaryKey(),
    bookingId: uuid()
      .notNull()
      .references(() => bookings.id),
    kind: text({ enum: ticketDeliveryKinds }).notNull().default("initial"),
    status: text({ enum: ticketDeliveryStatuses }).notNull().default("queued"),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    requestedByUserId: uuid().references(() => staffActors.id),
    attempts: integer().notNull().default(0),
    nextAttemptAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    claimToken: uuid(),
    claimedUntil: timestamp({ withTimezone: true }),
    lastAttemptAt: timestamp({ withTimezone: true }),
    acceptedAt: timestamp({ withTimezone: true }),
    errorCategory: text({ enum: ticketDeliveryErrorCategories }),
  },
  (table) => [
    uniqueIndex("ticket_deliveries_initial_booking_unique")
      .on(table.bookingId)
      .where(sql`${table.kind} = 'initial'`),
    uniqueIndex("ticket_deliveries_queued_resend_unique")
      .on(table.bookingId)
      .where(sql`${table.kind} = 'resend' and ${table.status} = 'queued'`),
    index("ticket_deliveries_due_idx")
      .on(table.nextAttemptAt)
      .where(sql`${table.status} = 'queued'`),
    check("ticket_deliveries_kind", sql`${table.kind} in ('initial', 'resend')`),
    check(
      "ticket_deliveries_status",
      sql`${table.status} in ('queued', 'accepted', 'needs_attention')`,
    ),
    check(
      "ticket_deliveries_requester",
      sql`(${table.kind} = 'resend') = (${table.requestedByUserId} is not null)`,
    ),
    check(
      "ticket_deliveries_accepted_recorded",
      sql`(${table.status} = 'accepted') = (${table.acceptedAt} is not null)`,
    ),
    check(
      "ticket_deliveries_claim_pair",
      sql`(${table.claimToken} is null) = (${table.claimedUntil} is null)`,
    ),
    check("ticket_deliveries_attempts_nonnegative", sql`${table.attempts} >= 0`),
  ],
);
