import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  snakeCase,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { staffActors } from "~/auth/tables";
import { bookings } from "~/features/bookings/tables";
import type { BookingLine } from "~/features/bookings/price";
import { discountCodes } from "~/features/discounts/tables";
import { performances } from "~/features/events/tables";

export const onlineCheckouts = snakeCase.table(
  "online_checkouts",
  {
    id: uuid().defaultRandom().primaryKey(),
    performanceId: uuid()
      .notNull()
      .references(() => performances.id),
    idempotencyKey: uuid().notNull(),
    requestFingerprint: text().notNull(),
    lastCheckedAt: timestamp({ withTimezone: true }),
    showSnapshot: text(),
    live: boolean().notNull().default(false),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    bookerName: text().notNull(),
    bookerEmail: text().notNull(),
    quantity: integer().notNull(),
    discountCodeId: uuid().references(() => discountCodes.id),
    discountedQuantity: integer(),
    lines: jsonb().$type<BookingLine[]>().notNull(),
    currency: text().notNull(),
    deliveryLocale: text({ enum: ["sv", "en"] }).notNull(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    status: text({ enum: ["pending", "failed", "confirmed", "needs_review"] })
      .notNull()
      .default("pending"),
    molliePaymentId: text().unique("online_checkouts_molliePaymentId_unique"),
    checkoutUrl: text(),
    bookingId: uuid()
      .unique("online_checkouts_bookingId_unique")
      .references(() => bookings.id),
    /** When an Organizer settled a paid checkout that got no Booking. Its status stays. */
    reviewResolvedAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    index("online_checkouts_history_idx").on(table.live, table.createdAt, table.id),
    index("online_checkouts_discount_code_idx").on(table.discountCodeId),
    check(
      "online_checkouts_discount_pair",
      sql`(${table.discountCodeId} is null) = (${table.discountedQuantity} is null)
        and ${table.discountedQuantity} between 1 and ${table.quantity}`,
    ),
    unique("online_checkouts_performance_key_unique").on(table.performanceId, table.idempotencyKey),
    index("online_checkouts_active_performance_idx")
      .on(table.performanceId, table.expiresAt)
      .where(sql`${table.status} = 'pending'`),
    check("online_checkouts_price", sql`${table.currency} = 'SEK'`),
    check("online_checkouts_quantity", sql`${table.quantity} between 1 and 10`),
    check(
      "online_checkouts_status",
      sql`${table.status} in ('pending', 'failed', 'confirmed', 'needs_review')`,
    ),
    check(
      "online_checkouts_confirmation",
      sql`(${table.bookingId} is not null) = (${table.status} = 'confirmed')`,
    ),
    check(
      "online_checkouts_review_resolved",
      sql`${table.reviewResolvedAt} is null or ${table.status} = 'needs_review'`,
    ),
  ],
);

// No link to inventory, bookings, discounts or delivery.
export const demoPayments = snakeCase.table("demo_payments", {
  id: uuid().defaultRandom().primaryKey(),
  paymentId: text().unique(),
  unitMinor: integer().notNull(),
  quantity: integer().notNull(),
  status: text().notNull().default("pending"),
  createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  webhookAt: timestamp({ withTimezone: true }),
});

export const refundMethods = ["mollie", "manual"] as const;
export const refundStatuses = [
  "requested",
  "queued",
  "pending",
  "processing",
  "refunded",
  "failed",
  "canceled",
] as const;
export type RefundStatus = (typeof refundStatuses)[number];
/** Statuses whose money has left, or is still leaving, the choir's account. */
export const committedRefundStatuses: RefundStatus[] = [
  "requested",
  "queued",
  "pending",
  "processing",
  "refunded",
];

/**
 * Money returned for a Booking. Bookie writes the row before it asks Mollie, and uses its id as
 * Mollie's idempotency key and metadata, so a retry finds the same refund. `requested` means Mollie
 * has not confirmed it yet. A refund made in the Mollie dashboard gets a row with no requester.
 */
export const refunds = snakeCase.table(
  "refunds",
  {
    id: uuid().defaultRandom().primaryKey(),
    bookingId: uuid()
      .notNull()
      .references(() => bookings.id),
    method: text({ enum: refundMethods }).notNull(),
    amountMinor: integer().notNull(),
    status: text({ enum: refundStatuses }).notNull(),
    mollieRefundId: text().unique("refunds_mollie_refund_id_unique"),
    requestedByUserId: uuid().references(() => staffActors.id),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("refunds_booking_idx").on(table.bookingId),
    index("refunds_open_idx")
      .on(table.updatedAt)
      .where(sql`${table.status} in ('requested', 'queued', 'pending', 'processing')`),
    check("refunds_amount_positive", sql`${table.amountMinor} > 0`),
    check("refunds_method", sql`${table.method} in ('mollie', 'manual')`),
    check(
      "refunds_status",
      sql`${table.status} in ('requested', 'queued', 'pending', 'processing', 'refunded', 'failed', 'canceled')`,
    ),
    check(
      "refunds_manual_by_staff",
      sql`${table.method} = 'mollie' or (${table.requestedByUserId} is not null and ${table.mollieRefundId} is null and ${table.status} = 'refunded')`,
    ),
  ],
);

/**
 * One Organizer cancellation of some or all of a Booking's Tickets, keyed by the client's
 * `Idempotency-Key`. A retry with the same key and body returns the stored outcome.
 */
export const cancellations = snakeCase.table(
  "cancellations",
  {
    id: uuid().defaultRandom().primaryKey(),
    bookingId: uuid()
      .notNull()
      .references(() => bookings.id),
    idempotencyKey: uuid().notNull(),
    requestFingerprint: text().notNull(),
    ticketNumbers: jsonb().$type<number[]>().notNull(),
    refundId: uuid().references(() => refunds.id),
    createdByUserId: uuid()
      .notNull()
      .references(() => staffActors.id),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [unique("cancellations_booking_key_unique").on(table.bookingId, table.idempotencyKey)],
);
