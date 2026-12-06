import type { OrganizerPerformance } from "~/api/generated/types.gen";
import { formatInEventTime } from "~/shared/event-time";

export type PerformanceTone = "draft" | "live" | "held" | "full" | "over";

/**
 * One label for where a Performance stands, the same on every Organizer screen. Draft and
 * published come first, then whether guests can book right now.
 */
export function performanceStatus(show: OrganizerPerformance): {
  label: string;
  tone: PerformanceTone;
} {
  if (show.status === "draft") {
    return { label: show.hasBeenPublished ? "Unpublished" : "Draft", tone: "draft" };
  }
  if (show.started) return { label: "Started", tone: "over" };
  if (show.bookingsPaused) return { label: "Paused", tone: "held" };
  switch (show.bookingState) {
    case "open":
      return { label: "On sale", tone: "live" };
    case "sold_out":
      return { label: "Sold out", tone: "full" };
    case "not_yet_open":
      return {
        label: show.bookingOpensAt
          ? `Opens ${formatInEventTime(show.bookingOpensAt, show.timeZone)}`
          : "Not open yet",
        tone: "held",
      };
    case "closed":
      return { label: "Booking closed", tone: "over" };
  }
}

/** A sentence for the Organizer on what guests can do with this Performance right now. */
export function performanceExplainer(show: OrganizerPerformance) {
  if (show.status === "draft") {
    return show.hasBeenPublished
      ? "Hidden from guests. Republish to show it at the Event link again."
      : "Only you can see it. Publish it to put it on the Event page.";
  }
  if (show.started) return "The performance has started. Door work continues as usual.";
  if (show.bookingsPaused) return "Guests can see it but can’t book. Existing tickets stay valid.";
  switch (show.bookingState) {
    case "open":
      return "Guests can book now.";
    case "sold_out":
      return "Every place is reserved. Raise the capacity to sell more.";
    case "not_yet_open":
      return "Guests can see it. Booking opens at the time you set.";
    case "closed":
      return "Booking has closed for this performance.";
  }
}
