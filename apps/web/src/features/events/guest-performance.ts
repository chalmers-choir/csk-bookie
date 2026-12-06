import type { PublicEvent, PublicPerformance } from "~/api/generated/types.gen";

/** One Performance as a guest books it: the Event's title, prices and link with its own time. */
export type GuestPerformance = Omit<PublicEvent, "performances"> & PublicPerformance;

export function guestPerformance(
  { performances: _performances, ...event }: PublicEvent,
  performance: PublicPerformance,
): GuestPerformance {
  return { ...event, ...performance };
}
