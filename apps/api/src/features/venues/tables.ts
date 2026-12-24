import { sql } from "drizzle-orm";
import { snakeCase, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";

/**
 * The saved places Organizers pick a Location from. Events and Performances copy the values, so
 * changing or deleting a Venue leaves them as they are.
 */
export const venues = snakeCase.table(
  "venues",
  {
    id: uuid().defaultRandom().primaryKey(),
    name: text().notNull(),
    address: text().notNull(),
    directions: text(),
  },
  (table) => [uniqueIndex("venues_name_unique").on(sql`lower(${table.name})`)],
);
