import { DrizzleQueryError, eq } from "drizzle-orm";
import postgres from "postgres";
import type { Database } from "~/db/client";
import type { VenueInput } from "./contracts";
import { venues } from "./tables";

const missingVenue = { status: 404, code: "VENUE_NOT_FOUND" } as const;
const nameInUse = { status: 409, code: "VENUE_NAME_IN_USE" } as const;

function isNameInUse(error: unknown) {
  return (
    error instanceof DrizzleQueryError &&
    error.cause instanceof postgres.PostgresError &&
    error.cause.code === "23505" &&
    error.cause.constraint_name === "venues_name_unique"
  );
}

function venueValues({ directions, ...input }: VenueInput) {
  return { ...input, directions: directions || null };
}

/** The Organizers' shared list of Venues. */
export function createVenues(db: Database) {
  return {
    async list() {
      const rows = await db.select().from(venues);
      return rows.sort((a, b) => a.name.localeCompare(b.name, "sv"));
    },

    async create(input: VenueInput) {
      try {
        const [venue] = await db.insert(venues).values(venueValues(input)).returning();
        if (!venue) throw new Error("Venue creation did not return a row");
        return { venue };
      } catch (error) {
        if (isNameInUse(error)) return nameInUse;
        throw error;
      }
    },

    async update(id: string, input: VenueInput) {
      try {
        const [venue] = await db
          .update(venues)
          .set(venueValues(input))
          .where(eq(venues.id, id))
          .returning();
        return venue ? { venue } : missingVenue;
      } catch (error) {
        if (isNameInUse(error)) return nameInUse;
        throw error;
      }
    },

    async remove(id: string) {
      const [venue] = await db.delete(venues).where(eq(venues.id, id)).returning({ id: venues.id });
      return venue ? { deleted: true as const } : missingVenue;
    },
  };
}

export type Venues = ReturnType<typeof createVenues>;
