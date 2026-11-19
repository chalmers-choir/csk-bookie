import { sql } from "drizzle-orm";
import { check, index, integer, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { staffActors } from "~/auth/tables";
import { events } from "~/features/events/tables";

export const bookings = pgTable(
  "bookings",
  {
    id: uuid().defaultRandom().primaryKey(),
    eventId: uuid()
      .notNull()
      .references(() => events.id),
    reference: text().notNull().unique(),
    bookerName: text().notNull(),
    bookerEmail: text().notNull(),
    unitPriceMinor: integer().notNull(),
    currency: text().notNull(),
    idempotencyKey: uuid(),
    requestFingerprint: text(),
    deliveryLocale: text({ enum: ["sv", "en"] })
      .notNull()
      .default("sv"),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    paidAt: timestamp({ withTimezone: true }),
    paidByUserId: uuid().references(() => staffActors.id),
  },
  (table) => [
    index("bookings_event_idx").on(table.eventId),
    unique("bookings_event_idempotency_key_unique").on(table.eventId, table.idempotencyKey),
    check(
      "bookings_idempotency_pair",
      sql`(${table.idempotencyKey} is null) = (${table.requestFingerprint} is null)`,
    ),
    check("bookings_delivery_locale", sql`${table.deliveryLocale} in ('sv', 'en')`),
    check("bookings_unit_price_nonnegative", sql`${table.unitPriceMinor} >= 0`),
    check("bookings_currency_code", sql`${table.currency} ~ '^[A-Z]{3}$'`),
    check(
      "bookings_payment_attribution",
      sql`(${table.paidAt} is null) = (${table.paidByUserId} is null)`,
    ),
  ],
);

export const tickets = pgTable(
  "tickets",
  {
    id: uuid().defaultRandom().primaryKey(),
    bookingId: uuid()
      .notNull()
      .references(() => bookings.id),
    scanCode: text().notNull().unique("tickets_scan_code_unique"),
    number: integer().notNull(),
    checkedInAt: timestamp({ withTimezone: true }),
    checkedInByUserId: uuid().references(() => staffActors.id),
  },
  (table) => [
    index("tickets_booking_idx").on(table.bookingId),
    unique("tickets_booking_number_unique").on(table.bookingId, table.number),
    check("tickets_number_positive", sql`${table.number} > 0`),
    check(
      "tickets_check_in_attribution",
      sql`(${table.checkedInAt} is null) = (${table.checkedInByUserId} is null)`,
    ),
  ],
);
