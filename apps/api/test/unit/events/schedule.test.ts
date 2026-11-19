import { expect, test } from "bun:test";
import { formatEventSchedule, parseEventSchedule } from "~/features/events/schedule";

const schedule = {
  timeZone: "Europe/Stockholm",
  startsAtLocal: "2027-04-02T19:00",
  bookingOpensAtLocal: "2027-03-21T09:00",
  bookingClosesAtLocal: "2027-04-02T19:00",
};

test("interprets each wall time in the Event zone, including across a DST change", () => {
  expect(parseEventSchedule(schedule)).toEqual({
    timeZone: "Europe/Stockholm",
    startsAt: new Date("2027-04-02T17:00Z"),
    bookingOpensAt: new Date("2027-03-21T08:00Z"),
    bookingClosesAt: new Date("2027-04-02T17:00Z"),
  });
});

test.each([
  { timeZone: "+01:00" },
  { timeZone: "Europe/Unknown" },
  { startsAtLocal: "2027-02-29T19:00" },
  { startsAtLocal: "2027-04-02T19:00Z" },
  { bookingOpensAtLocal: "2027-03-28T02:30" },
  { startsAtLocal: "2027-10-31T02:30" },
  { bookingClosesAtLocal: "2027-04-02T19:01" },
  { bookingOpensAtLocal: "2027-04-02T19:00", bookingClosesAtLocal: null },
])("rejects an invalid Event schedule with %j", (change) => {
  expect(parseEventSchedule({ ...schedule, ...change })).toBeNull();
});

test("shows each stored instant as wall time in the Event zone, round-tripping the input", () => {
  const times = parseEventSchedule(schedule);
  if (!times) throw new Error("Expected a valid schedule");
  expect(formatEventSchedule(times)).toEqual(schedule);
  expect(formatEventSchedule({ ...times, bookingOpensAt: null, bookingClosesAt: null })).toEqual({
    ...schedule,
    bookingOpensAtLocal: null,
    bookingClosesAtLocal: null,
  });
});
