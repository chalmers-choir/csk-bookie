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

export const performanceStatus = pgEnum("performance_status", ["draft", "published"]);

/** The concert guests find at one link: title, description, Location and ticket settings. */
export const events = snakeCase.table(
  "events",
  {
    id: uuid().defaultRandom().primaryKey(),
    slug: text().notNull().unique("events_slug_unique"),
    title: text().notNull(),
    description: text().notNull(),
    venue: text().notNull().default(""),
    address: text().notNull().default(""),
    firstPublishedAt: timestamp({ withTimezone: true }),
    priceClasses: jsonb().$type<PriceClass[]>().notNull(),
    allowReservations: boolean().notNull().default(false),
    currency: text().notNull(),
  },
  (table) => [
    check("events_slug_format", sql`${table.slug} ~ '^[a-z0-9]+(-[a-z0-9]+)*$'`),
    check("events_currency_code", sql`${table.currency} ~ '^[A-Z]{3}$'`),
  ],
);

/** One bookable showing of an Event, with its own capacity, booking window and admission. */
export const performances = snakeCase.table(
  "performances",
  {
    id: uuid().defaultRandom().primaryKey(),
    eventId: uuid()
      .notNull()
      .references(() => events.id),
    /** With `address`, a Location that replaces the Event's for this Performance. */
    venue: text(),
    address: text(),
    startsAt: timestamp({ withTimezone: true }).notNull(),
    timeZone: text().notNull(),
    capacity: integer().notNull(),
    status: performanceStatus().notNull().default("draft"),
    firstPublishedAt: timestamp({ withTimezone: true }),
    bookingsPaused: boolean().notNull().default(false),
    bookingOpensAt: timestamp({ withTimezone: true }),
    bookingClosesAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    index("performances_event_idx").on(table.eventId),
    check(
      "performances_location_override_complete",
      sql`(${table.venue} is null) = (${table.address} is null)`,
    ),
    check("performances_capacity_nonnegative", sql`${table.capacity} >= 0`),
    check(
      "performances_publication_recorded",
      sql`${table.status} <> 'published' or ${table.firstPublishedAt} is not null`,
    ),
    check(
      "performances_booking_window_order",
      sql`${table.bookingOpensAt} < ${table.bookingClosesAt}`,
    ),
  ],
);
