export const eventBookingStates = ["open", "not_yet_open", "closed", "sold_out"] as const;

interface EventAvailability {
  status: "draft" | "published";
  bookingsPaused: boolean;
  startsAt: Date;
  bookingOpensAt: Date | null;
  bookingClosesAt: Date | null;
  capacity: number;
}

export function getEventBookingWindow(event: Omit<EventAvailability, "capacity">, now: Date) {
  if (
    event.status === "draft" ||
    event.bookingsPaused ||
    now >= event.startsAt ||
    (event.bookingClosesAt && now >= event.bookingClosesAt)
  ) {
    return { state: "closed" } as const;
  }
  if (event.bookingOpensAt && now < event.bookingOpensAt) {
    return { state: "not_yet_open", bookingOpensAt: event.bookingOpensAt } as const;
  }
  return { state: "open" } as const;
}

export function getEventBookingState(event: EventAvailability, reservedTickets: number, now: Date) {
  const { state } = getEventBookingWindow(event, now);
  if (state === "open" && reservedTickets >= event.capacity) return "sold_out";
  return state;
}
