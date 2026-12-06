import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  integer,
  snakeCase,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { concertEvents } from "~/features/events/tables";

export const discountPriceClasses = snakeCase.table(
  "discount_price_classes",
  {
    id: uuid().defaultRandom().primaryKey(),
    concertId: uuid()
      .notNull()
      .references(() => concertEvents.id),
    name: text().notNull(),
    priceMinor: integer().notNull(),
  },
  (table) => [
    unique("discount_price_classes_concert_id_key").on(table.concertId, table.id),
    check("discount_price_classes_price_nonnegative", sql`${table.priceMinor} >= 0`),
  ],
);

export const discountCodes = snakeCase.table(
  "discount_codes",
  {
    id: uuid().defaultRandom().primaryKey(),
    concertId: uuid().notNull(),
    priceClassId: uuid().notNull(),
    code: text().notNull(),
    note: text(),
    ticketLimit: integer(),
    expiresAt: timestamp({ withTimezone: true }),
    disabledAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    foreignKey({
      name: "discount_codes_scoped_price_class_fk",
      columns: [table.concertId, table.priceClassId],
      foreignColumns: [discountPriceClasses.concertId, discountPriceClasses.id],
    }),
    unique("discount_codes_concert_code_key").on(table.concertId, table.code),
    check("discount_codes_format", sql`${table.code} ~ '^[A-Z0-9_-]{1,64}$'`),
    check("discount_codes_ticket_limit_positive", sql`${table.ticketLimit} > 0`),
  ],
);
