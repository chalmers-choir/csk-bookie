import type { PublicEvent, PublicPerformance } from "~/api/generated/types.gen";

/** One Performance as a guest books it: the Event's title, prices and link with its own time. */
export type GuestPerformance = Omit<PublicEvent, "performances"> & PublicPerformance;

/** Each place among `performances` that has directions, once, in order. */
export function placesWithDirections(performances: PublicPerformance[]) {
  const places = new Map<string, { venue: string; directions: string }>();
  for (const { venue, directions } of performances) {
    if (directions) places.set(`${venue}\n${directions}`, { venue, directions });
  }
  return Array.from(places.values());
}

export function guestPerformance(
  { performances: _performances, ...event }: PublicEvent,
  performance: PublicPerformance,
): GuestPerformance {
  return { ...event, ...performance };
}
