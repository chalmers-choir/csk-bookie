export const eventBookingStates = ["open", "not_yet_open", "closed", "sold_out"] as const;

interface EventAvailability {
  status: "draft" | "published";
  bookingsPaused: boolean;
  startsAt: Date;
  bookingOpensAt: Date | null;
  bookingClosesAt: Date | null;
  capacity: number;
}

export function getEventBookingState(event: EventAvailability, reservedTickets: number, now: Date) {
  if (
    event.status === "draft" ||
    event.bookingsPaused ||
    now >= event.startsAt ||
    (event.bookingClosesAt && now >= event.bookingClosesAt)
  ) {
    return "closed";
  }
  if (event.bookingOpensAt && now < event.bookingOpensAt) return "not_yet_open";
  if (reservedTickets >= event.capacity) return "sold_out";
  return "open";
}
