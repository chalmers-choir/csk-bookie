import type { OrganizerPerformance } from "~/api/generated/types.gen";
import { formatInEventTime } from "~/shared/event-time";

export type PerformanceTone = "draft" | "live" | "paused" | "held" | "full" | "over";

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
  if (show.bookingsPaused) return { label: "Paused", tone: "paused" };
  switch (show.bookingState) {
    case null:
      return { label: "Free entry", tone: "live" };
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
