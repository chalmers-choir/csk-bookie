import type { OrganizerPerformance } from "~/api/generated/types.gen";

export type PerformanceTone = "draft" | "live" | "paused" | "held" | "full" | "over";
export type PerformanceState =
  | "draft"
  | "unpublished"
  | "started"
  | "paused"
  | "freeEntry"
  | "onSale"
  | "soldOut"
  | "notOpenYet"
  | "closed";

/**
 * One state for where a Performance stands, the same on every Organizer screen. Draft and
 * published come first, then whether guests can book right now.
 */
export function performanceStatus(show: OrganizerPerformance): {
  state: PerformanceState;
  tone: PerformanceTone;
} {
  if (show.status === "draft") {
    return { state: show.hasBeenPublished ? "unpublished" : "draft", tone: "draft" };
  }
  if (show.started) return { state: "started", tone: "over" };
  if (show.bookingsPaused) return { state: "paused", tone: "paused" };
  switch (show.bookingState) {
    case null:
      return { state: "freeEntry", tone: "live" };
    case "open":
      return { state: "onSale", tone: "live" };
    case "sold_out":
      return { state: "soldOut", tone: "full" };
    case "not_yet_open":
      return { state: "notOpenYet", tone: "held" };
    case "closed":
      return { state: "closed", tone: "over" };
  }
}
