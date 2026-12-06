import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgEnum,
  snakeCase,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import type { PriceClass } from "./price-classes";

export const eventStatus = pgEnum("event_status", ["draft", "published"]);

export const concertEvents = snakeCase.table(
  "concert_events",
  {
    id: uuid().defaultRandom().primaryKey(),
    slug: text().notNull().unique(),
    title: text().notNull(),
    description: text().notNull(),
    firstPublishedAt: timestamp({ withTimezone: true }),
    priceClasses: jsonb().$type<PriceClass[]>().notNull(),
    allowReservations: boolean().notNull().default(false),
    currency: text().notNull(),
  },
  (table) => [
    check("concert_events_slug_format", sql`${table.slug} ~ '^[a-z0-9]+(-[a-z0-9]+)*$'`),
    check("concert_events_currency_code", sql`${table.currency} ~ '^[A-Z]{3}$'`),
  ],
);

// Existing booking and admission foreign keys point to these Performance rows.
export const events = snakeCase.table(
  "events",
  {
    id: uuid().defaultRandom().primaryKey(),
    slug: text().notNull().unique(),
    concertId: uuid()
      .notNull()
      .references(() => concertEvents.id),
    venue: text().notNull(),
    startsAt: timestamp({ withTimezone: true }).notNull(),
    timeZone: text().notNull(),
    capacity: integer().notNull(),
    status: eventStatus().notNull().default("draft"),
    firstPublishedAt: timestamp({ withTimezone: true }),
    bookingsPaused: boolean().notNull().default(false),
    bookingOpensAt: timestamp({ withTimezone: true }),
    bookingClosesAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    check("events_capacity_nonnegative", sql`${table.capacity} >= 0`),
    index("events_concert_idx").on(table.concertId),
    check("events_slug_format", sql`${table.slug} ~ '^[a-z0-9]+(-[a-z0-9]+)*$'`),
    check(
      "events_publication_recorded",
      sql`${table.status} <> 'published' or ${table.firstPublishedAt} is not null`,
    ),
    check("events_booking_window_order", sql`${table.bookingOpensAt} < ${table.bookingClosesAt}`),
  ],
);
