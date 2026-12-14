export const bookingStates = ["open", "not_yet_open", "closed", "sold_out"] as const;

interface PerformanceAvailability {
  status: "draft" | "published";
  bookingsPaused: boolean;
  startsAt: Date;
  bookingOpensAt: Date | null;
  bookingClosesAt: Date | null;
  capacity: number;
}

export function getBookingWindow(
  performance: Omit<PerformanceAvailability, "capacity">,
  now: Date,
) {
  if (
    performance.status === "draft" ||
    performance.bookingsPaused ||
    now >= performance.startsAt ||
    (performance.bookingClosesAt && now >= performance.bookingClosesAt)
  ) {
    return { state: "closed" } as const;
  }
  if (performance.bookingOpensAt && now < performance.bookingOpensAt) {
    return { state: "not_yet_open", bookingOpensAt: performance.bookingOpensAt } as const;
  }
  return { state: "open" } as const;
}

/** The booking state of a ticketed Performance, or null for a Free-entry one without capacity. */
export function bookingStateOf(
  performance: Omit<PerformanceAvailability, "capacity"> & { capacity: number | null },
  reservedTickets: number,
  now: Date,
) {
  const { capacity } = performance;
  return capacity === null
    ? null
    : getBookingState({ ...performance, capacity }, reservedTickets, now);
}

export function getBookingState(
  performance: PerformanceAvailability,
  reservedTickets: number,
  now: Date,
) {
  const { state } = getBookingWindow(performance, now);
  if (state === "open" && reservedTickets >= performance.capacity) return "sold_out";
  return state;
}
