import { expect, test } from "bun:test";
import { orderDoorPerformances } from "~/features/door/performance-order";

function event(id: string, startsAt: string, timeZone = "Europe/Stockholm") {
  return { id, startsAt: new Date(startsAt), timeZone };
}

test("puts today's and upcoming Events first, then the most recent past Events", () => {
  const now = new Date("2027-12-04T21:00:00Z");
  const ordered = orderDoorPerformances(
    [
      event("last-week", "2027-11-27T18:00:00Z"),
      event("next-week", "2027-12-11T18:00:00Z"),
      event("this-afternoon", "2027-12-04T13:00:00Z"),
      event("last-month", "2027-11-04T18:00:00Z"),
      event("tomorrow", "2027-12-05T18:00:00Z"),
    ],
    now,
  );
  expect(ordered.map(({ id }) => id)).toEqual([
    "this-afternoon",
    "tomorrow",
    "next-week",
    "last-week",
    "last-month",
  ]);
});

test("decides today in each Event's own time zone", () => {
  // 23:30 UTC on 4 December is already 5 December in Stockholm, but still 4 December in New York.
  const now = new Date("2027-12-04T23:30:00Z");
  const ordered = orderDoorPerformances(
    [
      event("stockholm-evening", "2027-12-04T18:00:00Z"),
      event("new-york-evening", "2027-12-04T23:00:00Z", "America/New_York"),
    ],
    now,
  );
  expect(ordered.map(({ id }) => id)).toEqual(["new-york-evening", "stockholm-evening"]);
});
