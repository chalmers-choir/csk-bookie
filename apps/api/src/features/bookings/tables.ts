import { sql } from "drizzle-orm";
import {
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

export const bookingReviewReasons = [
  "external_refund",
  "chargeback",
  "refund_failed",
  "amount_mismatch",
] as const;
export const ticketVoidReasons = ["cancelled", "refunded", "charged_back"] as const;
export type TicketVoidReason = (typeof ticketVoidReasons)[number];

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
    /** Set when every Ticket is void. A partly cancelled Booking stays open. */
    cancelledAt: timestamp({ withTimezone: true }),
    /** The price of void Tickets, in minor units. An unpaid Booking no longer owes it. */
    voidedMinor: integer().notNull().default(0),
    /** Discounted Tickets given back to the Discount code's quota by cancellations. */
    releasedDiscountQuantity: integer().notNull().default(0),
    /** What Mollie last reported as charged back, in minor units. */
    chargedBackMinor: integer().notNull().default(0),
    /** When reconciliation last read this Booking's payment from Mollie. */
    paymentCheckedAt: timestamp({ withTimezone: true }),
    /** Why an Organizer must look at the Booking's money. Cleared when someone resolves it. */
    reviewReason: text({ enum: bookingReviewReasons }),
    reviewOpenedAt: timestamp({ withTimezone: true }),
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
    check("bookings_voided_minor", sql`${table.voidedMinor} >= 0`),
    check("bookings_released_discount", sql`${table.releasedDiscountQuantity} >= 0`),
    check("bookings_charged_back", sql`${table.chargedBackMinor} >= 0`),
    check(
      "bookings_review_pair",
      sql`(${table.reviewReason} is null) = (${table.reviewOpenedAt} is null)`,
    ),
    index("bookings_review_idx")
      .on(table.reviewOpenedAt)
      .where(sql`${table.reviewReason} is not null`),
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
    /** A void Ticket no longer admits anyone. Its check-in history stays. */
    voidedAt: timestamp({ withTimezone: true }),
    voidReason: text({ enum: ticketVoidReasons }),
    /** The Organizer who voided it, or null when Bookie did after a refund or chargeback. */
    voidedByUserId: uuid().references(() => staffActors.id),
  },
  (table) => [
    index("tickets_booking_idx").on(table.bookingId),
    unique("tickets_booking_number_unique").on(table.bookingId, table.number),
    check("tickets_number_positive", sql`${table.number} > 0`),
    check("tickets_void_pair", sql`(${table.voidedAt} is null) = (${table.voidReason} is null)`),
  ],
);
