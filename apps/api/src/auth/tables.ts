import { pgEnum, pgTable, text, unique, uuid } from "drizzle-orm/pg-core";
import { staffRoles } from "./staff";

export const staffRole = pgEnum("staff_role", staffRoles);

export const staffActors = pgTable(
  "staff_actors",
  {
    id: uuid().defaultRandom().primaryKey(),
    providerIssuer: text().notNull(),
    providerSubject: text().notNull(),
    role: staffRole().notNull(),
  },
  (table) => [
    unique("staff_provider_identity_unique").on(table.providerIssuer, table.providerSubject),
  ],
);
