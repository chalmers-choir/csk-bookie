import { sql } from "drizzle-orm";
import { pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { bookings } from "~/features/bookings/tables";

export const ticketDeliveries = pgTable(
  "ticket_deliveries",
  {
    id: uuid().defaultRandom().primaryKey(),
    bookingId: uuid()
      .notNull()
      .references(() => bookings.id),
    kind: text().notNull().default("initial"),
    status: text().notNull().default("pending"),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("ticket_deliveries_initial_booking_unique")
      .on(table.bookingId)
      .where(sql`${table.kind} = 'initial'`),
  ],
);
