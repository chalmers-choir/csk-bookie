import { queryOptions } from "@tanstack/react-query";
import { client } from "~/api/client";
import { createVenue, deleteVenue, listVenues, updateVenue } from "~/api/generated/sdk.gen";
import type { Venue, VenueInput } from "~/api/generated/types.gen";
import { staffDataKey } from "~/auth/staff-session";

/** The Venues Organizers can pick from, by name. */
export const venuesQuery = queryOptions({
  queryKey: [...staffDataKey, "venues"],
  retry: false,
  queryFn: async ({ signal }) => {
    const result = await listVenues({ client, signal });
    if (!result.data) throw new Error("Could not load Venues");
    return result.data;
  },
});

export type VenueProblem = "VENUE_NAME_IN_USE" | "VENUE_NOT_FOUND";

function venueProblem(error: { code: string } | undefined, failure: string): VenueProblem {
  if (error?.code === "VENUE_NAME_IN_USE" || error?.code === "VENUE_NOT_FOUND") return error.code;
  throw new Error(failure);
}

/** Creates a Venue, or replaces the one with `id`. */
export async function saveVenue(
  id: string | null,
  body: VenueInput,
): Promise<{ venue: Venue } | { problem: VenueProblem }> {
  const result = id
    ? await updateVenue({ client, path: { venueId: id }, body })
    : await createVenue({ client, body });
  if (result.data) return { venue: result.data };
  return { problem: venueProblem(result.error, "Could not save the Venue") };
}

/** Deletes a Venue. One that is already gone counts as deleted. */
export async function removeVenue(id: string) {
  const result = await deleteVenue({ client, path: { venueId: id } });
  if (result.response?.status !== 204 && result.response?.status !== 404) {
    throw new Error("Could not delete the Venue");
  }
}
