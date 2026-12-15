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
import { discountCodes } from "~/features/discounts/tables";
import { performances } from "~/features/events/tables";
import type { BookingLine } from "./price";

export const bookings = snakeCase.table(
  "bookings",
  {
    id: uuid().defaultRandom().primaryKey(),
    performanceId: uuid()
      .notNull()
      .references(() => performances.id),
    reference: text().notNull().unique(),
    bookerName: text().notNull(),
    bookerEmail: text().notNull(),
    discountCodeId: uuid().references(() => discountCodes.id),
    discountedQuantity: integer(),
    lines: jsonb().$type<BookingLine[]>().notNull(),
    currency: text().notNull(),
    idempotencyKey: uuid(),
    requestFingerprint: text(),
    deliveryLocale: text({ enum: ["sv", "en"] })
      .notNull()
      .default("sv"),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    molliePaymentId: text().unique("bookings_molliePaymentId_unique"),
    paidAt: timestamp({ withTimezone: true }),
    paidByUserId: uuid().references(() => staffActors.id),
  },
  (table) => [
    index("bookings_discount_code_idx").on(table.discountCodeId),
    check(
      "bookings_discount_pair",
      sql`(${table.discountCodeId} is null) = (${table.discountedQuantity} is null)
        and ${table.discountedQuantity} between 1 and 10`,
    ),
    index("bookings_performance_idx").on(table.performanceId),
    unique("bookings_performance_idempotency_key_unique").on(
      table.performanceId,
      table.idempotencyKey,
    ),
    check(
      "bookings_idempotency_pair",
      sql`(${table.idempotencyKey} is null) = (${table.requestFingerprint} is null)`,
    ),
    check("bookings_delivery_locale", sql`${table.deliveryLocale} in ('sv', 'en')`),
    check("bookings_currency_code", sql`${table.currency} ~ '^[A-Z]{3}$'`),
    check(
      "bookings_payment_attribution",
      sql`num_nonnulls(${table.paidByUserId}, ${table.molliePaymentId}) = case when ${table.paidAt} is null then 0 else 1 end`,
    ),
  ],
);

export const tickets = snakeCase.table(
  "tickets",
  {
    id: uuid().defaultRandom().primaryKey(),
    bookingId: uuid()
      .notNull()
      .references(() => bookings.id),
    scanCode: text().notNull().unique("tickets_scan_code_unique"),
    number: integer().notNull(),
    priceClassName: text().notNull(),
  },
  (table) => [
    index("tickets_booking_idx").on(table.bookingId),
    unique("tickets_booking_number_unique").on(table.bookingId, table.number),
    check("tickets_number_positive", sql`${table.number} > 0`),
  ],
);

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
