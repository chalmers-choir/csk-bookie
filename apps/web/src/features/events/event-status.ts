import type { OrganizerEvent } from "~/api/generated/types.gen";
import { formatInEventTime } from "~/shared/event-time";

/** Publication as the Organizer sees it, including a draft that once had a public link. */
export function publicationLabel(event: OrganizerEvent) {
  if (event.status === "published") return "Published";
  return event.hasBeenPublished ? "Unpublished draft" : "Draft";
}

/** Whether guests can book right now, and why not. */
export function bookingStateLabel(event: OrganizerEvent) {
  if (event.status === "draft") return "Not bookable";
  if (event.bookingsPaused) return "Bookings paused";
  switch (event.bookingState) {
    case "open":
      return "Booking open";
    case "not_yet_open":
      return event.bookingOpensAt
        ? `Booking opens ${formatInEventTime(event.bookingOpensAt, event.timeZone)}`
        : "Booking not yet open";
    case "sold_out":
      return "Sold out";
    case "closed":
      return "Booking closed";
  }
}
