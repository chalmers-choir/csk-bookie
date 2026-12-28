import { storedFiles } from "@chalmers-choir/storage/files";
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
import type { EventImageRecord, EventPosterRecord } from "~/features/event-images/event-image";
import type { PriceClass } from "./price-classes";
import type { Subchoir } from "./subchoirs";

export const performanceStatus = pgEnum("performance_status", ["draft", "published"]);

/**
 * The Event guests find at one link: title, summary, body, payment note, Location, performing
 * Subchoirs and ticket settings. A Free-entry Event has no ticket settings: no Price classes,
 * reservations or currency.
 */
export const events = snakeCase.table(
  "events",
  {
    id: uuid().defaultRandom().primaryKey(),
    slug: text().notNull().unique("events_slug_unique"),
    title: text().notNull(),
    summary: text().notNull(),
    /** Plain-text paragraphs separated by blank lines. */
    body: text().notNull(),
    paymentNote: text(),
    venue: text().notNull().default(""),
    address: text().notNull().default(""),
    /** How guests find the Location. Null when there is nothing to add. */
    directions: text(),
    firstPublishedAt: timestamp({ withTimezone: true }),
    freeEntry: boolean().notNull().default(false),
    priceClasses: jsonb().$type<PriceClass[]>().notNull(),
    allowOnline: boolean().notNull().default(false),
    allowReservations: boolean().notNull().default(false),
    currency: text(),
    subchoirs: text().$type<Subchoir>().array().notNull().default([]),
    image: jsonb().$type<EventImageRecord>(),
    imageFileId: uuid().references(() => storedFiles.liveId),
    poster: jsonb().$type<EventPosterRecord>(),
    posterFileId: uuid().references(() => storedFiles.liveId),
  },
  (table) => [
    check("events_slug_format", sql`${table.slug} ~ '^[a-z0-9]+(-[a-z0-9]+)*$'`),
    check("events_currency_code", sql`${table.currency} ~ '^[A-Z]{3}$'`),
    check(
      "events_ticket_settings",
      sql`case when ${table.freeEntry}
        then ${table.currency} is null and ${table.priceClasses} = '[]'::jsonb and not ${table.allowReservations}
        else ${table.currency} is not null and jsonb_array_length(${table.priceClasses}) > 0 end`,
    ),
    check("events_image_reference", sql`(${table.image} is null) = (${table.imageFileId} is null)`),
    check(
      "events_poster_reference",
      sql`(${table.poster} is null) = (${table.posterFileId} is null)`,
    ),
    check("events_subchoir_codes", sql`${table.subchoirs} <@ array['mk', 'dk', 'kk']`),
  ],
);

/**
 * One showing of an Event. A bookable Performance has its own capacity, booking window and
 * admission; a Performance of a Free-entry Event has none of them.
 */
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
    /** Directions to the replacing Location. The Event's never apply to it. */
    directions: text(),
    startsAt: timestamp({ withTimezone: true }).notNull(),
    timeZone: text().notNull(),
    capacity: integer(),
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
    check(
      "performances_directions_need_location",
      sql`${table.directions} is null or ${table.venue} is not null`,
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
